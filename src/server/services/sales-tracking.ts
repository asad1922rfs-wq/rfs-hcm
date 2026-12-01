import "server-only";
import type ExcelJS from "exceljs";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { recordAudit } from "@/server/audit";
import { AppError, NotFoundError } from "@/server/errors";
import { assertPermission, type Actor } from "@/server/auth/session";
import { usdRate } from "@/server/services/fx";
import { addSheet, companyName, HEADER_ROW, newWorkbook, toFile, type Column, type ReportFile } from "@/server/services/reports";
import {
  CURRENCY_SYMBOL, MAX_SALE_AMOUNT, round2, SALES_DEPARTMENT_LABEL, SALES_DEPARTMENTS, saleAmountError, saleUsd,
  type SaleCurrency, type SalesDepartment,
} from "@/core/sales/tracking";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";

// Daily multi-currency sales for the Suheb and Freelance (Platform) departments, standardised to USD.

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const num = (v: Prisma.Decimal | number | null | undefined) => (v == null ? 0 : Number(v));

export type SaleInput = {
  saleDate: string;
  department: SalesDepartment;
  client: string;
  platform?: string | null;
  currency: SaleCurrency;
  grossAmount: number;
  taxAmount: number;
  vatAmount: number;
  feeAmount: number;
  /** Set only when the user overrides the live rate. */
  manualRate?: number | null;
  notes?: string | null;
};

export type SaleRow = {
  id: string;
  saleDate: string;
  department: SalesDepartment;
  client: string;
  platform: string | null;
  currency: SaleCurrency;
  gross: number;
  tax: number;
  vat: number;
  fee: number;
  rate: number;
  fxSource: string;
  fxFetchedAt: Date | null;
  grossUsd: number;
  taxUsd: number;
  vatUsd: number;
  feeUsd: number;
  netUsd: number;
  notes: string | null;
  createdBy: string | null;
  createdAt: Date;
};

type Range = { from: string; to: string; department?: SalesDepartment };

function validate(input: SaleInput) {
  const date = input.saleDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new AppError("Choose the sale date.");
  if (date > toDateOnlyString(todayInPKT())) throw new AppError("The sale date cannot be in the future.");
  if (!SALES_DEPARTMENTS.includes(input.department)) throw new AppError("Choose the department.");
  if (!input.client.trim()) throw new AppError("Enter the client or project.");
  const amounts = { gross: input.grossAmount, tax: input.taxAmount, vat: input.vatAmount, fee: input.feeAmount };
  if (Object.values(amounts).some((v) => !Number.isFinite(v) || v > MAX_SALE_AMOUNT)) throw new AppError("Check the amounts.");
  const err = saleAmountError(amounts);
  if (err) throw new AppError(err);
  if (input.manualRate != null && !(input.manualRate > 0 && input.manualRate < 1000)) throw new AppError("The exchange rate must be more than 0.");
}

/** Rate snapshot for a save: manual override, else a fresh live rate (USD is always 1). */
async function rateFor(input: SaleInput) {
  if (input.currency === "USD") return { fxRate: 1, fxSource: "BASE", fxFetchedAt: null as Date | null };
  if (input.manualRate != null) return { fxRate: input.manualRate, fxSource: "MANUAL", fxFetchedAt: null as Date | null };
  const live = await usdRate(input.currency, { fresh: true });
  return { fxRate: live.rate, fxSource: "LIVE", fxFetchedAt: live.fetchedAt };
}

function dataFor(input: SaleInput, fx: { fxRate: number; fxSource: string; fxFetchedAt: Date | null }) {
  const { netUsd } = saleUsd({ gross: input.grossAmount, tax: input.taxAmount, vat: input.vatAmount, fee: input.feeAmount, rate: fx.fxRate });
  return {
    saleDate: d0(input.saleDate),
    department: input.department,
    client: input.client.trim(),
    platform: input.platform?.trim() || null,
    currency: input.currency,
    grossAmount: round2(input.grossAmount),
    taxAmount: round2(input.taxAmount),
    vatAmount: round2(input.vatAmount),
    feeAmount: round2(input.feeAmount),
    ...fx,
    netUsd,
    notes: input.notes?.trim() || null,
  };
}

