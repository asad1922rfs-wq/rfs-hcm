import "server-only";
import { db } from "@/server/db";
import { recordAudit } from "@/server/audit";
import { AppError } from "@/server/errors";
import { assertPermission, type Actor } from "@/server/auth/session";
import { usdRate } from "@/server/services/fx";
import type { SaleCurrency } from "@/core/sales/tracking";

// The rate board on the Sales page: every sale and total there is valued at these rates (LIVE or MANUAL).
// Each sale still keeps the rate it was saved with; the board only decides how the page and its export value them.

export type RateMode = "LIVE" | "MANUAL";
export type RateBoard = {
  mode: RateMode;
  manual: { GBP: number | null; EUR: number | null };
  live: { GBP: number; EUR: number; provider: string; fetchedAt: Date } | null;
  /** Rates in use: 1 unit of the currency in USD. */
  effective: Record<SaleCurrency, number>;
  updatedAt: Date | null;
};

export async function rateBoard(): Promise<RateBoard> {
  const row = await db.salesRateSetting.findUnique({ where: { id: "default" } });
  const mode: RateMode = row?.mode === "MANUAL" ? "MANUAL" : "LIVE";
  const manual = { GBP: row?.gbpRate == null ? null : Number(row.gbpRate), EUR: row?.eurRate == null ? null : Number(row.eurRate) };
  let live: RateBoard["live"] = null;
  try {
    const [g, e] = await Promise.all([usdRate("GBP"), usdRate("EUR")]);
    live = { GBP: g.rate, EUR: e.rate, provider: g.provider, fetchedAt: g.fetchedAt };
  } catch {
    live = null;
  }
  const pick = (c: "GBP" | "EUR") => (mode === "MANUAL" ? manual[c] ?? live?.[c] : live?.[c] ?? manual[c]) ?? 0;
  return { mode, manual, live, effective: { USD: 1, GBP: pick("GBP"), EUR: pick("EUR") }, updatedAt: row?.updatedAt ?? null };
}

export async function saveRateBoard(actor: Actor, input: { mode: RateMode; gbp: number | null; eur: number | null }) {
  assertPermission(actor, "sales.manage", "all");
  for (const v of [input.gbp, input.eur]) if (v != null && !(v > 0 && v < 1000)) throw new AppError("Rates must be more than 0.");
  if (input.mode === "MANUAL" && (input.gbp == null || input.eur == null)) throw new AppError("Enter both the GBP and EUR rates to use manual rates.");
  const data = { mode: input.mode, gbpRate: input.gbp, eurRate: input.eur, updatedById: actor.userId };
  await db.salesRateSetting.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
  await recordAudit({ actor, action: "sales.rates", entityType: "SalesRateSetting", entityId: "default", after: data });
}
