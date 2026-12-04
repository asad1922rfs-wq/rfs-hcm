import "server-only";
import type ExcelJS from "exceljs";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { recordAudit } from "@/server/audit";
import { AppError, ForbiddenError, NotFoundError } from "@/server/errors";
import { assertPermission, can, type Actor } from "@/server/auth/session";
import { rateBoard } from "@/server/services/sales-rates";
import { addSheet, companyName, newWorkbook, toFile, type Column, type ReportFile } from "@/server/services/reports";
import {
  CURRENCY_SYMBOL, MAX_SALE_AMOUNT, optionList, round2, SALE_OPTION_PRESETS, SALE_STATUS_LABEL, SALE_STATUSES, SALES_DEPARTMENT_LABEL,
  SALES_DEPARTMENTS, saleAmountError, salespersonLabel, saleUsd, type SaleCurrency, type SalesDepartment, type SaleStatus,
} from "@/core/sales/tracking";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";

// Daily multi-currency sales for the Front Sales and Freelance (Platform) departments, standardised to USD.
// Access: "all" sees and manages every sale and locks months; "self" (sales staff) sees and manages only the sales
// they own (ownerEmployeeId), and only in months that are not locked.

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const num = (v: Prisma.Decimal | number | null | undefined) => (v == null ? 0 : Number(v));
const iso = (d: Date | null) => (d ? toDateOnlyString(d) : null);
const MAX_DAYS_AHEAD = 366;

export type SaleInput = {
  saleDate: string;
  department: SalesDepartment;
  status: SaleStatus;
  /** Salesperson. Ignored for "self" users (always themselves). */
  ownerEmployeeId?: string | null;
  client: string;
  contactPhone?: string | null;
  contactEmail?: string | null;
  project?: string | null;
  website?: string | null;
  milestoneId?: string | null;
  platform?: string | null;
  paymentMode?: string | null;
  account?: string | null;
  currency: SaleCurrency;
  grossAmount: number;
  /** Currency / amount that actually arrived (defaults to the client's). Deductions are in this currency. */
  receivedCurrency?: SaleCurrency | null;
  receivedAmount?: number | null;
  taxAmount: number;
  vatAmount: number;
  feeAmount: number;
  bankFeeAmount: number;
  /** Set only when the user overrides the live rate. */
  manualRate?: number | null;
  deliveryDate?: string | null;
  paymentDate?: string | null;
  reference?: string | null;
  notes?: string | null;
};

export type SaleRow = {
  id: string;
  saleDate: string;
  department: SalesDepartment;
  status: SaleStatus;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  client: string;
  contactPhone: string | null;
  contactEmail: string | null;
  project: string | null;
  website: string | null;
  milestoneId: string | null;
  platform: string | null;
  paymentMode: string | null;
  account: string | null;
  currency: SaleCurrency;
  gross: number;
  tax: number;
  vat: number;
  fee: number;
  bankFee: number;
  rate: number;
  receivedCurrency: SaleCurrency;
  /** Amount that arrived, in receivedCurrency */
  received: number;
  receivedSet: boolean;
  /** Rate saved with the sale when it was entered */
  savedRate: number;
  fxSource: string;
  fxFetchedAt: Date | null;
  grossUsd: number;
  taxUsd: number;
  vatUsd: number;
  feeUsd: number;
  bankFeeUsd: number;
  netUsd: number;
  deliveryDate: string | null;
  paymentDate: string | null;
  reference: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: Date;
  locked: boolean;
};

type Range = { from: string; to: string; department?: SalesDepartment; status?: SaleStatus; ownerEmployeeId?: string };

/** Does the actor see every sale ("all"), or only their own ("self")? */
export function salesScope(actor: Actor): "all" | "self" {
  return can(actor, "sales.read", "all") ? "all" : "self";
}

function ownWhere(actor: Actor): Prisma.SaleEntryWhereInput {
  if (salesScope(actor) === "all") return {};
  return actor.employeeId ? { ownerEmployeeId: actor.employeeId } : { id: { in: [] } };
}

// ───────────── Month locks ─────────────

