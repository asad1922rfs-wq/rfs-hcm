"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { formObject, runAction } from "@/server/action";
import { deleteBank, removeCompanyLogo, saveBank, saveCompany, saveCompanyLogo } from "@/server/services/invoice-companies";
import { saveRateBoard } from "@/server/services/sales-rates";
import { SALE_CURRENCIES } from "@/core/sales/tracking";
import { AppError, type ActionResult } from "@/server/errors";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const text = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const check = (v: unknown) => v === "on" || v === "true";

function refresh() {
  revalidatePath("/settings/invoicing");
  revalidatePath("/invoices");
}

const companySchema = z.object({
  name: z.string().trim().min(1, "Enter the company name.").max(200), address: text(500), vatNumber: text(60), companyNumber: text(60),
  email: z.preprocess(blank, z.email("Enter a valid email.").optional()), phone: text(40), website: text(200),
  numberPrefix: z.string().trim().min(1, "Enter a prefix.").max(20), nextNumber: z.coerce.number().int().min(1),
  defaultTermsDays: z.coerce.number().int().min(0).max(365), defaultTaxRate: z.coerce.number().min(0).max(100), footerNote: text(500),
});

export async function saveCompanyAction(id: string | null, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requireActor();
    const v = companySchema.parse(formObject(fd));
    const c = await saveCompany(actor, id, { ...v, isDefault: check(fd.get("isDefault")), active: check(fd.get("active")) });
    const logo = fd.get("logo");
    if (logo instanceof File && logo.size > 0) await saveCompanyLogo(actor, c.id, logo);
    refresh();
    return { ok: true, message: id ? "Company saved." : "Company added." };
  });
}

export async function removeCompanyLogoAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await removeCompanyLogo(await requireActor(), id);
    refresh();
    return { ok: true, message: "Logo removed." };
  });
}

const bankSchema = z.object({ label: z.string().trim().min(1, "Name the account.").max(80), currency: z.enum(SALE_CURRENCIES), details: z.string().trim().min(5, "Enter the bank details.").max(1000) });

export async function saveBankAction(companyId: string, id: string | null, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const v = bankSchema.parse(formObject(fd));
    await saveBank(await requireActor(), companyId, id, { ...v, isDefault: check(fd.get("isDefault")), active: id ? check(fd.get("active")) : true });
    refresh();
    return { ok: true, message: "Bank account saved." };
  });
}

export async function deleteBankAction(companyId: string, id: string): Promise<ActionResult> {
  return runAction(async () => {
    const r = await deleteBank(await requireActor(), companyId, id);
    refresh();
    return { ok: true, message: r === "deleted" ? "Bank account deleted." : "Used on invoices, so it was switched off instead of deleted." };
  });
}

export async function saveRateBoardAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const mode = fd.get("mode") === "MANUAL" ? "MANUAL" : "LIVE";
    const rate = (k: string) => {
      const v = fd.get(k);
      if (typeof v !== "string" || !v.trim()) return null;
      const n = Number(v);
      if (!Number.isFinite(n)) throw new AppError("Rates must be numbers.");
      return n;
    };
    await saveRateBoard(await requireActor(), { mode, gbp: rate("gbp"), eur: rate("eur") });
    revalidatePath("/sales");
    return { ok: true, message: mode === "LIVE" ? "Using live rates." : "Using your manual rates." };
  });
}