export async function createSale(actor: Actor, input: SaleInput) {
  assertPermission(actor, "sales.manage", "all");
  validate(input);
  const after = await db.saleEntry.create({ data: { ...dataFor(input, await rateFor(input)), createdById: actor.userId } });
  await recordAudit({ actor, action: "sale.create", entityType: "SaleEntry", entityId: after.id, after });
  return after;
}

/**
 * Edit a sale. The saved rate is kept unless the currency changes, a manual rate is given, or `refreshRate`
 * asks for today's live rate — so editing a typo never silently changes the USD value of an old sale.
 */
export async function updateSale(actor: Actor, id: string, input: SaleInput & { refreshRate?: boolean }) {
  assertPermission(actor, "sales.manage", "all");
  const before = await db.saleEntry.findUnique({ where: { id } });
  if (!before) throw new NotFoundError("Sale not found.");
  validate(input);
  const keep = before.currency === input.currency && input.manualRate == null && !input.refreshRate;
  const fx = keep ? { fxRate: num(before.fxRate), fxSource: before.fxSource, fxFetchedAt: before.fxFetchedAt } : await rateFor(input);
  const after = await db.saleEntry.update({ where: { id }, data: { ...dataFor(input, fx), updatedById: actor.userId } });
  await recordAudit({ actor, action: "sale.update", entityType: "SaleEntry", entityId: id, before, after });
  return after;
}

export async function deleteSale(actor: Actor, id: string) {
  assertPermission(actor, "sales.manage", "all");
  const before = await db.saleEntry.findUnique({ where: { id } });
  if (!before) throw new NotFoundError("Sale not found.");
  await db.saleEntry.delete({ where: { id } });
  await recordAudit({ actor, action: "sale.delete", entityType: "SaleEntry", entityId: id, before });
}

export async function listSales(actor: Actor, range: Range): Promise<SaleRow[]> {
  assertPermission(actor, "sales.read", "all");
  const rows = await db.saleEntry.findMany({
    where: { saleDate: { gte: d0(range.from), lte: d0(range.to) }, ...(range.department ? { department: range.department } : {}) },
    orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
  });
  const userIds = [...new Set(rows.map((r) => r.createdById))];
  const users = userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.displayName]));
  return rows.map((r) => {
    const amounts = { gross: num(r.grossAmount), tax: num(r.taxAmount), vat: num(r.vatAmount), fee: num(r.feeAmount), rate: num(r.fxRate) };
    const usd = saleUsd(amounts);
    return {
      id: r.id, saleDate: toDateOnlyString(r.saleDate), department: r.department, client: r.client, platform: r.platform, currency: r.currency,
      ...amounts, fxSource: r.fxSource, fxFetchedAt: r.fxFetchedAt, ...usd, netUsd: num(r.netUsd), notes: r.notes,
      createdBy: name.get(r.createdById) ?? null, createdAt: r.createdAt,
    };
  });
}

export type SalesTotals = { count: number; grossUsd: number; taxUsd: number; vatUsd: number; feeUsd: number; netUsd: number };
const emptyTotals = (): SalesTotals => ({ count: 0, grossUsd: 0, taxUsd: 0, vatUsd: 0, feeUsd: 0, netUsd: 0 });

export function totalsOf(rows: SaleRow[]): SalesTotals {
  const t = emptyTotals();
  for (const r of rows) {
    t.count++;
    t.grossUsd += r.grossUsd;
    t.taxUsd += r.taxUsd;
    t.vatUsd += r.vatUsd;
    t.feeUsd += r.feeUsd;
    t.netUsd += r.netUsd;
  }
  for (const k of ["grossUsd", "taxUsd", "vatUsd", "feeUsd", "netUsd"] as const) t[k] = round2(t[k]);
  return t;
}

