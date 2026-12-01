// Multi-currency sales tracking: departments, currencies and the USD net calculation.
// Tax, VAT and fees are entered in the sale's own currency and converted with the same snapshot rate as the gross.

export const SALES_DEPARTMENTS = ["SUHEB", "FREELANCE"] as const;
export type SalesDepartment = (typeof SALES_DEPARTMENTS)[number];
export const SALES_DEPARTMENT_LABEL: Record<SalesDepartment, string> = { SUHEB: "Suheb", FREELANCE: "Freelance (Platform)" };

export const SALE_CURRENCIES = ["USD", "GBP", "EUR"] as const;
export type SaleCurrency = (typeof SALE_CURRENCIES)[number];
export const CURRENCY_SYMBOL: Record<SaleCurrency, string> = { USD: "$", GBP: "£", EUR: "€" };

/** Largest single amount accepted (in the sale's currency). */
export const MAX_SALE_AMOUNT = 100_000_000;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type SaleAmounts = { gross: number; tax: number; vat: number; fee: number; rate: number };

/** USD figures for one sale: each part converted with the sale's rate; net = gross − tax − VAT − fees. */
export function saleUsd({ gross, tax, vat, fee, rate }: SaleAmounts) {
  const grossUsd = round2(gross * rate);
  const taxUsd = round2(tax * rate);
  const vatUsd = round2(vat * rate);
  const feeUsd = round2(fee * rate);
  return { grossUsd, taxUsd, vatUsd, feeUsd, netUsd: round2(grossUsd - taxUsd - vatUsd - feeUsd) };
}

/** Problems with the entered amounts, or null when they are fine. */
export function saleAmountError({ gross, tax, vat, fee }: Omit<SaleAmounts, "rate">): string | null {
  if (!(gross > 0)) return "Gross amount must be more than 0.";
  if ([tax, vat, fee].some((v) => v < 0)) return "Tax, VAT and fees cannot be negative.";
  if (round2(tax + vat + fee) > gross) return "Tax + VAT + fees cannot be more than the gross amount.";
  return null;
}

/** "£1,250.50" in the sale's own currency. */
export function formatMoney(amount: number, currency: SaleCurrency): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}
