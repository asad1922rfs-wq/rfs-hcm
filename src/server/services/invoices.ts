import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { recordAudit } from "@/server/audit";
import { decryptField, encryptField } from "@/server/crypto";
import { AppError, NotFoundError } from "@/server/errors";
import { assertPermission, can, type Actor } from "@/server/auth/session";
import { usdRate } from "@/server/services/fx";
import { bankDetails, defaultCompany } from "@/server/services/invoice-companies";
import { isSalesMonthLocked } from "@/server/services/sales-tracking";
import { balanceOf, formatInvoiceNumber, invoiceTotals, lineTotals, paymentStatus, toCents, fromCents, type StoredStatus } from "@/core/invoices/calc";
import { round2, saleUsd, SALE_CURRENCIES, type SaleCurrency, type SalesDepartment } from "@/core/sales/tracking";
import { addDaysIso } from "@/core/attendance/engine";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";

// Clients, invoices and payments. Issued invoices are frozen (number, issuer, client, bank details, lines);
// changes after issue are payments, "sent", or cancellation. Each payment becomes a Received sale on the Sales page.

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const num = (v: Prisma.Decimal | number | null | undefined) => (v == null ? 0 : Number(v));
const iso = (d: Date) => toDateOnlyString(d);
const clean = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : null);
const SETTINGS_ID = "default";

export const PAYMENT_METHODS = ["Bank transfer", "Wise", "PayPal", "Stripe", "Card", "Cash", "Other"] as const;

// ───────────── Settings ─────────────

export type BankDetails = Partial<Record<SaleCurrency, string>>;

/** Defaults from RFS's own invoice INV-1058, used until the settings page is saved. */
const DEFAULT_SETTINGS = {
  issuerName: "RED FEATHER SOLUTIONS (RFS) LTD",
  issuerAddress: "Continental House, 497 Sunleigh Road, Wembley\nEngland, HA0 4LY\nUnited Kingdom",
  vatNumber: "GB VAT 495987013",
  companyNumber: null as string | null,
  email: null as string | null,
  phone: null as string | null,
  website: null as string | null,
  numberPrefix: "INV-",
  nextNumber: 1059,
  defaultTermsDays: 0,
  defaultTaxRate: 20,
  footerNote: "All fees are listed in {CURRENCY} and are subject to sales tax (as applicable).",
};

export type InvoiceSettings = typeof DEFAULT_SETTINGS & { bank: BankDetails; saved: boolean };

function decodeBank(enc: string | null): BankDetails {
  if (!enc) return {};
  try {
    const v = JSON.parse(decryptField(enc)) as BankDetails;
    return Object.fromEntries(SALE_CURRENCIES.filter((c) => v[c]?.trim()).map((c) => [c, v[c]!.trim()])) as BankDetails;
  } catch {
    return {};
  }
}

/** Settings with bank details decrypted. Callers decide who may see them. */
export async function invoiceSettings(): Promise<InvoiceSettings> {
  const row = await db.invoiceSetting.findUnique({ where: { id: SETTINGS_ID } });
  if (!row) return { ...DEFAULT_SETTINGS, bank: {}, saved: false };
  return {
    issuerName: row.issuerName, issuerAddress: row.issuerAddress ?? "", vatNumber: row.vatNumber ?? "", companyNumber: row.companyNumber,
    email: row.email, phone: row.phone, website: row.website, numberPrefix: row.numberPrefix, nextNumber: row.nextNumber,
    defaultTermsDays: row.defaultTermsDays, defaultTaxRate: num(row.defaultTaxRate), footerNote: row.footerNote ?? "",
    bank: decodeBank(row.bankDetailsEnc), saved: true,
  };
}

export type SettingsInput = Omit<InvoiceSettings, "saved">;