const ym = (date: string) => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });
const monthText = (date: string) => new Date(`${date.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export async function isSalesMonthLocked(date: string): Promise<boolean> {
  return !!(await db.salesMonthLock.findUnique({ where: { year_month: ym(date) } }));
}

async function assertUnlocked(date: string) {
  if (await isSalesMonthLocked(date)) throw new AppError(`Sales for ${monthText(date)} are locked. An admin must unlock the month before anything can change.`);
}

export async function lockedMonths(): Promise<Set<string>> {
  const rows = await db.salesMonthLock.findMany({ select: { year: true, month: true } });
  return new Set(rows.map((r) => `${r.year}-${String(r.month).padStart(2, "0")}`));
}

/** Lock or unlock a month (admins only). Locked: no one can add, edit or delete that month's sales. */
export async function setSalesMonthLock(actor: Actor, month: string, locked: boolean) {
  assertPermission(actor, "sales.manage", "all");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError("Choose a month.");
  const key = ym(`${month}-01`);
  if (locked) await db.salesMonthLock.upsert({ where: { year_month: key }, create: { ...key, lockedById: actor.userId }, update: {} });
  else await db.salesMonthLock.deleteMany({ where: key });
  await recordAudit({ actor, action: locked ? "sales.month_lock" : "sales.month_unlock", entityType: "SalesMonthLock", entityId: month, after: { month, locked } });
}

// ───────────── Write ─────────────

function validate(input: SaleInput) {
  const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!isDate(input.saleDate)) throw new AppError("Choose the sale date.");
  const limit = new Date(todayInPKT().getTime() + MAX_DAYS_AHEAD * 86_400_000);
  if (input.saleDate > toDateOnlyString(limit)) throw new AppError("The sale date is too far in the future.");
  for (const d of [input.deliveryDate, input.paymentDate]) if (d && !isDate(d)) throw new AppError("Check the delivery / payment date.");
  if (!SALES_DEPARTMENTS.includes(input.department)) throw new AppError("Choose the department.");
  if (!SALE_STATUSES.includes(input.status)) throw new AppError("Choose the status.");
  if (!input.client.trim()) throw new AppError("Enter the client name.");
  if (!(input.grossAmount > 0)) throw new AppError("Enter the amount the client sent.");
  if (input.receivedCurrency && input.receivedCurrency !== input.currency && !(input.receivedAmount! > 0)) throw new AppError(`Enter the amount received in ${input.receivedCurrency}.`);
  // A separate received amount is already after the cut, so its tax is shown but not deducted again.
  const amounts = { gross: input.receivedAmount ?? input.grossAmount, tax: input.receivedAmount != null ? 0 : input.taxAmount, vat: input.vatAmount, fee: input.feeAmount, bankFee: input.bankFeeAmount };
  if (Object.values(amounts).some((v) => !Number.isFinite(v) || v > MAX_SALE_AMOUNT)) throw new AppError("Check the amounts.");
  const err = saleAmountError(amounts);
  if (err) throw new AppError(err);
  if (input.manualRate != null && !(input.manualRate > 0 && input.manualRate < 1000)) throw new AppError("The exchange rate must be more than 0.");
}

/** Rate snapshot for a save: the rate of the Exchange rates panel (live or manual), USD = 1. */
async function rateFor(input: SaleInput) {
  if (input.currency === "USD") return { fxRate: 1, fxSource: "BASE", fxFetchedAt: null as Date | null };
  const board = await rateBoard();
  const rate = board.effective[input.currency];
  if (!(rate > 0)) throw new AppError(`No ${input.currency} rate is set — set it in the Exchange rates panel first.`);
  return { fxRate: rate, fxSource: board.mode, fxFetchedAt: board.mode === "LIVE" ? (board.live?.fetchedAt ?? null) : null };
}

const clean = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : null);

/** Rate of the received currency, from the Exchange rates panel. */
async function receivedRate(input: SaleInput, fx: { fxRate: number }) {
  const rc = input.receivedCurrency ?? input.currency;
  if (rc === input.currency) return fx.fxRate;
  if (rc === "USD") return 1;
  return (await rateBoard()).effective[rc] || fx.fxRate;
}

function dataFor(input: SaleInput, owner: string | null, fx: { fxRate: number; fxSource: string; fxFetchedAt: Date | null }, recvRate: number) {
  const differs = !!input.receivedCurrency && (input.receivedCurrency !== input.currency || (input.receivedAmount != null && input.receivedAmount !== input.grossAmount));
  const { netUsd } = saleUsd({ gross: input.receivedAmount ?? input.grossAmount, tax: differs ? 0 : input.taxAmount, vat: input.vatAmount, fee: input.feeAmount, bankFee: input.bankFeeAmount, rate: recvRate });
  return {
    saleDate: d0(input.saleDate),
    department: input.department,
    status: input.status,
    ownerEmployeeId: owner,
    client: input.client.trim().slice(0, 200),
    contactPhone: clean(input.contactPhone, 40),
    contactEmail: clean(input.contactEmail, 120),
    project: clean(input.project, 200),
    website: clean(input.website, 200),
    milestoneId: clean(input.milestoneId, 40),
    platform: clean(input.platform, 80),
    paymentMode: clean(input.paymentMode, 40),
    account: clean(input.account, 60),
    currency: input.currency,
    grossAmount: round2(input.grossAmount),
    receivedCurrency: differs ? input.receivedCurrency! : null,
    receivedAmount: differs && input.receivedAmount != null ? round2(input.receivedAmount) : null,
    taxAmount: round2(input.taxAmount),
    vatAmount: round2(input.vatAmount),
    feeAmount: round2(input.feeAmount),
    bankFeeAmount: round2(input.bankFeeAmount),
    ...fx,
    netUsd,
    deliveryDate: input.deliveryDate ? d0(input.deliveryDate) : null,
    paymentDate: input.paymentDate ? d0(input.paymentDate) : null,
    reference: clean(input.reference, 120),
    notes: clean(input.notes, 500),
  };
}

/** Salesperson for a save: "self" users always own their sales; admins may pick anyone (or nobody). */
async function ownerFor(actor: Actor, wanted: string | null | undefined): Promise<string | null> {
  if (!can(actor, "sales.manage", "all")) {
    if (!actor.employeeId) throw new ForbiddenError("Your login is not linked to an employee, so it cannot own sales.");
    return actor.employeeId;
  }
  if (!wanted) return null;
  const e = await db.employee.findUnique({ where: { id: wanted }, select: { id: true, isSales: true } });
  if (!e?.isSales) throw new AppError("Choose a salesperson (an employee ticked as Sales employee on their profile).");
  return e.id;
}

export async function createSale(actor: Actor, input: SaleInput) {
  assertPermission(actor, "sales.manage", "self");
  validate(input);
  await assertUnlocked(input.saleDate);
  const owner = await ownerFor(actor, input.ownerEmployeeId);
  const fx = await rateFor(input);
  const after = await db.saleEntry.create({ data: { ...dataFor(input, owner, fx, await receivedRate(input, fx)), createdById: actor.userId } });
  await recordAudit({ actor, action: "sale.create", entityType: "SaleEntry", entityId: after.id, after });
  return after;
}

async function ownSale(actor: Actor, id: string) {
  const before = await db.saleEntry.findFirst({ where: { id, ...ownWhere(actor) } });
  if (!before) throw new NotFoundError("Sale not found.");
  if (!can(actor, "sales.manage", "all") && before.ownerEmployeeId !== actor.employeeId) throw new ForbiddenError("You can only change your own sales.");
  return before;
}

/**
 * Edit a sale. The saved rate is kept unless the currency changes, a manual rate is given, or `refreshRate`
 * asks for today's live rate — so editing a typo never silently changes the USD value of an old sale.
 */
export async function updateSale(actor: Actor, id: string, input: SaleInput & { refreshRate?: boolean }) {
  assertPermission(actor, "sales.manage", "self");
  const before = await ownSale(actor, id);
  validate(input);
  await assertUnlocked(toDateOnlyString(before.saleDate));
  await assertUnlocked(input.saleDate);
  const owner = can(actor, "sales.manage", "all") ? await ownerFor(actor, input.ownerEmployeeId) : before.ownerEmployeeId;
  const keep = false;
  const fx = keep ? { fxRate: num(before.fxRate), fxSource: before.fxSource, fxFetchedAt: before.fxFetchedAt } : await rateFor(input);
  const after = await db.saleEntry.update({ where: { id }, data: { ...dataFor(input, owner, fx, await receivedRate(input, fx)), updatedById: actor.userId } });
  await recordAudit({ actor, action: "sale.update", entityType: "SaleEntry", entityId: id, before, after });
  return after;
}

export async function deleteSale(actor: Actor, id: string) {
  assertPermission(actor, "sales.manage", "self");
  const before = await ownSale(actor, id);
  await assertUnlocked(toDateOnlyString(before.saleDate));
  await db.saleEntry.delete({ where: { id } });
  await recordAudit({ actor, action: "sale.delete", entityType: "SaleEntry", entityId: id, before });
}

// ───────────── Read ─────────────

export async function listSales(actor: Actor, range: Range): Promise<SaleRow[]> {
  assertPermission(actor, "sales.read", "self");
  const [rows, locks] = await Promise.all([
    db.saleEntry.findMany({
      where: {
        AND: [
          ownWhere(actor),
          { saleDate: { gte: d0(range.from), lte: d0(range.to) } },
          range.department ? { department: range.department } : {},
          range.status ? { status: range.status } : {},
          range.ownerEmployeeId ? { ownerEmployeeId: range.ownerEmployeeId } : {},
        ],
      },
      include: { owner: { select: { fullName: true } } },
      orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
    }),
    lockedMonths(),
  ]);
  // Value every sale at the rate board's rates (live or manual); the saved rate stays on the record.
  const board = await rateBoard();
  const userIds = [...new Set(rows.map((r) => r.createdById))];
  const users = userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.displayName]));
  return rows.map((r) => {
    const boardRate = board.effective[r.currency];
    const rate = boardRate > 0 ? boardRate : num(r.fxRate);
    const receivedCurrency = r.receivedCurrency ?? r.currency;
    const received = r.receivedAmount == null ? num(r.grossAmount) : num(r.receivedAmount);
    const recvRate = receivedCurrency === r.currency ? rate : board.effective[receivedCurrency] || 1;
    const amounts = { gross: num(r.grossAmount), tax: num(r.taxAmount), vat: num(r.vatAmount), fee: num(r.feeAmount), bankFee: num(r.bankFeeAmount), rate };
    const receivedSet = r.receivedAmount != null || r.receivedCurrency != null;
    const usd = saleUsd({ ...amounts, tax: receivedSet ? 0 : amounts.tax, gross: received, rate: recvRate });
    const saleDate = toDateOnlyString(r.saleDate);
    return {
      id: r.id, saleDate, department: r.department, status: r.status, ownerEmployeeId: r.ownerEmployeeId, ownerName: r.owner?.fullName ?? null,
      client: r.client, contactPhone: r.contactPhone, contactEmail: r.contactEmail, project: r.project, website: r.website, milestoneId: r.milestoneId,
      platform: r.platform, paymentMode: r.paymentMode, account: r.account, currency: r.currency,
      ...amounts, savedRate: num(r.fxRate), fxSource: r.fxSource, fxFetchedAt: r.fxFetchedAt, ...usd, grossUsd: round2(amounts.gross * rate),
      receivedCurrency, received, receivedSet,
      deliveryDate: iso(r.deliveryDate), paymentDate: iso(r.paymentDate), reference: r.reference, notes: r.notes,
      createdBy: name.get(r.createdById) ?? null, createdAt: r.createdAt, locked: locks.has(saleDate.slice(0, 7)),
    };
  });
}

export type ClientInfo = { contactPhone: string | null; contactEmail: string | null; website: string | null; platform: string | null; account: string | null; department: SalesDepartment };

/** Dropdown choices (presets + values already used) and a client directory for auto-fill, within the actor's scope. */
export async function saleFormOptions(actor: Actor) {
  const where = ownWhere(actor);
  const [platforms, modes, accounts, clients] = await Promise.all([
    db.saleEntry.findMany({ where, distinct: ["platform"], select: { platform: true }, take: 100 }),
    db.saleEntry.findMany({ where, distinct: ["paymentMode"], select: { paymentMode: true }, take: 100 }),
    db.saleEntry.findMany({ where, distinct: ["account"], select: { account: true }, take: 100 }),
    db.saleEntry.findMany({
      where,
      orderBy: { saleDate: "desc" },
      select: { client: true, contactPhone: true, contactEmail: true, website: true, platform: true, account: true, department: true },
      take: 1000,
    }),
  ]);
  const directory: Record<string, ClientInfo> = {};
  for (const c of clients) {
    const k = c.client.trim();
    const prev = directory[k];
    if (!prev) directory[k] = { contactPhone: c.contactPhone, contactEmail: c.contactEmail, website: c.website, platform: c.platform, account: c.account, department: c.department };
    else for (const f of ["contactPhone", "contactEmail", "website", "platform", "account"] as const) prev[f] ??= c[f];
  }
  return {
    platform: optionList(SALE_OPTION_PRESETS.platform, platforms.map((p) => p.platform)),
    paymentMode: optionList(SALE_OPTION_PRESETS.paymentMode, modes.map((p) => p.paymentMode)),
    account: optionList(SALE_OPTION_PRESETS.account, accounts.map((p) => p.account)),
    clients: directory,
  };
}

/** Employees an admin can pick as the salesperson. */
export async function salespeople(actor: Actor) {
  if (!can(actor, "sales.manage", "all")) return [];
  // Only employees ticked as "Sales employee" on their profile.
  return db.employee.findMany({ where: { status: "ACTIVE", isSales: true }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true, employeeCode: true } });
}

export type SalesTotals = { count: number; grossUsd: number; taxUsd: number; vatUsd: number; feeUsd: number; bankFeeUsd: number; netUsd: number };
const emptyTotals = (): SalesTotals => ({ count: 0, grossUsd: 0, taxUsd: 0, vatUsd: 0, feeUsd: 0, bankFeeUsd: 0, netUsd: 0 });
const USD_SUMS = ["grossUsd", "taxUsd", "vatUsd", "feeUsd", "bankFeeUsd", "netUsd"] as const;

export function totalsOf(rows: SaleRow[]): SalesTotals {
  const t = emptyTotals();
  for (const r of rows) {
    t.count++;
    for (const k of USD_SUMS) t[k] += r[k];
  }
  for (const k of USD_SUMS) t[k] = round2(t[k]);
  return t;
}

/** Received revenue per department and combined, pipeline (pending + ongoing), per salesperson, per currency and per day. */
export function summarise(rows: SaleRow[], range?: { from: string; to: string }) {
  const received = rows.filter((r) => r.status === "RECEIVED");
  const pipeline = rows.filter((r) => r.status !== "RECEIVED");
  const per = <K extends string>(keys: readonly K[], list: SaleRow[], key: (r: SaleRow) => K) =>
    Object.fromEntries(keys.map((k) => [k, totalsOf(list.filter((r) => key(r) === k))])) as Record<K, SalesTotals>;
  const byCurrency = (["USD", "GBP", "EUR"] as const).map((c) => {
    const list = rows.filter((r) => r.currency === c);
    return { currency: c, count: list.length, gross: round2(list.reduce((s, r) => s + r.gross, 0)), netUsd: round2(list.reduce((s, r) => s + r.netUsd, 0)) };
  });
  const owners = new Map<string, SaleRow[]>();
  for (const r of rows) {
    const name = salespersonLabel(r.ownerName, r.notes) ?? "Unassigned";
    owners.set(name, [...(owners.get(name) ?? []), r]);
  }
  const byOwner = [...owners.entries()]
    .map(([name, list]) => ({ name, received: totalsOf(list.filter((r) => r.status === "RECEIVED")), pipeline: totalsOf(list.filter((r) => r.status !== "RECEIVED")) }))
    .sort((a, b) => b.received.netUsd + b.pipeline.netUsd - (a.received.netUsd + a.pipeline.netUsd));
  // One point per day in the range (or per sale date when no range is given): received net per department + pipeline.
  const days: string[] = [];
  if (range) for (let d = d0(range.from); d <= d0(range.to) && days.length < 400; d = new Date(d.getTime() + 86_400_000)) days.push(toDateOnlyString(d));
  else days.push(...[...new Set(rows.map((r) => r.saleDate))].sort());
  const daily = days.map((day) => {
    const list = rows.filter((r) => r.saleDate === day);
    const sum = (f: (r: SaleRow) => boolean) => round2(list.filter(f).reduce((s, r) => s + r.netUsd, 0));
    return { day, front: sum((r) => r.status === "RECEIVED" && r.department === "FRONT"), freelance: sum((r) => r.status === "RECEIVED" && r.department === "FREELANCE"), pipeline: sum((r) => r.status !== "RECEIVED") };
  });
  return {
    byDept: per(SALES_DEPARTMENTS, received, (r) => r.department),
    pipelineByDept: per(SALES_DEPARTMENTS, pipeline, (r) => r.department),
    byStatus: per(SALE_STATUSES, rows, (r) => r.status),
    combined: totalsOf(received),
    pipeline: totalsOf(pipeline),
    all: totalsOf(rows),
    byCurrency,
    byOwner,
    daily,
  };
}

// ───────────── Excel ─────────────

const USD_FMT = '"$"#,##0.00';
const moneyFmt = (c: SaleCurrency) => `"${CURRENCY_SYMBOL[c]}"#,##0.00`;
const fmtIso = (d: string | null) => (d ? formatDate(d0(d)) : "");

const SALE_COLUMNS: Column[] = [
  { header: "ID", key: "milestone", width: 10 },
  { header: "Client", key: "client", width: 22 },
  { header: "Work / Task", key: "project", width: 30 },
  { header: "Delivery Date", key: "delivery", width: 13 },
  { header: "Currency", key: "currency", width: 9 },
  { header: "Agreed Amount", key: "gross", width: 14 },
  { header: "Received Currency", key: "rcur", width: 10 },
  { header: "Received Amount", key: "received", width: 14 },
  { header: "Bank / Platform Fee", key: "fee", width: 14 },
  { header: "Tax / VAT", key: "vat", width: 12 },
  { header: "Payout Amount", key: "payout", width: 14 },
  { header: "Status", key: "status", width: 15 },
  { header: "Amount (USD)", key: "netUsd", width: 14, numFmt: USD_FMT },
  { header: "Salesperson", key: "owner", width: 18 },
  { header: "Notes", key: "notes", width: 30 },
];

function subtotal(ws: ExcelJS.Worksheet, label: string, rows: SaleRow[], fill: string) {
  const t = totalsOf(rows);
  const row = ws.addRow({ client: label, netUsd: t.netUsd });
  row.font = { bold: true };
  row.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } }));
  row.getCell("netUsd").numFmt = USD_FMT;
}