/** Per department and combined totals, plus original-currency gross per currency. */
export function summarise(rows: SaleRow[]) {
  const byDept = Object.fromEntries(SALES_DEPARTMENTS.map((d) => [d, totalsOf(rows.filter((r) => r.department === d))])) as Record<SalesDepartment, SalesTotals>;
  const byCurrency = (["USD", "GBP", "EUR"] as const).map((c) => {
    const list = rows.filter((r) => r.currency === c);
    return { currency: c, count: list.length, gross: round2(list.reduce((s, r) => s + r.gross, 0)), netUsd: round2(list.reduce((s, r) => s + r.netUsd, 0)) };
  });
  return { byDept, combined: totalsOf(rows), byCurrency };
}

// ───────────── Excel ─────────────

const USD_FMT = '"$"#,##0.00';
const moneyFmt = (c: SaleCurrency) => `"${CURRENCY_SYMBOL[c]}"#,##0.00`;

const SALE_COLUMNS: Column[] = [
  { header: "Date", key: "date", width: 13 },
  { header: "Client / Project", key: "client", width: 30 },
  { header: "Platform / Source", key: "platform", width: 16 },
  { header: "Currency", key: "currency", width: 9 },
  { header: "Gross (Original)", key: "gross", width: 15 },
  { header: "Tax (Original)", key: "tax", width: 13 },
  { header: "VAT (Original)", key: "vat", width: 13 },
  { header: "Fees (Original)", key: "fee", width: 13 },
  { header: "Rate to USD", key: "rate", width: 12 },
  { header: "Rate Source", key: "source", width: 11 },
  { header: "Gross (USD)", key: "grossUsd", width: 14, numFmt: USD_FMT },
  { header: "Tax (USD)", key: "taxUsd", width: 12, numFmt: USD_FMT },
  { header: "VAT (USD)", key: "vatUsd", width: 12, numFmt: USD_FMT },
  { header: "Fees (USD)", key: "feeUsd", width: 12, numFmt: USD_FMT },
  { header: "Net (USD)", key: "netUsd", width: 14, numFmt: USD_FMT },
  { header: "Notes", key: "notes", width: 30 },
  { header: "Entered By", key: "by", width: 18 },
];
const USD_KEYS = ["grossUsd", "taxUsd", "vatUsd", "feeUsd", "netUsd"] as const;

function departmentSheet(wb: ExcelJS.Workbook, name: string, title: string, period: string, company: string, rows: SaleRow[]) {
  const ws = addSheet(wb, name, { company, title, period }, SALE_COLUMNS);
  const ordered = [...rows].sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.createdAt.getTime() - b.createdAt.getTime());
  for (const r of ordered) {
    const row = ws.addRow({
      date: formatDate(d0(r.saleDate)), client: r.client, platform: r.platform ?? "", currency: r.currency,
      gross: r.gross, tax: r.tax, vat: r.vat, fee: r.fee, rate: r.rate,
      source: r.fxSource === "MANUAL" ? "Manual" : r.fxSource === "BASE" ? "USD" : "Live",
      grossUsd: r.grossUsd, taxUsd: r.taxUsd, vatUsd: r.vatUsd, feeUsd: r.feeUsd, netUsd: r.netUsd, notes: r.notes ?? "", by: r.createdBy ?? "",
    });
    for (const k of ["gross", "tax", "vat", "fee"]) row.getCell(k).numFmt = moneyFmt(r.currency);
    row.getCell("rate").numFmt = "0.0000";
    for (const k of USD_KEYS) row.getCell(k).numFmt = USD_FMT;
  }
  // Subtotal in USD only (original amounts mix currencies and cannot be added up).
  const first = HEADER_ROW + 1;
  const last = HEADER_ROW + ordered.length;
  const t = totalsOf(ordered);
  const values: Record<string, unknown> = { client: `${title.replace(" Sales", "")} USD Subtotal (${ordered.length} ${ordered.length === 1 ? "entry" : "entries"})` };
  for (const k of USD_KEYS) {
    const letter = ws.getColumn(k).letter;
    values[k] = ordered.length ? { formula: `SUM(${letter}${first}:${letter}${last})`, result: t[k] } : 0;
  }
  const row = ws.addRow(values);
  row.font = { bold: true };
  row.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E7FF" } }));
  for (const k of USD_KEYS) row.getCell(k).numFmt = USD_FMT;
}