export async function saveInvoiceSettings(actor: Actor, input: SettingsInput) {
  assertPermission(actor, "invoice.settings", "all");
  if (!input.issuerName.trim()) throw new AppError("Enter the company name shown on invoices.");
  if (!/^[A-Za-z0-9/_-]{0,20}$/.test(input.numberPrefix)) throw new AppError("The number prefix may use letters, digits, - / _ only.");
  if (!Number.isInteger(input.nextNumber) || input.nextNumber < 1) throw new AppError("The next invoice number must be a whole number.");
  const before = await db.invoiceSetting.findUnique({ where: { id: SETTINGS_ID } });
  if (before) {
    // Numbers are never reused: the next number may only move forward, and never onto an issued number.
    if (input.nextNumber < before.nextNumber || input.numberPrefix !== before.numberPrefix) {
      const taken = await db.invoice.findUnique({ where: { number: formatInvoiceNumber(input.numberPrefix, input.nextNumber) }, select: { id: true } });
      if (taken) throw new AppError(`${formatInvoiceNumber(input.numberPrefix, input.nextNumber)} is already used. Choose a higher number.`);
      if (input.numberPrefix === before.numberPrefix) throw new AppError(`The next number cannot go back below ${before.nextNumber}.`);
    }
  }
  const bank = Object.fromEntries(SALE_CURRENCIES.filter((c) => input.bank[c]?.trim()).map((c) => [c, input.bank[c]!.trim().slice(0, 1000)]));
  const data = {
    issuerName: input.issuerName.trim().slice(0, 200), issuerAddress: clean(input.issuerAddress, 500), vatNumber: clean(input.vatNumber, 60),
    companyNumber: clean(input.companyNumber, 60), email: clean(input.email, 160), phone: clean(input.phone, 40), website: clean(input.website, 200),
    numberPrefix: input.numberPrefix, nextNumber: input.nextNumber, defaultTermsDays: Math.max(0, Math.min(365, Math.round(input.defaultTermsDays))),
    defaultTaxRate: Math.max(0, Math.min(100, input.defaultTaxRate)), footerNote: clean(input.footerNote, 500),
    bankDetailsEnc: Object.keys(bank).length ? encryptField(JSON.stringify(bank)) : null, updatedById: actor.userId,
  };
  await db.invoiceSetting.upsert({ where: { id: SETTINGS_ID }, create: { id: SETTINGS_ID, ...data }, update: data });
  // Bank details are not written to the audit log in clear: only which currencies have them.
  const redact = (r: typeof before | typeof data | null) => (r ? { ...r, bankDetailsEnc: undefined } : null);
  await recordAudit({ actor, action: "invoice.settings", entityType: "InvoiceSetting", entityId: SETTINGS_ID, before: redact(before), after: { ...redact(data as never), bankCurrencies: Object.keys(bank) } });
}

// ───────────── Clients ─────────────

/** Sales staff ("self") see and manage only their own clients (salesperson on the client, or created by them). */
export function clientScope(actor: Actor): Prisma.ClientWhereInput {
  if (can(actor, "client.read", "all")) return {};
  return { OR: [{ ownerEmployeeId: actor.employeeId ?? "-" }, { createdById: actor.userId }] };
}

async function assertClientAccess(actor: Actor, id: string) {
  if (can(actor, "client.manage", "all") || can(actor, "client.read", "all")) return;
  if (!(await db.client.count({ where: { AND: [{ id }, clientScope(actor)] } }))) throw new NotFoundError("Client not found.");
}

export type ClientInput = {
  name: string; contactName?: string | null; email?: string | null; phone?: string | null; address?: string | null; country?: string | null;
  taxNumber?: string | null; currency: SaleCurrency; paymentTermsDays: number; department: SalesDepartment; ownerEmployeeId?: string | null; notes?: string | null;
};

function clientData(input: ClientInput) {
  if (!input.name.trim()) throw new AppError("Enter the client name.");
  return {
    name: input.name.trim().slice(0, 200), contactName: clean(input.contactName, 120), email: clean(input.email, 160), phone: clean(input.phone, 40),
    address: clean(input.address, 500), country: clean(input.country, 80), taxNumber: clean(input.taxNumber, 60), currency: input.currency,
    paymentTermsDays: Math.max(0, Math.min(365, Math.round(input.paymentTermsDays || 0))), department: input.department,
    ownerEmployeeId: input.ownerEmployeeId || null, notes: clean(input.notes, 1000),
  };
}

export async function saveClient(actor: Actor, id: string | null, input: ClientInput) {
  assertPermission(actor, "client.manage", "self");
  if (!can(actor, "client.manage", "all")) {
    if (!actor.employeeId) throw new AppError("Your login is not linked to an employee.");
    input = { ...input, ownerEmployeeId: actor.employeeId };
    if (id) await assertClientAccess(actor, id);
  }
  const data = clientData(input);
  // Duplicate guard: same name, or same email, among active clients.
  const dup = await db.client.findFirst({
    where: { archivedAt: null, NOT: id ? { id } : undefined, OR: [{ name: data.name }, ...(data.email ? [{ email: data.email }] : [])] },
    select: { name: true },
  });
  if (dup) throw new AppError(`A client "${dup.name}" with the same name or email already exists.`);
  const before = id ? await db.client.findUnique({ where: { id } }) : null;
  if (id && !before) throw new NotFoundError("Client not found.");
  const after = id ? await db.client.update({ where: { id }, data }) : await db.client.create({ data: { ...data, createdById: actor.userId } });
  await recordAudit({ actor, action: id ? "client.update" : "client.create", entityType: "Client", entityId: after.id, before, after });
  return after;
}