function departmentSheet(wb: ExcelJS.Workbook, name: string, title: string, period: string, company: string, rows: SaleRow[]) {
  const ws = addSheet(wb, name, { company, title, period }, SALE_COLUMNS);
  const ordered = [...rows].sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.createdAt.getTime() - b.createdAt.getTime());
  for (const r of ordered) {
    const row = ws.addRow({
      milestone: r.milestoneId ?? fmtIso(r.saleDate), client: r.client, project: [r.website, r.project].filter(Boolean).join(" · "),
      delivery: fmtIso(r.deliveryDate ?? r.saleDate), currency: r.currency, gross: r.gross, rcur: r.receivedCurrency, received: r.received, fee: round2(r.fee + r.bankFee), vat: round2(r.tax + r.vat),
      payout: round2(r.received - r.fee - r.bankFee - r.vat - (r.receivedSet ? 0 : r.tax)), status: SALE_STATUS_LABEL[r.status], netUsd: r.netUsd, owner: salespersonLabel(r.ownerName, r.notes) ?? "", notes: r.notes ?? "",
    });
    row.getCell("gross").numFmt = moneyFmt(r.currency);
    for (const k of ["received", "fee", "vat", "payout"]) row.getCell(k).numFmt = moneyFmt(r.receivedCurrency);
    row.getCell("netUsd").numFmt = USD_FMT;
  }
  // Subtotals in USD only (original amounts mix currencies and cannot be added up).
  const n = (list: SaleRow[]) => `${list.length} ${list.length === 1 ? "entry" : "entries"}`;
  const rec = ordered.filter((r) => r.status === "RECEIVED");
  const pipe = ordered.filter((r) => r.status !== "RECEIVED");
  subtotal(ws, `${title.replace(" Sales", "")} USD Subtotal — received (${n(rec)})`, rec, "FFD1FAE5");
  if (pipe.length) subtotal(ws, `Pipeline — to be confirmed / ongoing (${n(pipe)})`, pipe, "FFFEF3C7");
}

