import "server-only";
import { AppError } from "@/server/errors";
import type { SaleCurrency } from "@/core/sales/tracking";

// Live exchange rates to USD. Primary: ExchangeRate-API's open endpoint (no key); fallback: Frankfurter (ECB).
// Rates are cached in memory for a short time so a busy day of entries does not call the provider every save.

export type UsdRate = { currency: SaleCurrency; rate: number; source: "LIVE" | "BASE"; fetchedAt: Date; provider: string };

const CACHE_MS = 15 * 60 * 1000;
let cache: { at: number; perUsd: Record<string, number>; provider: string; fetchedAt: Date } | null = null;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Units of each currency per 1 USD. */
async function loadPerUsd(): Promise<{ perUsd: Record<string, number>; provider: string }> {
  try {
    const j = (await getJson("https://open.er-api.com/v6/latest/USD")) as { result?: string; rates?: Record<string, number> };
    if (j.result === "success" && j.rates?.GBP && j.rates.EUR) return { perUsd: j.rates, provider: "ExchangeRate-API" };
  } catch {
    /* try the fallback */
  }
  const j = (await getJson("https://api.frankfurter.dev/v1/latest?base=USD&symbols=GBP,EUR")) as { rates?: Record<string, number> };
  if (j.rates?.GBP && j.rates.EUR) return { perUsd: j.rates, provider: "Frankfurter (ECB)" };
  throw new Error("No rates in response");
}

/** Rate that converts 1 unit of `currency` into USD, fetched live (USD is always 1). */
export async function usdRate(currency: SaleCurrency, opts: { fresh?: boolean } = {}): Promise<UsdRate> {
  if (currency === "USD") return { currency, rate: 1, source: "BASE", fetchedAt: new Date(), provider: "USD" };
  if (!cache || opts.fresh || Date.now() - cache.at > CACHE_MS) {
    try {
      const { perUsd, provider } = await loadPerUsd();
      cache = { at: Date.now(), perUsd, provider, fetchedAt: new Date() };
    } catch {
      throw new AppError("The live exchange rate could not be fetched right now. Try again, or enter the rate manually.");
    }
  }
  const perUsd = cache.perUsd[currency];
  if (!perUsd || perUsd <= 0) throw new AppError(`No live rate for ${currency}. Enter the rate manually.`);
  return { currency, rate: Math.round((1 / perUsd) * 1e8) / 1e8, source: "LIVE", fetchedAt: cache.fetchedAt, provider: cache.provider };
}