export async function setClientArchived(actor: Actor, id: string, archived: boolean) {
  assertPermission(actor, "client.manage", "self");
  await assertClientAccess(actor, id);
  await db.client.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
  await recordAudit({ actor, action: archived ? "client.archive" : "client.restore", entityType: "Client", entityId: id });
}

export async function listClients(actor: Actor, opts: { q?: string; archived?: boolean } = {}) {
  assertPermission(actor, "client.read", "self");
  const clients = await db.client.findMany({
    where: { ...clientScope(actor), archivedAt: opts.archived ? { not: null } : null, ...(opts.q ? { OR: [{ name: { contains: opts.q } }, { contactName: { contains: opts.q } }, { email: { contains: opts.q } }] } : {}) },
    include: { owner: { select: { fullName: true } }, invoices: { where: { status: { in: ["ISSUED", "PARTIALLY_PAID", "PAID"] } }, select: { currency: true, total: true, amountPaid: true } } },
    orderBy: { name: "asc" },
  });
  return clients.map((c) => {
    const per = new Map<SaleCurrency, { billed: number; paid: number }>();
    for (const i of c.invoices) {
      const p = per.get(i.currency) ?? { billed: 0, paid: 0 };
      p.billed = round2(p.billed + num(i.total));
      p.paid = round2(p.paid + num(i.amountPaid));
      per.set(i.currency, p);
    }
    return { ...c, owner: c.owner?.fullName ?? null, totals: [...per.entries()].map(([currency, t]) => ({ currency, ...t, outstanding: balanceOf(t.billed, t.paid) })), invoiceCount: c.invoices.length };
  });
}

export async function getClient(actor: Actor, id: string) {
  assertPermission(actor, "client.read", "self");
  const c = await db.client.findFirst({ where: { AND: [{ id }, clientScope(actor)] }, include: { owner: { select: { fullName: true } } } });
  if (!c) throw new NotFoundError("Client not found.");
  return c;
}

export async function clientOptions(actor?: Actor) {
  return db.client.findMany({
    where: { archivedAt: null, ...(actor ? clientScope(actor) : {}) },
    select: { id: true, name: true, currency: true, paymentTermsDays: true, department: true, ownerEmployeeId: true },
    orderBy: { name: "asc" },
  });
}

// ───────────── Invoices ─────────────

/** Sales staff ("self") see and manage only invoices where they are the salesperson (or that they created). */
export function invoiceScope(actor: Actor): Prisma.InvoiceWhereInput {
  if (can(actor, "invoice.read", "all")) return {};
  return { OR: [{ salespersonId: actor.employeeId ?? "-" }, { createdById: actor.userId }] };
}

async function assertInvoiceAccess(actor: Actor, id: string) {
  if (can(actor, "invoice.manage", "all")) return;
  const found = await db.invoice.count({ where: { AND: [{ id }, invoiceScope(actor)] } });
  if (!found) throw new NotFoundError("Invoice not found.");
}

export type LineInput = { title: string; description?: string | null; quantity: number; unitPrice: number; taxRate: number };
export type DraftInput = {
  clientId: string; currency: SaleCurrency; issueDate: string; dueDate: string; department: SalesDepartment;
  salespersonId?: string | null; comments?: string | null; lines: LineInput[];
  /** Links (kept when omitted on update). */
  dealId?: string | null; projectId?: string | null;
  /** Issuing company (default company when empty) and the bank account printed on the invoice. */
  companyId?: string | null; bankId?: string | null;
};

async function companyAndBank(input: { companyId?: string | null; bankId?: string | null; currency: SaleCurrency }) {
  const company = input.companyId ? await db.invoiceCompany.findUnique({ where: { id: input.companyId } }) : await defaultCompany();
  if (!company || !company.active) throw new AppError("Choose the company issuing this invoice (add one in Invoice settings).");
  if (input.bankId) {
    const bank = await db.invoiceBank.findUnique({ where: { id: input.bankId }, select: { companyId: true, currency: true, active: true } });
    if (!bank || bank.companyId !== company.id || !bank.active) throw new AppError("Choose a bank account of this company.");
    if (bank.currency !== input.currency) throw new AppError(`That bank account is for ${bank.currency}; this invoice is in ${input.currency}.`);
  }
  return { companyId: company.id, bankId: input.bankId || null };
}

