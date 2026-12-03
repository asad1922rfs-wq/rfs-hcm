import "server-only";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { recordAudit } from "@/server/audit";
import { decryptField, encryptField } from "@/server/crypto";
import { AppError, NotFoundError } from "@/server/errors";
import { assertPermission, type Actor } from "@/server/auth/session";
import { formatInvoiceNumber } from "@/core/invoices/calc";
import { SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";

// Companies that issue invoices (each with its own logo, details and number series) and their bank accounts.

const STORAGE_DIR = process.env.STORAGE_DIR ?? join(process.cwd(), "storage");
const LOGO_DIR = join(STORAGE_DIR, "branding", "companies");
const num = (v: Prisma.Decimal | number | null | undefined) => (v == null ? 0 : Number(v));
const clean = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : null);

export type CompanyInput = {
  name: string; address?: string | null; vatNumber?: string | null; companyNumber?: string | null; email?: string | null; phone?: string | null; website?: string | null;
  numberPrefix: string; nextNumber: number; defaultTermsDays: number; defaultTaxRate: number; footerNote?: string | null; isDefault: boolean; active: boolean;
};

export async function listCompanies(opts: { activeOnly?: boolean } = {}) {
  const rows = await db.invoiceCompany.findMany({
    where: opts.activeOnly ? { active: true } : {},
    include: { banks: { orderBy: [{ currency: "asc" }, { isDefault: "desc" }, { label: "asc" }] } },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });
  return rows.map((c) => ({
    ...c, defaultTaxRate: num(c.defaultTaxRate),
    banks: c.banks.map((b) => ({ id: b.id, label: b.label, currency: b.currency, isDefault: b.isDefault, active: b.active, details: safeDecrypt(b.detailsEnc) })),
  }));
}
export type CompanyRow = Awaited<ReturnType<typeof listCompanies>>[number];

function safeDecrypt(enc: string) {
  try {
    return decryptField(enc);
  } catch {
    return "";
  }
}

/** Companies and active banks for the invoice form (bank details are not sent, only labels). */
export async function companyOptions() {
  const rows = await db.invoiceCompany.findMany({
    where: { active: true },
    include: { banks: { where: { active: true }, select: { id: true, label: true, currency: true, isDefault: true }, orderBy: [{ isDefault: "desc" }, { label: "asc" }] } },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });
  return rows.map((c) => ({ id: c.id, name: c.name, isDefault: c.isDefault, defaultTaxRate: num(c.defaultTaxRate), defaultTermsDays: c.defaultTermsDays, banks: c.banks }));
}
export type CompanyOption = Awaited<ReturnType<typeof companyOptions>>[number];

export async function defaultCompany() {
  return (await db.invoiceCompany.findFirst({ where: { active: true }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] }));
}

export async function saveCompany(actor: Actor, id: string | null, input: CompanyInput) {
  assertPermission(actor, "invoice.settings", "all");
  if (!input.name.trim()) throw new AppError("Enter the company name.");
  if (!/^[A-Za-z0-9/_-]{1,20}$/.test(input.numberPrefix)) throw new AppError("The number prefix may use letters, digits, - / _ only (1–20 characters).");
  if (!Number.isInteger(input.nextNumber) || input.nextNumber < 1) throw new AppError("The next invoice number must be a whole number.");
  const clash = await db.invoiceCompany.findFirst({ where: { numberPrefix: input.numberPrefix, NOT: id ? { id } : undefined }, select: { name: true } });
  if (clash) throw new AppError(`${clash.name} already uses the prefix "${input.numberPrefix}". Each company needs its own prefix.`);
  const before = id ? await db.invoiceCompany.findUnique({ where: { id } }) : null;
  if (id && !before) throw new NotFoundError("Company not found.");
  // Numbers are never reused: the counter only moves forward, and never onto an issued number.
  if (before && input.numberPrefix === before.numberPrefix && input.nextNumber < before.nextNumber) throw new AppError(`The next number cannot go back below ${before.nextNumber}.`);
  if (await db.invoice.findUnique({ where: { number: formatInvoiceNumber(input.numberPrefix, input.nextNumber) }, select: { id: true } })) {
    throw new AppError(`${formatInvoiceNumber(input.numberPrefix, input.nextNumber)} is already used. Choose a higher number.`);
  }
  const data = {
    name: input.name.trim().slice(0, 200), address: clean(input.address, 500), vatNumber: clean(input.vatNumber, 60), companyNumber: clean(input.companyNumber, 60),
    email: clean(input.email, 160), phone: clean(input.phone, 40), website: clean(input.website, 200), numberPrefix: input.numberPrefix, nextNumber: input.nextNumber,
    defaultTermsDays: Math.max(0, Math.min(365, Math.round(input.defaultTermsDays))), defaultTaxRate: Math.max(0, Math.min(100, input.defaultTaxRate)),
    footerNote: clean(input.footerNote, 500), isDefault: input.isDefault, active: input.active || input.isDefault, updatedById: actor.userId,
  };
  const after = await db.$transaction(async (tx) => {
    if (data.isDefault) await tx.invoiceCompany.updateMany({ where: { isDefault: true, NOT: id ? { id } : undefined }, data: { isDefault: false } });
    return id ? tx.invoiceCompany.update({ where: { id }, data }) : tx.invoiceCompany.create({ data: { ...data, isDefault: data.isDefault || (await tx.invoiceCompany.count()) === 0 } });
  });
  await recordAudit({ actor, action: id ? "invoice.company_update" : "invoice.company_create", entityType: "InvoiceCompany", entityId: after.id, before, after });
  return after;
}

