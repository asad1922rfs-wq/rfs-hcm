"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { can, requireActor } from "@/server/auth/session";
import { formObject, runAction } from "@/server/action";
import { createSale, deleteSale, setSalesMonthLock, updateSale } from "@/server/services/sales-tracking";
import { usdRate } from "@/server/services/fx";
import { MAX_SALE_AMOUNT, SALE_CURRENCIES, SALE_STATUSES, SALES_DEPARTMENTS, type SaleCurrency } from "@/core/sales/tracking";
import { AppError, type ActionResult } from "@/server/errors";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const amount = (label: string, required = false) => {
  const n = z.coerce.number({ error: `${label} must be a number.` }).min(0, `${label} cannot be negative.`).max(MAX_SALE_AMOUNT, `${label} is too large.`);
  return required ? z.preprocess(blank, n.gt(0, `${label} must be more than 0.`)) : z.preprocess((v) => blank(v) ?? 0, n);
};
const text = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const date = z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.").optional());

const saleSchema = z.object({
  saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the sale date."),
  department: z.enum(SALES_DEPARTMENTS, { error: "Choose the department." }),
  status: z.enum(SALE_STATUSES, { error: "Choose the status." }),
  ownerEmployeeId: text(40),
  client: z.string().trim().min(1, "Enter the client name.").max(200),
  contactPhone: text(40),
  contactEmail: z.preprocess(blank, z.email("Enter a valid email.").max(120).optional()),
  project: text(200),
  website: text(200),
  milestoneId: text(40),
  platform: text(80),
  paymentMode: text(40),
  account: text(60),
  currency: z.enum(SALE_CURRENCIES, { error: "Choose the currency." }),
  grossAmount: amount("Gross amount", true),
  receivedCurrency: z.preprocess(blank, z.enum(SALE_CURRENCIES).optional()),
  receivedAmount: z.preprocess(blank, z.coerce.number({ error: "Received amount must be a number." }).min(0).max(MAX_SALE_AMOUNT).optional()),
  taxAmount: amount("Tax"),
  vatAmount: amount("VAT"),
  feeAmount: amount("Platform fee"),
  bankFeeAmount: amount("Bank / FX fee"),
  manualRate: z.preprocess(blank, z.coerce.number({ error: "Rate must be a number." }).gt(0, "Rate must be more than 0.").lt(1000).optional()),
  deliveryDate: date,
  paymentDate: date,
  reference: text(120),
  notes: text(500),
  refreshRate: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
});

function parse(fd: FormData) {
  const v = saleSchema.parse({ ...formObject(fd), refreshRate: fd.get("refreshRate") });
  const override = fd.get("overrideRate") === "on";
  if (override && v.manualRate === undefined) throw new AppError("Enter the exchange rate, or untick the manual rate.");
  // A manual rate only counts when the override box is ticked.
  return { ...v, manualRate: override ? (v.manualRate ?? null) : null };
}

export async function saveSaleAction(id: string | null, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requireActor();
    const input = parse(fd);
    if (id) await updateSale(actor, id, input);
    else await createSale(actor, input);
    revalidatePath("/sales");
    return { ok: true, message: id ? "Sale updated." : "Sale added." };
  });
}

export async function deleteSaleAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await deleteSale(await requireActor(), id);
    revalidatePath("/sales");
    return { ok: true, message: "Sale deleted." };
  });
}

export async function lockSalesMonthAction(month: string, locked: boolean): Promise<ActionResult> {
  return runAction(async () => {
    await setSalesMonthLock(await requireActor(), month, locked);
    revalidatePath("/sales");
    return { ok: true, message: locked ? "Month locked — sales staff can no longer change it." : "Month unlocked." };
  });
}

/** Live rate preview for the entry form (the saved rate is fetched again at the moment of saving). */
export async function liveRateAction(currency: string): Promise<ActionResult<{ rate: number; fetchedAt: string; provider: string }>> {
  return runAction(async () => {
    const actor = await requireActor();
    if (!can(actor, "sales.manage", "self")) return { ok: false, error: "Not allowed." };
    const c = z.enum(SALE_CURRENCIES).parse(currency) as SaleCurrency;
    const r = await usdRate(c);
    return { ok: true, data: { rate: r.rate, fetchedAt: r.fetchedAt.toISOString(), provider: r.provider } };
  });
}