function validateDraft(input: DraftInput) {
  if (!input.clientId) throw new AppError("Choose the client.");
  if (!SALE_CURRENCIES.includes(input.currency)) throw new AppError("Choose the currency.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate) || !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) throw new AppError("Choose the invoice and due dates.");
  if (input.dueDate < input.issueDate) throw new AppError("The due date cannot be before the invoice date.");
  const lines = input.lines.filter((l) => l.title.trim());
  if (!lines.length) throw new AppError("Add at least one line.");
  for (const l of lines) {
    if (!(l.quantity > 0) || l.quantity > 100_000) throw new AppError(`Check the quantity on "${l.title}".`);
    if (!(l.unitPrice >= 0) || l.unitPrice > 10_000_000) throw new AppError(`Check the price on "${l.title}".`);
    if (!(l.taxRate >= 0 && l.taxRate <= 100)) throw new AppError(`Check the tax rate on "${l.title}".`);
  }
  if (toCents(invoiceTotals(lines).total) <= 0) throw new AppError("The invoice total must be more than 0.");
  return lines;
}

function linesData(lines: LineInput[]) {
  return lines.map((l, i) => {
    const t = lineTotals(l);
    return {
      position: i, title: l.title.trim().slice(0, 200), description: clean(l.description, 500), quantity: round2(l.quantity),
      unitPrice: round2(l.unitPrice), taxRate: round2(l.taxRate), amount: t.amount, taxAmount: t.taxAmount,
    };
  });
}

/** Create (id null) or update a draft. Issued invoices cannot be edited. */
export async function saveDraft(actor: Actor, id: string | null, input: DraftInput) {
  assertPermission(actor, "invoice.manage", "self");
  if (!can(actor, "invoice.manage", "all")) {
    if (!actor.employeeId) throw new AppError("Your login is not linked to an employee.");
    input = { ...input, salespersonId: actor.employeeId };
    if (id) await assertInvoiceAccess(actor, id);
  }
  const lines = validateDraft(input);
  const client = await db.client.findFirst({ where: { AND: [{ id: input.clientId }, clientScope(actor)] }, select: { id: true } });
  if (!client) throw new AppError("Choose one of your clients.");
  const totals = invoiceTotals(lines);
  const cb = await companyAndBank(input);
  const data = {
    ...cb,
    clientId: input.clientId, currency: input.currency, issueDate: d0(input.issueDate), dueDate: d0(input.dueDate), department: input.department,
    salespersonId: input.salespersonId || null, comments: clean(input.comments, 4000), ...totals,
    ...(input.dealId !== undefined ? { dealId: input.dealId || null } : {}),
    ...(input.projectId !== undefined ? { projectId: input.projectId || null } : {}),
  };
  if (id) {
    const before = await db.invoice.findUnique({ where: { id }, include: { lines: true } });
    if (!before) throw new NotFoundError("Invoice not found.");
    if (before.status !== "DRAFT") throw new AppError("Only drafts can be edited. Cancel the invoice and issue a new one to correct it.");
    const after = await db.$transaction(async (tx) => {
      await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
      return tx.invoice.update({ where: { id }, data: { ...data, lines: { create: linesData(lines) } }, include: { lines: true } });
    });
    await recordAudit({ actor, action: "invoice.draft_update", entityType: "Invoice", entityId: id, before, after });
    return after;
  }
  const after = await db.invoice.create({ data: { ...data, createdById: actor.userId, lines: { create: linesData(lines) } }, include: { lines: true } });
  await recordAudit({ actor, action: "invoice.draft_create", entityType: "Invoice", entityId: after.id, after });
  return after;
}

export async function deleteDraft(actor: Actor, id: string) {
  assertPermission(actor, "invoice.manage", "self");
  await assertInvoiceAccess(actor, id);
  const before = await db.invoice.findUnique({ where: { id }, include: { lines: true } });
  if (!before) throw new NotFoundError("Invoice not found.");
  if (before.status !== "DRAFT") throw new AppError("Issued invoices cannot be deleted; cancel them instead.");
  await db.invoice.delete({ where: { id } });
  await recordAudit({ actor, action: "invoice.draft_delete", entityType: "Invoice", entityId: id, before });
}

export type InvoiceSnapshot = {
  companyId?: string;
  logoPath?: string | null;
  issuer: { name: string; address: string; vatNumber: string | null; companyNumber: string | null; email: string | null; phone: string | null; website: string | null };
  billTo: { name: string; contactName: string | null; address: string | null; country: string | null; email: string | null; taxNumber: string | null };
  bank: string | null;
  footer: string | null;
};

type CompanyLike = { id: string; name: string; address: string | null; vatNumber: string | null; companyNumber: string | null; email: string | null; phone: string | null; website: string | null; footerNote: string | null; logoPath: string | null };
type ClientLike = { name: string; contactName: string | null; address: string | null; country: string | null; email: string | null; taxNumber: string | null };

function buildSnapshot(company: CompanyLike, bank: string | null, client: ClientLike, currency: SaleCurrency): InvoiceSnapshot {
  return {
    companyId: company.id,
    logoPath: company.logoPath,
    issuer: { name: company.name, address: company.address ?? "", vatNumber: company.vatNumber, companyNumber: company.companyNumber, email: company.email, phone: company.phone, website: company.website },
    billTo: { name: client.name, contactName: client.contactName, address: client.address, country: client.country, email: client.email, taxNumber: client.taxNumber },
    bank,
    footer: company.footerNote ? company.footerNote.replaceAll("{CURRENCY}", currency) : null,
  };
}

/** Company + bank text for an invoice: its own choice, else the company's default bank for the currency. */
async function issuerFor(inv: { companyId: string | null; bankId: string | null; currency: SaleCurrency }) {
  const company = inv.companyId ? await db.invoiceCompany.findUnique({ where: { id: inv.companyId } }) : await defaultCompany();
  if (!company) return { company: null, bank: null };
  const bankId = inv.bankId ?? (await db.invoiceBank.findFirst({ where: { companyId: company.id, currency: inv.currency, active: true }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], select: { id: true } }))?.id;
  const bank = await bankDetails(bankId);
  return { company, bank: bank?.details ?? null, bankId: bank?.id ?? null };
}