// ───────────── Logos ─────────────

const TYPES = [
  { ext: "png", mime: "image/png", check: (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: "jpg", mime: "image/jpeg", check: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: "webp", mime: "image/webp", check: (b: Buffer) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" },
];

export async function saveCompanyLogo(actor: Actor, id: string, file: File) {
  assertPermission(actor, "invoice.settings", "all");
  const company = await db.invoiceCompany.findUnique({ where: { id } });
  if (!company) throw new NotFoundError("Company not found.");
  if (file.size === 0) throw new AppError("The file is empty.");
  if (file.size > 1024 * 1024) throw new AppError("The logo must be under 1 MB.");
  const buf = Buffer.from(await file.arrayBuffer());
  const type = TYPES.find((t) => t.check(buf));
  if (!type) throw new AppError("Upload a PNG, JPG or WEBP image.");
  await mkdir(LOGO_DIR, { recursive: true });
  const filename = `${id}.${type.ext}`;
  if (company.logoPath && company.logoPath !== filename) await unlink(join(LOGO_DIR, company.logoPath)).catch(() => undefined);
  await writeFile(join(LOGO_DIR, filename), buf);
  await db.invoiceCompany.update({ where: { id }, data: { logoPath: filename } });
  await recordAudit({ actor, action: "invoice.company_logo", entityType: "InvoiceCompany", entityId: id, after: { file: filename, bytes: buf.length } });
}

export async function removeCompanyLogo(actor: Actor, id: string) {
  assertPermission(actor, "invoice.settings", "all");
  const company = await db.invoiceCompany.findUnique({ where: { id } });
  if (!company) throw new NotFoundError("Company not found.");
  if (company.logoPath) await unlink(join(LOGO_DIR, company.logoPath)).catch(() => undefined);
  await db.invoiceCompany.update({ where: { id }, data: { logoPath: null } });
}

export async function readInvoiceCompanyLogo(logoPath: string | null | undefined): Promise<{ data: Buffer; mime: string } | null> {
  if (!logoPath || !/^[a-z0-9]+\.(png|jpg|webp)$/i.test(logoPath)) return null;
  try {
    const ext = logoPath.split(".").pop()!.toLowerCase();
    return { data: await readFile(join(LOGO_DIR, logoPath)), mime: TYPES.find((t) => t.ext === ext)!.mime };
  } catch {
    return null;
  }
}

// ───────────── Banks ─────────────

export type BankInput = { label: string; currency: SaleCurrency; details: string; isDefault: boolean; active: boolean };

export async function saveBank(actor: Actor, companyId: string, id: string | null, input: BankInput) {
  assertPermission(actor, "invoice.settings", "all");
  if (!input.label.trim()) throw new AppError("Name the bank account, e.g. Lloyds GBP.");
  if (!SALE_CURRENCIES.includes(input.currency)) throw new AppError("Choose the currency.");
  if (input.details.trim().length < 5) throw new AppError("Enter the bank details as they should appear on the invoice.");
  const company = await db.invoiceCompany.findUnique({ where: { id: companyId }, select: { id: true } });
  if (!company) throw new NotFoundError("Company not found.");
  const data = { label: input.label.trim().slice(0, 80), currency: input.currency, detailsEnc: encryptField(input.details.trim().slice(0, 1000)), isDefault: input.isDefault, active: input.active || input.isDefault };
  const after = await db.$transaction(async (tx) => {
    if (data.isDefault) await tx.invoiceBank.updateMany({ where: { companyId, currency: input.currency, isDefault: true, NOT: id ? { id } : undefined }, data: { isDefault: false } });
    const first = (await tx.invoiceBank.count({ where: { companyId, currency: input.currency, NOT: id ? { id } : undefined } })) === 0;
    return id ? tx.invoiceBank.update({ where: { id, companyId }, data }) : tx.invoiceBank.create({ data: { ...data, isDefault: data.isDefault || first, companyId } });
  });
  // Bank details stay out of the audit log in clear.
  await recordAudit({ actor, action: id ? "invoice.bank_update" : "invoice.bank_create", entityType: "InvoiceBank", entityId: after.id, after: { companyId, label: after.label, currency: after.currency, isDefault: after.isDefault, active: after.active } });
}

export async function deleteBank(actor: Actor, companyId: string, id: string) {
  assertPermission(actor, "invoice.settings", "all");
  const used = await db.invoice.count({ where: { bankId: id } });
  if (used) {
    await db.invoiceBank.update({ where: { id, companyId }, data: { active: false, isDefault: false } });
    return "deactivated" as const;
  }
  await db.invoiceBank.delete({ where: { id, companyId } });
  await recordAudit({ actor, action: "invoice.bank_delete", entityType: "InvoiceBank", entityId: id, after: { companyId } });
  return "deleted" as const;
}

/** Decrypted details of a bank (for the invoice snapshot / PDF). */
export async function bankDetails(id: string | null | undefined) {
  if (!id) return null;
  const b = await db.invoiceBank.findUnique({ where: { id } });
  return b ? { ...b, details: safeDecrypt(b.detailsEnc) } : null;
}
