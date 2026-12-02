/** Dashboard / report periods → [from, to] dates (YYYY-MM-DD, inclusive). */
export const PERIODS = [
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "last-month", label: "Last month" },
  { key: "quarter", label: "This quarter" },
  { key: "year", label: "This year" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"] | "custom";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function periodRange(key: string | undefined, today: string, from?: string, to?: string): { key: PeriodKey; from: string; to: string } {
  if (from && to && ISO.test(from) && ISO.test(to) && from <= to) return { key: "custom", from, to };
  const t = new Date(`${today}T00:00:00Z`);
  const y = t.getUTCFullYear(), m = t.getUTCMonth();
  switch (key) {
    case "today": return { key, from: today, to: today };
    case "week": {
      const monday = new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 86_400_000);
      return { key, from: iso(monday), to: today };
    }
    case "last-month": return { key, from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
    case "quarter": return { key, from: iso(new Date(Date.UTC(y, Math.floor(m / 3) * 3, 1))), to: today };
    case "year": return { key, from: `${y}-01-01`, to: today };
    default: return { key: "month", from: iso(new Date(Date.UTC(y, m, 1))), to: today };
  }
}