/** Issue a draft: next number (row-locked, never reused), freeze issuer / client / bank details. */
export async function issueInvoice(actor: Actor, id: string) {
  assertPermission(actor, "invoice.manage", "self");
  await assertInvoiceAccess(actor, id);
  const inv = await db.invoice.findUnique({ where: { id }, include: { client: true, lines: true } });
  if (!inv) throw new NotFoundError("Invoice not found.");
  if (inv.status !== "DRAFT") throw new AppError("This invoice is already issued.");
  if (!inv.lines.length) throw new AppError("Add at least one line.");
  const { company, bank, bankId } = await issuerFor(inv);
  if (!company) throw new AppError("Add the issuing company in Invoice settings first.");
  if (!bank) throw new AppError(`Add a ${inv.currency} bank account for ${company.name} in Invoice settings (or choose one on the invoice), so the client knows where to pay.`);
  const snapshot = buildSnapshot(company, bank, inv.client, inv.currency);
  const after = await db.$transaction(async (tx) => {
    // Lock the company row so two people issuing at once never get the same number.
    const rows = await tx.$queryRaw<{ numberPrefix: string; nextNumber: number }[]>`SELECT numberPrefix, nextNumber FROM InvoiceCompany WHERE id = ${company.id} FOR UPDATE`;
    const row = rows[0]!;
    let n = Number(row.nextNumber);
    let number = formatInvoiceNumber(row.numberPrefix, n);
    while (await tx.invoice.findUnique({ where: { number }, select: { id: true } })) number = formatInvoiceNumber(row.numberPrefix, ++n);
    await tx.invoiceCompany.update({ where: { id: company.id }, data: { nextNumber: n + 1 } });
    return tx.invoice.update({
      where: { id },
      data: { number, status: "ISSUED", companyId: company.id, bankId, issuedAt: new Date(), issuedById: actor.userId, snapshot: snapshot as unknown as Prisma.InputJsonValue },
    });
  });
  await recordAudit({ actor, action: "invoice.issue", entityType: "Invoice", entityId: id, after: { number: after.number, total: num(after.total), currency: after.currency } });
  return after;
}

export async function markSent(actor: Actor, id: string, sent: boolean) {
  assertPermission(actor, "invoice.manage", "self");
  await assertInvoiceAccess(actor, id);
  const inv = await db.invoice.findUnique({ where: { id }, select: { status: true } });
  if (!inv) throw new NotFoundError("Invoice not found.");
  if (inv.status === "DRAFT" || inv.status === "CANCELLED") throw new AppError("Only issued invoices can be marked as sent.");
  await db.invoice.update({ where: { id }, data: { sentAt: sent ? new Date() : null } });
  await recordAudit({ actor, action: sent ? "invoice.sent" : "invoice.unsent", entityType: "Invoice", entityId: id });
}

