"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor, can } from "@/server/auth/session";
import { formObject, runAction } from "@/server/action";
import { createSale, deleteSale, updateSale } from "@/server/services/sales-tracking";
import { usdRate } from "@/server/services/fx";
import { MAX_SALE_AMOUNT, SALE_CURRENCIES, SALES_DEPARTMENTS, type SaleCurrency } from "@/core/sales/tracking";
import { AppError, type ActionResult } from "@/server/errors";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const amount = (label: string, required = false) => {
  const n = z.coerce.number({ error: `${label} must be a number.` }).min(0, `${label} cannot be negative.`).max(MAX_SALE_AMOUNT, `${label} is too large.`);
  return required ? z.preprocess(blank, n.gt(0, `${label} must be more than 0.`)) : z.preprocess((v) => blank(v) ?? 0, n);
};

const saleSchema = z.object({
  saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the sale date."),
  department: z.enum(SALES_DEPARTMENTS, { error: "Choose the department." }),
  client: z.string().trim().min(1, "Enter the client or project.").max(200),
  platform: z.preprocess(blank, z.string().trim().max(80).optional()),
  currency: z.enum(SALE_CURRENCIES, { error: "Choose the currency." }),
  grossAmount: amount("Gross amount", true),
  taxAmount: amount("Tax"),
  vatAmount: amount("VAT"),
  feeAmount: amount("Fees"),
  manualRate: z.preprocess(blank, z.coerce.number({ error: "Rate must be a number." }).gt(0, "Rate must be more than 0.").lt(1000).optional()),
  notes: z.preprocess(blank, z.string().trim().max(500).optional()),
  refreshRate: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
});

function parse(fd: FormData) {
  const v = saleSchema.parse({ ...formObject(fd), refreshRate: fd.get("refreshRate") });
  // A manual rate only counts when the override box is ticked.
  return { ...v, manualRate: fd.get("overrideRate") === "on" ? (v.manualRate ?? null) : null };
}

export async function saveSaleAction(id: string | null, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requireActor();
    const input = parse(fd);
    if (input.manualRate === null && fd.get("overrideRate") === "on") throw new AppError("Enter the exchange rate, or untick the manual rate.");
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

/** Live rate preview for the entry form (the saved rate is fetched again at the moment of saving). */
export async function liveRateAction(currency: string): Promise<ActionResult<{ rate: number; fetchedAt: string; provider: string }>> {
  return runAction(async () => {
    const actor = await requireActor();
    if (!can(actor, "sales.manage", "all")) return { ok: false, error: "Not allowed." };
    const c = z.enum(SALE_CURRENCIES).parse(currency) as SaleCurrency;
    const r = await usdRate(c);
    return { ok: true, data: { rate: r.rate, fetchedAt: r.fetchedAt.toISOString(), provider: r.provider } };
  });
}
