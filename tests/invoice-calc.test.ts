import { describe, expect, it } from "vitest";
import { balanceOf, displayStatus, invoiceTotals, lineTotals, paymentStatus, taxByRate } from "@/core/invoices/calc";

describe("invoice arithmetic", () => {
  it("matches INV-1058: £120 + £99 at 20% VAT = £262.80", () => {
    const lines = [{ quantity: 1, unitPrice: 120, taxRate: 20 }, { quantity: 1, unitPrice: 99, taxRate: 20 }];
    expect(invoiceTotals(lines)).toEqual({ subtotal: 219, taxTotal: 43.8, total: 262.8 });
  });
  it("rounds tax per line in pence", () => {
    expect(lineTotals({ quantity: 3, unitPrice: 0.1, taxRate: 20 })).toEqual({ amount: 0.3, taxAmount: 0.06 });
    expect(lineTotals({ quantity: 1.5, unitPrice: 33.33, taxRate: 20 })).toEqual({ amount: 50, taxAmount: 10 });
  });
  it("groups tax by rate and ignores zero-rated lines", () => {
    expect(taxByRate([{ quantity: 1, unitPrice: 100, taxRate: 20 }, { quantity: 1, unitPrice: 50, taxRate: 0 }])).toEqual([{ rate: 20, tax: 20 }]);
  });
  it("derives status from payments and due date", () => {
    expect(paymentStatus("ISSUED", 2500, 1000)).toBe("PARTIALLY_PAID");
    expect(paymentStatus("PARTIALLY_PAID", 2500, 2500)).toBe("PAID");
    expect(paymentStatus("PAID", 2500, 0)).toBe("ISSUED");
    expect(paymentStatus("DRAFT", 2500, 0)).toBe("DRAFT");
    expect(displayStatus("ISSUED", "2026-11-01", "2026-12-02", 100, 0)).toBe("OVERDUE");
    expect(displayStatus("PAID", "2026-11-01", "2026-12-02", 100, 100)).toBe("PAID");
    expect(balanceOf(2500, 1000)).toBe(1500);
  });
});