/** Month-end (or any range) workbook: Front Sales, Freelance (Platform), Grand Summary — within the actor's scope. */
export async function salesWorkbook(actor: Actor, from: string, to: string): Promise<ReportFile> {
  assertPermission(actor, "sales.read", "self");
  if (from > to) throw new AppError("The start date is after the end date.");
  const [rows, company] = await Promise.all([listSales(actor, { from, to }), companyName()]);
  const mine = salesScope(actor) === "self";
  const period = `${formatDate(d0(from))} – ${formatDate(d0(to))}${mine ? ` · ${actor.displayName}'s sales` : ""} · all totals in USD`;
  const wb = newWorkbook();
  departmentSheet(wb, "Front Sales", "Front Sales", period, company, rows.filter((r) => r.department === "FRONT"));
  departmentSheet(wb, "Freelance (Platform)", "Freelance (Platform) Sales", period, company, rows.filter((r) => r.department === "FREELANCE"));

  const s = summarise(rows);
  const cols: Column[] = [
    { header: "Department", key: "dept", width: 34 },
    { header: "Entries", key: "count", width: 9 },
    { header: "Gross (USD)", key: "grossUsd", width: 15, numFmt: USD_FMT },
    { header: "Tax (USD)", key: "taxUsd", width: 13, numFmt: USD_FMT },
    { header: "VAT (USD)", key: "vatUsd", width: 13, numFmt: USD_FMT },
    { header: "Tax + VAT (USD)", key: "taxVat", width: 15, numFmt: USD_FMT },
    { header: "Platform + Bank Fees (USD)", key: "fees", width: 16, numFmt: USD_FMT },
    { header: "Net Revenue (USD)", key: "netUsd", width: 17, numFmt: USD_FMT },
    { header: "Share of Net", key: "share", width: 12, numFmt: "0.0%" },
  ];
  const ws = addSheet(wb, "Grand Summary", { company, title: "Sales Grand Summary — received revenue", period }, cols);
  const line = (dept: string, t: SalesTotals, share = true) => {
    const row = ws.addRow({ dept, ...t, taxVat: round2(t.taxUsd + t.vatUsd), fees: round2(t.feeUsd + t.bankFeeUsd), share: share && s.combined.netUsd ? t.netUsd / s.combined.netUsd : null });
    for (const c of cols) if (c.numFmt) row.getCell(c.key).numFmt = c.numFmt;
    return row;
  };
  line(SALES_DEPARTMENT_LABEL.FRONT, s.byDept.FRONT);
  line(SALES_DEPARTMENT_LABEL.FREELANCE, s.byDept.FREELANCE);
  const total = line("COMBINED NET REVENUE (received)", s.combined);
  total.font = { bold: true };
  total.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD1FAE5" } }));
  ws.addRow([]);
  ws.addRow(["Pipeline (not yet received)"]).font = { bold: true };
  line("Front Sales — to be confirmed / ongoing", s.pipelineByDept.FRONT, false);
  line("Freelance — to be confirmed / ongoing", s.pipelineByDept.FREELANCE, false);
  line("Total pipeline", s.pipeline, false).font = { bold: true };

  ws.addRow([]);
  ws.addRow(["By salesperson", "Entries", "Received net (USD)", "Pipeline net (USD)"]).font = { bold: true };
  for (const o of s.byOwner) {
    const row = ws.addRow([o.name, o.received.count + o.pipeline.count, o.received.netUsd, o.pipeline.netUsd]);
    row.getCell(3).numFmt = USD_FMT;
    row.getCell(4).numFmt = USD_FMT;
  }
  ws.addRow([]);
  ws.addRow(["By billing currency", "Entries", "Gross (Original)", "Net (USD)"]).font = { bold: true };
  for (const c of s.byCurrency) {
    const row = ws.addRow([`${c.currency} (${CURRENCY_SYMBOL[c.currency]})`, c.count, c.gross, c.netUsd]);
    row.getCell(3).numFmt = moneyFmt(c.currency);
    row.getCell(4).numFmt = USD_FMT;
  }
  ws.addRow([]);
  ws.addRow(["Net (USD) = (Gross − Tax − VAT − Platform fee − Bank/FX fee) × rate to USD. Amounts are entered in the sale's currency; each sale keeps the rate saved with it. Only Received sales count as revenue."]).font = { italic: true, color: { argb: "FF6B7280" } };

  const label = from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01") ? from.slice(0, 7) : `${from}_to_${to}`;
  return toFile(wb, `rfs-sales-${label}.xlsx`);
}

export { SALES_DEPARTMENT_LABEL };
