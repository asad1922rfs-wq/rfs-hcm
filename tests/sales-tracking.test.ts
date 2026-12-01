import { describe, expect, it } from "vitest";
import { formatMoney, saleAmountError, saleUsd } from "@/core/sales/tracking";

describe("sales tracking USD net", () => {
  it("converts gross, tax, VAT and fees with the same rate", () => {
    const r = saleUsd({ gross: 500, tax: 20, vat: 100, fee: 10, rate: 1.27 });
    expect(r).toEqual({ grossUsd: 635, taxUsd: 25.4, vatUsd: 127, feeUsd: 12.7, bankFeeUsd: 0, netUsd: 469.9 });
    expect(saleUsd({ gross: 500, tax: 0, vat: 0, fee: 0, bankFee: 13.7, rate: 1.097165 }).netUsd).toBe(533.55);
  });
  it("USD sales use rate 1", () => {
    expect(saleUsd({ gross: 1000, tax: 0, vat: 0, fee: 25.5, rate: 1 }).netUsd).toBe(974.5);
  });
  it("rejects deductions above the gross", () => {
    expect(saleAmountError({ gross: 100, tax: 50, vat: 40, fee: 20 })).toMatch(/cannot be more/);
    expect(saleAmountError({ gross: 0, tax: 0, vat: 0, fee: 0 })).toMatch(/more than 0/);
    expect(saleAmountError({ gross: 100, tax: 10, vat: 0, fee: 0 })).toBeNull();
  });
  it("formats in the original currency", () => {
    expect(formatMoney(500, "GBP")).toBe("£500.00");
    expect(formatMoney(450, "EUR")).toBe("€450.00");
  });
});
