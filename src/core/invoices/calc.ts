// Invoice arithmetic in whole cents (pence), so totals never drift by floating-point error.
// Each line: amount = qty × unit price; tax = amount × rate %, rounded per line. Totals are sums of the lines.

export const toCents = (n: number) => Math.round((n + Number.EPSILON) * 100);
export const fromCents = (c: number) => c / 100;

export type LineInput = { quantity: number; unitPrice: number; taxRate: number };
export type LineCalc = { amount: number; taxAmount: number };

export function lineTotals(l: LineInput): LineCalc {
  const amountC = Math.round(l.quantity * toCents(l.unitPrice));
  const taxC = Math.round((amountC * l.taxRate) / 100);
  return { amount: fromCents(amountC), taxAmount: fromCents(taxC) };
}

export function invoiceTotals(lines: LineInput[]) {
  let sub = 0;
  let tax = 0;
  for (const l of lines) {
    const t = lineTotals(l);
    sub += toCents(t.amount);
    tax += toCents(t.taxAmount);
  }
  return { subtotal: fromCents(sub), taxTotal: fromCents(tax), total: fromCents(sub + tax) };
}

/** Tax subtotal per rate, for "VAT 20%" style lines when an invoice mixes rates. */
export function taxByRate(lines: LineInput[]): { rate: number; tax: number }[] {
  const m = new Map<number, number>();
  for (const l of lines) if (l.taxRate > 0) m.set(l.taxRate, (m.get(l.taxRate) ?? 0) + toCents(lineTotals(l).taxAmount));
  return [...m.entries()].sort((a, b) => b[0] - a[0]).map(([rate, c]) => ({ rate, tax: fromCents(c) }));
}

export type StoredStatus = "DRAFT" | "ISSUED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED";

/** Status after payments change: drafts and cancelled invoices keep theirs. */
export function paymentStatus(current: StoredStatus, total: number, paid: number): StoredStatus {
  if (current === "DRAFT" || current === "CANCELLED") return current;
  const t = toCents(total);
  const p = toCents(paid);
  if (p <= 0) return "ISSUED";
  return p >= t ? "PAID" : "PARTIALLY_PAID";
}

export type DisplayStatus = StoredStatus | "OVERDUE";

/** What to show: an issued or part-paid invoice past its due date with a balance is Overdue. */
export function displayStatus(status: StoredStatus, dueDate: string, today: string, total: number, paid: number): DisplayStatus {
  if ((status === "ISSUED" || status === "PARTIALLY_PAID") && dueDate < today && toCents(total) > toCents(paid)) return "OVERDUE";
  return status;
}

export const balanceOf = (total: number, paid: number) => fromCents(Math.max(0, toCents(total) - toCents(paid)));

/** "INV-1059" from the prefix and number. */
export const formatInvoiceNumber = (prefix: string, n: number) => `${prefix}${n}`;