export async function cancelInvoice(actor: Actor, id: string, reason: string) {
  assertPermission(actor, "invoice.manage", "self");
  await assertInvoiceAccess(actor, id);
  if (reason.trim().length < 3) throw new AppError("Give a reason for cancelling.");
  const inv = await db.invoice.findUnique({ where: { id }, include: { payments: { where: { reversedAt: null }, select: { id: true } } } });
  if (!inv) throw new NotFoundError("Invoice not found.");
  if (inv.status === "DRAFT") throw new AppError("A draft is deleted, not cancelled.");
  if (inv.status === "CANCELLED") throw new AppError("This invoice is already cancelled.");
  if (inv.payments.length) throw new AppError("Reverse the payments on this invoice before cancelling it.");
  await db.invoice.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason.trim().slice(0, 500) } });
  await recordAudit({ actor, action: "invoice.cancel", entityType: "Invoice", entityId: id, after: { number: inv.number, reason } });
}

/** A new draft with the same client, currency and lines, dated today. */
export async function duplicateInvoice(actor: Actor, id: string) {
  assertPermission(actor, "invoice.manage", "self");
  await assertInvoiceAccess(actor, id);
  const inv = await db.invoice.findUnique({ where: { id }, include: { lines: { orderBy: { position: "asc" } }, client: { select: { paymentTermsDays: true } } } });
  if (!inv) throw new NotFoundError("Invoice not found.");
  const today = toDateOnlyString(todayInPKT());
  return saveDraft(actor, null, {
    clientId: inv.clientId, currency: inv.currency, issueDate: today, dueDate: addDaysIso(today, inv.client.paymentTermsDays), department: inv.department,
    salespersonId: inv.salespersonId, comments: inv.comments, companyId: inv.companyId, bankId: inv.bankId,
    lines: inv.lines.map((l) => ({ title: l.title, description: l.description, quantity: num(l.quantity), unitPrice: num(l.unitPrice), taxRate: num(l.taxRate) })),
  });
}

export type InvoiceListFilter = { view?: "all" | "draft" | "outstanding" | "overdue" | "paid" | "cancelled"; clientId?: string; q?: string };

export async function listInvoices(actor: Actor, f: InvoiceListFilter = {}) {
  assertPermission(actor, "invoice.read", "self");
  const today = d0(toDateOnlyString(todayInPKT()));
  const where: Prisma.InvoiceWhereInput = {
    ...invoiceScope(actor),
    ...(f.clientId ? { clientId: f.clientId } : {}),
    ...(f.q ? { OR: [{ number: { contains: f.q } }, { client: { name: { contains: f.q } } }] } : {}),
    ...(f.view === "draft" ? { status: "DRAFT" } : {}),
    ...(f.view === "outstanding" ? { status: { in: ["ISSUED", "PARTIALLY_PAID"] } } : {}),
    ...(f.view === "overdue" ? { status: { in: ["ISSUED", "PARTIALLY_PAID"] }, dueDate: { lt: today } } : {}),
    ...(f.view === "paid" ? { status: "PAID" } : {}),
    ...(f.view === "cancelled" ? { status: "CANCELLED" } : {}),
  };
  const rows = await db.invoice.findMany({
    where,
    include: { client: { select: { id: true, name: true } }, salesperson: { select: { fullName: true } } },
    orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
  return rows.map((r) => ({
    id: r.id, number: r.number, client: r.client, currency: r.currency, issueDate: iso(r.issueDate), dueDate: iso(r.dueDate), status: r.status as StoredStatus,
    total: num(r.total), paid: num(r.amountPaid), balance: balanceOf(num(r.total), num(r.amountPaid)), sentAt: r.sentAt, salesperson: r.salesperson?.fullName ?? null,
  }));
}

/** Totals per currency for the invoice page cards: outstanding, overdue, paid in the last 30 days. */
export async function invoiceStats(actor: Actor) {
  assertPermission(actor, "invoice.read", "self");
  const today = toDateOnlyString(todayInPKT());
  const [open, payments] = await Promise.all([
    db.invoice.findMany({ where: { AND: [invoiceScope(actor), { status: { in: ["ISSUED", "PARTIALLY_PAID"] } }] }, select: { currency: true, total: true, amountPaid: true, dueDate: true } }),
    db.invoicePayment.findMany({ where: { reversedAt: null, paidOn: { gte: d0(addDaysIso(today, -30)) }, invoice: invoiceScope(actor) }, select: { amount: true, invoice: { select: { currency: true } } } }),
  ]);
  const by = () => Object.fromEntries(SALE_CURRENCIES.map((c) => [c, 0])) as Record<SaleCurrency, number>;
  const outstanding = by(), overdue = by(), collected = by();
  let overdueCount = 0;
  for (const i of open) {
    const bal = balanceOf(num(i.total), num(i.amountPaid));
    outstanding[i.currency] = round2(outstanding[i.currency] + bal);
    if (iso(i.dueDate) < today && bal > 0) {
      overdue[i.currency] = round2(overdue[i.currency] + bal);
      overdueCount++;
    }
  }
  for (const p of payments) collected[p.invoice.currency] = round2(collected[p.invoice.currency] + num(p.amount));
  return { outstanding, overdue, collected, openCount: open.length, overdueCount };
}

export async function getInvoice(actor: Actor, id: string) {
  assertPermission(actor, "invoice.read", "self");
  const inv = await db.invoice.findFirst({
    where: { AND: [{ id }, invoiceScope(actor)] },
    include: {
      client: true, salesperson: { select: { id: true, fullName: true } }, lines: { orderBy: { position: "asc" } },
      payments: { orderBy: { paidOn: "asc" } },
    },
  });
  if (!inv) throw new NotFoundError("Invoice not found.");
  const userIds = [...new Set([inv.createdById, inv.issuedById, ...inv.payments.map((p) => p.recordedById)].filter((x): x is string => !!x))];
  const users = await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } });
  return { ...inv, userNames: Object.fromEntries(users.map((u) => [u.id, u.displayName])) as Record<string, string> };
}

