import { describe, expect, it } from "vitest";
import { ageBucket, conversion, parseCsv, phoneKey, projectProgress, weighted } from "@/core/crm/crm";

describe("crm calculations", () => {
  it("weights deal value by probability", () => {
    expect(weighted(2500, 50)).toBe(1250);
    expect(weighted(1000, 150)).toBe(1000);
  });
  it("measures conversion and win rate", () => {
    expect(conversion({ leads: 10, convertedLeads: 3, won: 2, lost: 2 })).toEqual({ leadToDeal: 30, winRate: 50 });
    expect(conversion({ leads: 0, convertedLeads: 0, won: 0, lost: 0 })).toEqual({ leadToDeal: null, winRate: null });
  });
  it("computes project progress from tasks, else milestones", () => {
    expect(projectProgress([{ status: "DONE" }, { status: "TODO" }, { status: "DONE" }, { status: "IN_PROGRESS" }], [])).toBe(50);
    expect(projectProgress([], [{ doneAt: new Date() }, { doneAt: null }])).toBe(50);
  });
  it("buckets receivables by days overdue", () => {
    expect(ageBucket("2026-12-10", "2026-12-03")).toBe("Not due");
    expect(ageBucket("2026-11-20", "2026-12-03")).toBe("1–30 days");
    expect(ageBucket("2026-08-01", "2026-12-03")).toBe("90+ days");
  });
  it("reads CSV with quotes and semicolons", () => {
    expect(parseCsv('Name,Email\n"Smith, John",j@x.com\r\n')).toEqual([["Name", "Email"], ["Smith, John", "j@x.com"]]);
    expect(parseCsv("a;b\n1;\"2\"\"x\"")).toEqual([["a", "b"], ["1", '2"x']]);
  });
  it("normalises phone numbers for duplicate checks", () => {
    expect(phoneKey("+44 7380 550894")).toBe(phoneKey("07380550894"));
  });
});