/** Month-end (or any range) workbook: Suheb Sales, Freelance (Platform), Grand Summary. */
export async function salesWorkbook(actor: Actor, from: string, to: string): Promise<ReportFile> {
  assertPermission(actor, "sales.read", "all");
  if (from > to) throw new AppError("The start date is after the end date.");
  const [rows, company] = await Promise.all([listSales(actor, { from, to }), companyName()]);
  const period = `${formatDate(d0(from))} – ${formatDate(d0(to))} · all totals in USD`;
  const wb = newWorkbook();
  departmentSheet(wb, "Suheb Sales", "Suheb Sales", period, company, rows.filter((r) => r.department === "SUHEB"));
  departmentSheet(wb, "Freelance (Platform)", "Freelance (Platform) Sales", period, company, rows.filter((r) => r.department === "FREELANCE"));

  const s = summarise(rows);
  const cols: Column[] = [
    { header: "Department", key: "dept", width: 28 },
    { header: "Entries", key: "count", width: 9 },
    { header: "Gross (USD)", key: "grossUsd", width: 15, numFmt: USD_FMT },
    { header: "Tax (USD)", key: "taxUsd", width: 13, numFmt: USD_FMT },
    { header: "VAT (USD)", key: "vatUsd", width: 13, numFmt: USD_FMT },
    { header: "Tax + VAT (USD)", key: "taxVat", width: 15, numFmt: USD_FMT },
    { header: "Fees (USD)", key: "feeUsd", width: 13, numFmt: USD_FMT },
    { header: "Net Revenue (USD)", key: "netUsd", width: 17, numFmt: USD_FMT },
    { header: "Share of Net", key: "share", width: 12, numFmt: "0.0%" },
  ];
  const ws = addSheet(wb, "Grand Summary", { company, title: "Sales Grand Summary", period }, cols);
  const line = (dept: string, t: SalesTotals) => {
    const row = ws.addRow({ dept, ...t, taxVat: round2(t.taxUsd + t.vatUsd), share: s.combined.netUsd ? t.netUsd / s.combined.netUsd : 0 });
    for (const c of cols) if (c.numFmt) row.getCell(c.key).numFmt = c.numFmt;
    return row;
  };
  line("Suheb", s.byDept.SUHEB);
  line("Freelance (Platform)", s.byDept.FREELANCE);
  const total = line("COMBINED NET REVENUE", s.combined);
  total.font = { bold: true };
  total.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD1FAE5" } }));

  ws.addRow([]);
  const head = ws.addRow(["By billing currency", "Entries", "Gross (Original)", "Net (USD)"]);
  head.font = { bold: true };
  for (const c of s.byCurrency) {
    const row = ws.addRow([`${c.currency} (${CURRENCY_SYMBOL[c.currency]})`, c.count, c.gross, c.netUsd]);
    row.getCell(3).numFmt = moneyFmt(c.currency);
    row.getCell(4).numFmt = USD_FMT;
  }
  ws.addRow([]);
  ws.addRow(["Net (USD) = (Gross − Tax − VAT − Fees) × rate to USD. Tax, VAT and fees are entered in the sale's currency; each sale keeps the rate saved with it."]).font = { italic: true, color: { argb: "FF6B7280" } };

  const label = from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01") ? from.slice(0, 7) : `${from}_to_${to}`;
  return toFile(wb, `rfs-sales-${label}.xlsx`);
}

export { SALES_DEPARTMENT_LABEL };