// ───────────── Payments ─────────────

export type PaymentInput = { paidOn: string; amount: number; feeAmount: number; method: string; reference?: string | null; notes?: string | null };

/**
 * Record money received. Never more than the balance; a reference already used with the same method is refused.
 * Also adds the matching Received sale on the Sales page (salesperson, department, live USD rate, VAT share).
 */
export async function recordPayment(actor: Actor, invoiceId: string, input: PaymentInput) {
  assertPermission(actor, "payment.record", "all");
  const inv = await db.invoice.findUnique({ where: { id: invoiceId }, include: { client: { select: { name: true, email: true, phone: true } }, lines: { orderBy: { position: "asc" }, take: 3 } } });
  if (!inv) throw new NotFoundError("Invoice not found.");
  if (inv.status !== "ISSUED" && inv.status !== "PARTIALLY_PAID") throw new AppError(inv.status === "PAID" ? "This invoice is already fully paid." : "Payments can only be recorded on issued invoices.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) throw new AppError("Choose the payment date.");
  if (input.paidOn > toDateOnlyString(todayInPKT())) throw new AppError("The payment date cannot be in the future.");
  const total = num(inv.total);
  const paid = num(inv.amountPaid);
  const balance = balanceOf(total, paid);
  const amount = round2(input.amount);
  const fee = round2(input.feeAmount || 0);
  if (!(amount > 0)) throw new AppError("Enter the amount received.");
  if (toCents(amount) > toCents(balance)) throw new AppError(`That is more than the balance (${balance.toFixed(2)} ${inv.currency}).`);
  if (fee < 0 || fee > amount) throw new AppError("The fee must be between 0 and the amount.");
  const reference = clean(input.reference, 120);
  if (reference) {
    const dup = await db.invoicePayment.findFirst({ where: { method: input.method, reference, reversedAt: null }, select: { invoice: { select: { number: true } } } });
    if (dup) throw new AppError(`A ${input.method} payment with reference "${reference}" is already recorded (${dup.invoice.number}).`);
  }
  if (await isSalesMonthLocked(input.paidOn)) throw new AppError("Sales for that month are locked. Unlock the month on the Sales page to record this payment.");

  // VAT share of this payment, so the Sales page net matches (gross − VAT − fees).
  const vatShare = total > 0 ? fromCents(Math.round((toCents(amount) * toCents(num(inv.taxTotal))) / toCents(total))) : 0;
  const fx = inv.currency === "USD" ? { rate: 1, source: "BASE", at: null as Date | null } : await usdRate(inv.currency, { fresh: true }).then((r) => ({ rate: r.rate, source: "LIVE", at: r.fetchedAt }));
  const usd = saleUsd({ gross: amount, tax: 0, vat: vatShare, fee: 0, bankFee: fee, rate: fx.rate });
  const newPaid = round2(paid + amount);
  const status = paymentStatus(inv.status, total, newPaid);

  const payment = await db.$transaction(async (tx) => {
    const sale = await tx.saleEntry.create({
      data: {
        saleDate: d0(input.paidOn), department: inv.department, status: "RECEIVED", ownerEmployeeId: inv.salespersonId, client: inv.client.name,
        contactPhone: inv.client.phone, contactEmail: inv.client.email, project: `${inv.number} · ${inv.lines.map((l) => l.title).join(", ")}`.slice(0, 200),
        paymentMode: "Invoice", account: input.method.slice(0, 60), currency: inv.currency, grossAmount: amount, taxAmount: 0, vatAmount: vatShare,
        feeAmount: 0, bankFeeAmount: fee, fxRate: fx.rate, fxSource: fx.source, fxFetchedAt: fx.at, netUsd: usd.netUsd,
        paymentDate: d0(input.paidOn), reference: reference ?? inv.number, notes: `Payment for invoice ${inv.number}`, createdById: actor.userId,
      },
    });
    const p = await tx.invoicePayment.create({
      data: { invoiceId, paidOn: d0(input.paidOn), amount, feeAmount: fee, method: input.method.slice(0, 30), reference, notes: clean(input.notes, 500), saleEntryId: sale.id, recordedById: actor.userId },
    });
    await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: newPaid, status } });
    return p;
  });
  await recordAudit({ actor, action: "invoice.payment", entityType: "Invoice", entityId: invoiceId, after: { payment: payment.id, amount, fee, currency: inv.currency, method: input.method, reference, status } });
  return payment;
}

