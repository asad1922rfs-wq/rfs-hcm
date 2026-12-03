"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { formObject, runAction } from "@/server/action";
import {
  cancelInvoice, deleteDraft, duplicateInvoice, issueInvoice, markSent, PAYMENT_METHODS, recordPayment, reversePayment, saveClient,
  saveDraft, saveInvoiceSettings, setClientArchived,
} from "@/server/services/invoices";
import { SALE_CURRENCIES, SALES_DEPARTMENTS } from "@/core/sales/tracking";
import type { ActionResult } from "@/server/errors";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const text = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const isoDate = (label: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `Choose the ${label}.`);

function refresh(invoiceId?: string, clientId?: string) {
  revalidatePath("/invoices");
  if (invoiceId) revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/clients");
  if (clientId) revalidatePath(`/clients/${clientId}`);
  revalidatePath("/sales");
}

// ───────────── Clients ─────────────

const clientSchema = z.object({
  name: z.string().trim().min(1, "Enter the client name.").max(200),
  contactName: text(120),
  email: z.preprocess(blank, z.email("Enter a valid email.").max(160).optional()),
  phone: text(40),
  address: text(500),
  country: text(80),
  taxNumber: text(60),
  currency: z.enum(SALE_CURRENCIES),
  paymentTermsDays: z.preprocess((v) => blank(v) ?? 0, z.coerce.number().int().min(0).max(365)),
  department: z.enum(SALES_DEPARTMENTS),
  ownerEmployeeId: text(40),
  notes: text(1000),
});

export async function saveClientAction(id: string | null, _prev: ActionResult<{ id: string }> | null, fd: FormData): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const c = await saveClient(await requireActor(), id, clientSchema.parse(formObject(fd)));
    refresh(undefined, c.id);
    return { ok: true, message: id ? "Client updated." : "Client added.", data: { id: c.id } };
  });
}

export async function archiveClientAction(id: string, archived: boolean): Promise<ActionResult> {
  return runAction(async () => {
    await setClientArchived(await requireActor(), id, archived);
    refresh(undefined, id);
    return { ok: true, message: archived ? "Client archived." : "Client restored." };
  });
}

// ───────────── Invoices ─────────────

const draftSchema = z.object({
  clientId: z.string().min(1, "Choose the client."),
  currency: z.enum(SALE_CURRENCIES),
  issueDate: isoDate("invoice date"),
  dueDate: isoDate("due date"),
  department: z.enum(SALES_DEPARTMENTS),
  salespersonId: z.string().max(40).nullable().optional(),
  comments: z.string().max(4000).nullable().optional(),
  dealId: z.string().max(40).nullable().optional(),
  projectId: z.string().max(40).nullable().optional(),
  companyId: z.string().max(40).nullable().optional(),
  bankId: z.string().max(40).nullable().optional(),
  lines: z.array(z.object({
    title: z.string().max(200),
    description: z.string().max(500).nullable().optional(),
    quantity: z.coerce.number(),
    unitPrice: z.coerce.number(),
    taxRate: z.coerce.number(),
  })).max(100),
});

export async function saveDraftAction(id: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const inv = await saveDraft(await requireActor(), id, draftSchema.parse(input));
    refresh(inv.id, inv.clientId);
    return { ok: true, message: "Draft saved.", data: { id: inv.id } };
  });
}

export async function deleteDraftAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await deleteDraft(await requireActor(), id);
    refresh();
    return { ok: true, message: "Draft deleted." };
  });
}

export async function issueInvoiceAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const inv = await issueInvoice(await requireActor(), id);
    refresh(id, inv.clientId);
    return { ok: true, message: `Invoice ${inv.number} issued.` };
  });
}

export async function markSentAction(id: string, sent: boolean): Promise<ActionResult> {
  return runAction(async () => {
    await markSent(await requireActor(), id, sent);
    refresh(id);
    return { ok: true, message: sent ? "Marked as sent." : "Sent mark removed." };
  });
}

export async function cancelInvoiceAction(id: string, reason: string): Promise<ActionResult> {
  return runAction(async () => {
    await cancelInvoice(await requireActor(), id, z.string().max(500).parse(reason));
    refresh(id);
    return { ok: true, message: "Invoice cancelled. Its number stays used." };
  });
}

export async function duplicateInvoiceAction(id: string): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const inv = await duplicateInvoice(await requireActor(), id);
    refresh(inv.id);
    return { ok: true, message: "Copied into a new draft.", data: { id: inv.id } };
  });
}

// ───────────── Payments ─────────────

const paymentSchema = z.object({
  paidOn: isoDate("payment date"),
  amount: z.coerce.number({ error: "Enter the amount." }).gt(0, "Enter the amount received."),
  feeAmount: z.preprocess((v) => blank(v) ?? 0, z.coerce.number().min(0)),
  method: z.enum(PAYMENT_METHODS),
  reference: text(120),
  notes: text(500),
});

export async function recordPaymentAction(invoiceId: string, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    await recordPayment(await requireActor(), invoiceId, paymentSchema.parse(formObject(fd)));
    refresh(invoiceId);
    return { ok: true, message: "Payment recorded — also added to the Sales page as Received." };
  });
}

export async function reversePaymentAction(paymentId: string, invoiceId: string, note: string): Promise<ActionResult> {
  return runAction(async () => {
    await reversePayment(await requireActor(), paymentId, z.string().max(500).parse(note));
    refresh(invoiceId);
    return { ok: true, message: "Payment reversed and removed from the Sales page." };
  });
}

// ───────────── Settings ─────────────

const settingsSchema = z.object({
  issuerName: z.string().trim().min(1, "Enter the company name.").max(200),
  issuerAddress: z.string().max(500).default(""),
  vatNumber: z.string().max(60).default(""),
  companyNumber: text(60),
  email: z.preprocess(blank, z.email("Enter a valid email.").optional()),
  phone: text(40),
  website: text(200),
  numberPrefix: z.string().trim().max(20),
  nextNumber: z.coerce.number().int().min(1),
  defaultTermsDays: z.coerce.number().int().min(0).max(365),
  defaultTaxRate: z.coerce.number().min(0).max(100),
  footerNote: z.string().max(500).default(""),
  bankGBP: z.string().max(1000).default(""),
  bankUSD: z.string().max(1000).default(""),
  bankEUR: z.string().max(1000).default(""),
});

export async function saveInvoiceSettingsAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const v = settingsSchema.parse(formObject(fd));
    await saveInvoiceSettings(await requireActor(), {
      issuerName: v.issuerName, issuerAddress: v.issuerAddress, vatNumber: v.vatNumber, companyNumber: v.companyNumber ?? null, email: v.email ?? null,
      phone: v.phone ?? null, website: v.website ?? null, numberPrefix: v.numberPrefix, nextNumber: v.nextNumber, defaultTermsDays: v.defaultTermsDays,
      defaultTaxRate: v.defaultTaxRate, footerNote: v.footerNote, bank: { GBP: v.bankGBP, USD: v.bankUSD, EUR: v.bankEUR },
    });
    revalidatePath("/settings/invoicing");
    revalidatePath("/invoices");
    return { ok: true, message: "Invoice settings saved." };
  });
}
