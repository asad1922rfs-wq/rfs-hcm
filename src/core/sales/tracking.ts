// Multi-currency sales tracking (Front Sales and Freelance): departments, currencies, statuses and the USD net calculation.
// Tax, VAT and fees are entered in the sale's own currency and converted with the same snapshot rate as the gross.

export const SALES_DEPARTMENTS = ["FRONT", "FREELANCE"] as const;
export type SalesDepartment = (typeof SALES_DEPARTMENTS)[number];
export const SALES_DEPARTMENT_LABEL: Record<SalesDepartment, string> = { FRONT: "Front Sales", FREELANCE: "Freelance (Platform)" };

export const SALE_CURRENCIES = ["USD", "GBP", "EUR"] as const;
export type SaleCurrency = (typeof SALE_CURRENCIES)[number];
export const CURRENCY_SYMBOL: Record<SaleCurrency, string> = { USD: "$", GBP: "£", EUR: "€" };

/** Received counts as revenue; Pending (to be confirmed) and Ongoing (work in progress) are the pipeline. */
export const SALE_STATUSES = ["RECEIVED", "PENDING", "ONGOING"] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];
export const SALE_STATUS_LABEL: Record<SaleStatus, string> = { RECEIVED: "Received / Paid", PENDING: "To be confirmed", ONGOING: "Ongoing" };

/** Suggestions for the dropdowns; values already used in saved sales are added to these. */
export const SALE_OPTION_PRESETS = {
  platform: ["Freelancer", "Upwork", "Fiverr", "PeoplePerHour", "Direct"],
  paymentMode: ["New sale", "Upsell", "Renewal", "Milestone"],
  account: ["Lloyds", "Freelancer", "BOA", "Payoneer", "Wise", "PayPal", "Stripe"],
} as const;

/** Salesperson to show for a sale: its employee, or a former one named in the notes ("Account manager: Name"). */
export function salespersonLabel(ownerName: string | null, notes: string | null): string | null {
  return ownerName ?? notes?.match(/^Account manager:\s*(.+)$/m)?.[1]?.trim() ?? null;
}

/** Largest single amount accepted (in the sale's currency). */
export const MAX_SALE_AMOUNT = 100_000_000;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type SaleAmounts = { gross: number; tax: number; vat: number; fee: number; bankFee?: number; rate: number };

/** USD figures for one sale: each part converted with the sale's rate; net = gross − tax − VAT − fees − bank fee. */
export function saleUsd({ gross, tax, vat, fee, bankFee = 0, rate }: SaleAmounts) {
  const grossUsd = round2(gross * rate);
  const taxUsd = round2(tax * rate);
  const vatUsd = round2(vat * rate);
  const feeUsd = round2(fee * rate);
  const bankFeeUsd = round2(bankFee * rate);
  return { grossUsd, taxUsd, vatUsd, feeUsd, bankFeeUsd, netUsd: round2(grossUsd - taxUsd - vatUsd - feeUsd - bankFeeUsd) };
}

/** Problems with the entered amounts, or null when they are fine. */
export function saleAmountError({ gross, tax, vat, fee, bankFee = 0 }: Omit<SaleAmounts, "rate">): string | null {
  if (!(gross > 0)) return "Gross amount must be more than 0.";
  if ([tax, vat, fee, bankFee].some((v) => v < 0)) return "Tax, VAT and fees cannot be negative.";
  if (round2(tax + vat + fee + bankFee) > gross) return "Tax + VAT + fees cannot be more than the gross amount.";
  return null;
}

/** "£1,250.50" in the sale's own currency. */
export function formatMoney(amount: number, currency: SaleCurrency): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

/** Merge presets with values already in use, unique and sorted (presets first). */
export function optionList(presets: readonly string[], used: readonly (string | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of [...presets, ...used.filter((u): u is string => !!u).sort((a, b) => a.localeCompare(b))]) {
    const k = v.trim().toLowerCase();
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(v.trim());
    }
  }
  return out;
}