/** Reverse a payment (kept for the record) and remove its sale from the Sales page. */
export async function reversePayment(actor: Actor, paymentId: string, note: string) {
  assertPermission(actor, "payment.record", "all");
  if (note.trim().length < 3) throw new AppError("Give a reason for reversing the payment.");
  const p = await db.invoicePayment.findUnique({ where: { id: paymentId }, include: { invoice: true } });
  if (!p) throw new NotFoundError("Payment not found.");
  if (p.reversedAt) throw new AppError("This payment is already reversed.");
  if (await isSalesMonthLocked(iso(p.paidOn))) throw new AppError("Sales for that month are locked. Unlock the month on the Sales page first.");
  const newPaid = round2(num(p.invoice.amountPaid) - num(p.amount));
  const status = paymentStatus(p.invoice.status, num(p.invoice.total), newPaid);
  await db.$transaction(async (tx) => {
    await tx.invoicePayment.update({ where: { id: paymentId }, data: { reversedAt: new Date(), reversedById: actor.userId, reverseNote: note.trim().slice(0, 500), saleEntryId: null } });
    if (p.saleEntryId) await tx.saleEntry.deleteMany({ where: { id: p.saleEntryId } });
    await tx.invoice.update({ where: { id: p.invoiceId }, data: { amountPaid: Math.max(0, newPaid), status } });
  });
  await recordAudit({ actor, action: "invoice.payment_reversed", entityType: "Invoice", entityId: p.invoiceId, before: { payment: p.id, amount: num(p.amount) }, after: { status, note } });
}

// ───────────── PDF data ─────────────

export type InvoicePdfData = {
  number: string | null;
  status: StoredStatus;
  currency: SaleCurrency;
  issueDate: string;
  dueDate: string;
  snapshot: InvoiceSnapshot;
  lines: { title: string; description: string | null; quantity: number; unitPrice: number; amount: number; taxRate: number }[];
  subtotal: number;
  taxTotal: number;
  total: number;
  paid: number;
  comments: string | null;
};

/** Issued invoices use their frozen snapshot; drafts show current settings (marked DRAFT on the PDF). */
export async function invoicePdfData(actor: Actor, id: string): Promise<InvoicePdfData> {
  const inv = await getInvoice(actor, id);
  let snapshot = inv.snapshot as unknown as InvoiceSnapshot | null;
  if (!snapshot) {
    const { company, bank } = await issuerFor(inv);
    if (!company) throw new AppError("Add the issuing company in Invoice settings first.");
    snapshot = buildSnapshot(company, bank, inv.client, inv.currency);
  }
  return {
    number: inv.number, status: inv.status, currency: inv.currency, issueDate: iso(inv.issueDate), dueDate: iso(inv.dueDate), snapshot,
    lines: inv.lines.map((l) => ({ title: l.title, description: l.description, quantity: num(l.quantity), unitPrice: num(l.unitPrice), amount: num(l.amount), taxRate: num(l.taxRate) })),
    subtotal: num(inv.subtotal), taxTotal: num(inv.taxTotal), total: num(inv.total), paid: num(inv.amountPaid), comments: inv.comments,
  };
}

/** Employees that can be credited as salesperson on an invoice (ticked "Sales employee"). */
export function invoiceSalespeople() {
  return db.employee.findMany({ where: { status: "ACTIVE", isSales: true }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true } });
}
