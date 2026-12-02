import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { assertPermission, can, type Actor } from "@/server/auth/session";
import { ownerIds } from "@/server/auth/owner-scope";
import { addSheet, addRows, companyName, newWorkbook, toFile, type Column, type ReportFile } from "@/server/services/reports";
import { AGE_BUCKETS, ageBucket, conversion, DEAL_STAGE_LABEL, OPEN_STAGES, weighted, type AgeBucket, type DealStage } from "@/core/crm/crm";
import { balanceOf } from "@/core/invoices/calc";
import { CURRENCY_SYMBOL, round2, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";

// Sales & revenue reports. Original-currency amounts are kept apart (GBP, USD, EUR); "Net USD" uses the rate saved
// with each sale, and is always labelled as such. Revenue = Received sales (manual + invoice payments).

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const num = (v: Prisma.Decimal | number | null | undefined) => (v == null ? 0 : Number(v));
type Money = Record<SaleCurrency, number>;
const zero = (): Money => ({ GBP: 0, USD: 0, EUR: 0 });
const add = (m: Money, c: SaleCurrency, v: number) => (m[c] = round2(m[c] + v));

export type ReportFilter = { from: string; to: string; currency?: SaleCurrency; ownerId?: string; clientQ?: string };
type Group = { key: string; label: string; gross: Money; netUsd: number; count: number };

function group(map: Map<string, Group>, key: string, label: string, currency: SaleCurrency, gross: number, netUsd: number) {
  const g = map.get(key) ?? { key, label, gross: zero(), netUsd: 0, count: 0 };
  add(g.gross, currency, gross);
  g.netUsd = round2(g.netUsd + netUsd);
  g.count++;
  map.set(key, g);
}

const quarterOf = (iso: string) => `${iso.slice(0, 4)} Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;

export async function salesReport(actor: Actor, f: ReportFilter) {
  assertPermission(actor, "crm.report.read", "team");
  const ids = await ownerIds(actor, "crm.report.read");
  const ownerScope = f.ownerId ? { ownerEmployeeId: f.ownerId } : ids === null ? {} : { ownerEmployeeId: { in: ids } };
  const cur = f.currency ? { currency: f.currency } : {};
  const range = { gte: d0(f.from), lt: new Date(d0(f.to).getTime() + 86_400_000) };
  const seeInvoices = can(actor, "invoice.read", "all");
  const today = toDateOnlyString(todayInPKT());

  const [sales, deals, openDeals, leads, invoices, payments] = await Promise.all([
    db.saleEntry.findMany({
      where: { status: "RECEIVED", saleDate: { gte: d0(f.from), lte: d0(f.to) }, ...ownerScope, ...cur, ...(f.clientQ ? { client: { contains: f.clientQ } } : {}) },
      select: { saleDate: true, client: true, currency: true, grossAmount: true, netUsd: true, department: true, owner: { select: { fullName: true } }, invoicePayment: { select: { invoice: { select: { project: { select: { id: true, code: true, name: true } } } } } } },
    }),
    db.crmDeal.findMany({
      where: { stage: { in: ["WON", "LOST"] }, stageChangedAt: range, ...ownerScope, ...cur, ...(f.clientQ ? { client: { name: { contains: f.clientQ } } } : {}) },
      select: { code: true, title: true, stage: true, value: true, currency: true, lostReason: true, stageChangedAt: true, client: { select: { name: true } }, owner: { select: { fullName: true } } },
      orderBy: { stageChangedAt: "asc" },
    }),
    db.crmDeal.findMany({
      where: { stage: { in: [...OPEN_STAGES] }, ...ownerScope, ...cur, ...(f.clientQ ? { client: { name: { contains: f.clientQ } } } : {}) },
      select: { code: true, title: true, stage: true, value: true, currency: true, probability: true, expectedCloseDate: true, client: { select: { name: true } }, owner: { select: { fullName: true } } },
      orderBy: { expectedCloseDate: "asc" },
    }),
    db.crmLead.findMany({ where: { createdAt: range, ...ownerScope }, select: { status: true } }),
    seeInvoices
      ? db.invoice.findMany({
          where: { status: { in: ["ISSUED", "PARTIALLY_PAID"] }, ...cur, ...(f.clientQ ? { client: { name: { contains: f.clientQ } } } : {}), ...(f.ownerId ? { salespersonId: f.ownerId } : {}) },
          select: { number: true, issueDate: true, dueDate: true, currency: true, total: true, amountPaid: true, client: { select: { name: true } } },
          orderBy: { dueDate: "asc" },
        })
      : [],
    seeInvoices
      ? db.invoicePayment.findMany({
          where: { reversedAt: null, paidOn: { gte: d0(f.from), lte: d0(f.to) }, invoice: { ...cur, ...(f.clientQ ? { client: { name: { contains: f.clientQ } } } : {}), ...(f.ownerId ? { salespersonId: f.ownerId } : {}) } },
          select: { paidOn: true, amount: true, feeAmount: true, method: true, reference: true, invoice: { select: { number: true, currency: true, client: { select: { name: true } } } } },
          orderBy: { paidOn: "asc" },
        })
      : [],
  ]);

  // Revenue groupings
  const byMonth = new Map<string, Group>(), byQuarter = new Map<string, Group>(), byYear = new Map<string, Group>();
  const byClient = new Map<string, Group>(), byPerson = new Map<string, Group>(), byProject = new Map<string, Group>();
  const total = zero();
  let totalUsd = 0;
  for (const s of sales) {
    const iso = toDateOnlyString(s.saleDate);
    const g = num(s.grossAmount), u = num(s.netUsd);
    add(total, s.currency, g);
    totalUsd = round2(totalUsd + u);
    group(byMonth, iso.slice(0, 7), new Date(`${iso.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }), s.currency, g, u);
    group(byQuarter, quarterOf(iso), quarterOf(iso), s.currency, g, u);
    group(byYear, iso.slice(0, 4), iso.slice(0, 4), s.currency, g, u);
    group(byClient, s.client.trim().toLowerCase(), s.client.trim(), s.currency, g, u);
    group(byPerson, s.owner?.fullName ?? "Unassigned", s.owner?.fullName ?? "Unassigned", s.currency, g, u);
    const proj = s.invoicePayment?.invoice.project;
    if (proj) group(byProject, proj.id, `${proj.code} · ${proj.name}`, s.currency, g, u);
  }
  const sortDesc = (m: Map<string, Group>) => [...m.values()].sort((a, b) => b.netUsd - a.netUsd);
  const sortKey = (m: Map<string, Group>) => [...m.values()].sort((a, b) => a.key.localeCompare(b.key));

  // Deals
  const won = deals.filter((d) => d.stage === "WON"), lost = deals.filter((d) => d.stage === "LOST");
  const wonValue = zero(), lostValue = zero();
  for (const d of won) add(wonValue, d.currency, num(d.value));
  for (const d of lost) add(lostValue, d.currency, num(d.value));
  const reasons = new Map<string, number>();
  for (const d of lost) reasons.set(d.lostReason?.trim() || "No reason", (reasons.get(d.lostReason?.trim() || "No reason") ?? 0) + 1);

  // Receivables
  const aged = Object.fromEntries(AGE_BUCKETS.map((b) => [b, zero()])) as Record<AgeBucket, Money>;
  const outstanding = zero();
  const receivables = invoices.map((i) => {
    const bal = balanceOf(num(i.total), num(i.amountPaid));
    const bucket = ageBucket(toDateOnlyString(i.dueDate), today);
    add(aged[bucket], i.currency, bal);
    add(outstanding, i.currency, bal);
    return { number: i.number ?? "", client: i.client.name, issueDate: toDateOnlyString(i.issueDate), dueDate: toDateOnlyString(i.dueDate), currency: i.currency, total: num(i.total), paid: num(i.amountPaid), balance: bal, bucket };
  });
  const collected = zero();
  for (const p of payments) add(collected, p.invoice.currency, num(p.amount));

  // Forecast: open deals by expected close month (weighted by probability)
  const forecast = new Map<string, { month: string; value: Money; weighted: Money; count: number }>();
  for (const d of openDeals) {
    const m = d.expectedCloseDate ? toDateOnlyString(d.expectedCloseDate).slice(0, 7) : "No date";
    const row = forecast.get(m) ?? { month: m, value: zero(), weighted: zero(), count: 0 };
    add(row.value, d.currency, num(d.value));
    add(row.weighted, d.currency, weighted(num(d.value), d.probability));
    row.count++;
    forecast.set(m, row);
  }

  return {
    filter: f,
    revenue: { total, totalUsd, count: sales.length, byMonth: sortKey(byMonth), byQuarter: sortKey(byQuarter), byYear: sortKey(byYear), byClient: sortDesc(byClient), byPerson: sortDesc(byPerson), byProject: sortDesc(byProject) },
    deals: {
      won: won.length, lost: lost.length, wonValue, lostValue, reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
      list: deals.map((d) => ({ code: d.code, title: d.title, client: d.client.name, owner: d.owner?.fullName ?? "", stage: d.stage as DealStage, value: num(d.value), currency: d.currency, date: toDateOnlyString(d.stageChangedAt), lostReason: d.lostReason ?? "" })),
      conversion: conversion({ leads: leads.length, convertedLeads: leads.filter((l) => l.status === "CONVERTED").length, won: won.length, lost: lost.length }),
      leads: leads.length,
    },
    receivables: seeInvoices ? { list: receivables, aged, outstanding, collected, payments: payments.map((p) => ({ date: toDateOnlyString(p.paidOn), number: p.invoice.number ?? "", client: p.invoice.client.name, method: p.method, reference: p.reference ?? "", amount: num(p.amount), fee: num(p.feeAmount), currency: p.invoice.currency })) } : null,
    forecast: [...forecast.values()].sort((a, b) => a.month.localeCompare(b.month)),
    pipelineList: openDeals.map((d) => ({ code: d.code, title: d.title, client: d.client.name, owner: d.owner?.fullName ?? "", stage: DEAL_STAGE_LABEL[d.stage as DealStage], value: num(d.value), currency: d.currency, probability: d.probability, weighted: weighted(num(d.value), d.probability), expected: d.expectedCloseDate ? toDateOnlyString(d.expectedCloseDate) : "" })),
  };
}

export type SalesReport = Awaited<ReturnType<typeof salesReport>>;

// ───────────── Excel ─────────────

const USD = '"$"#,##0.00';
const fmt = (c: SaleCurrency) => `"${CURRENCY_SYMBOL[c]}"#,##0.00`;
const curCols = (prefix: string, key: string): Column[] => SALE_CURRENCIES.map((c) => ({ header: `${prefix} ${c}`, key: `${key}${c}`, width: 14, numFmt: fmt(c) }));
const flat = (prefix: string, m: Money) => Object.fromEntries(SALE_CURRENCIES.map((c) => [`${prefix}${c}`, m[c]]));

export async function salesReportWorkbook(actor: Actor, f: ReportFilter): Promise<ReportFile> {
  const r = await salesReport(actor, f);
  const company = await companyName();
  const period = `${formatDate(d0(f.from))} – ${formatDate(d0(f.to))}${f.currency ? ` · ${f.currency} only` : ""} · Net USD uses the rate saved with each sale`;
  const wb = newWorkbook();

  const groupCols = (label: string): Column[] => [{ header: label, key: "label", width: 32 }, { header: "Sales", key: "count", width: 8 }, ...curCols("Gross", "g"), { header: "Net USD (saved rates)", key: "usd", width: 18, numFmt: USD }];
  const groupRows = (gs: { label: string; count: number; gross: Money; netUsd: number }[]) => gs.map((g) => ({ label: g.label, count: g.count, ...flat("g", g.gross), usd: g.netUsd }));
  const sheet = (name: string, title: string, cols: Column[], rows: Record<string, unknown>[]) => {
    const ws = addSheet(wb, name, { company, title, period }, cols);
    addRows(ws, cols, rows);
    return ws;
  };

  sheet("Summary", "Sales summary", [{ header: "Measure", key: "k", width: 36 }, ...SALE_CURRENCIES.map((c) => ({ header: c, key: c, width: 14, numFmt: fmt(c) })), { header: "Net USD", key: "usd", width: 14, numFmt: USD }], [
    { k: "Revenue received (gross)", ...r.revenue.total, usd: r.revenue.totalUsd },
    { k: "Deals won (value)", ...r.deals.wonValue },
    { k: "Deals lost (value)", ...r.deals.lostValue },
    ...(r.receivables ? [{ k: "Payments collected", ...r.receivables.collected }, { k: "Outstanding today", ...r.receivables.outstanding }] : []),
    { k: `Deals won / lost: ${r.deals.won} / ${r.deals.lost}` },
    { k: `Win rate: ${r.deals.conversion.winRate ?? "—"}% · lead → deal: ${r.deals.conversion.leadToDeal ?? "—"}% (${r.deals.leads} leads)` },
  ]);
  sheet("By month", "Revenue by month", groupCols("Month"), groupRows(r.revenue.byMonth));
  sheet("By quarter", "Revenue by quarter and year", groupCols("Period"), [...groupRows(r.revenue.byQuarter), {}, ...groupRows(r.revenue.byYear)]);
  sheet("By client", "Revenue by client", groupCols("Client"), groupRows(r.revenue.byClient));
  sheet("By salesperson", "Revenue by salesperson", groupCols("Salesperson"), groupRows(r.revenue.byPerson));
  sheet("By project", "Revenue by project (invoice payments)", groupCols("Project"), groupRows(r.revenue.byProject));
  const dealCols: Column[] = [
    { header: "Date", key: "date", width: 12 }, { header: "Deal", key: "code", width: 9 }, { header: "Title", key: "title", width: 30 }, { header: "Client", key: "client", width: 24 },
    { header: "Owner", key: "owner", width: 18 }, { header: "Result", key: "result", width: 8 }, { header: "Currency", key: "currency", width: 9 }, { header: "Value", key: "value", width: 13 }, { header: "Lost reason", key: "reason", width: 30 },
  ];
  const dws = sheet("Won & lost", "Deals won and lost", dealCols, r.deals.list.map((d) => ({ date: formatDate(d0(d.date)), code: d.code, title: d.title, client: d.client, owner: d.owner, result: d.stage === "WON" ? "Won" : "Lost", currency: d.currency, value: d.value, reason: d.lostReason })));
  r.deals.list.forEach((d, i) => (dws.getRow(6 + i).getCell("value").numFmt = fmt(d.currency)));
  if (r.receivables) {
    const rc = r.receivables;
    const rcols: Column[] = [
      { header: "Invoice", key: "number", width: 12 }, { header: "Client", key: "client", width: 26 }, { header: "Issued", key: "issued", width: 12 }, { header: "Due", key: "due", width: 12 },
      { header: "Age", key: "bucket", width: 12 }, { header: "Currency", key: "currency", width: 9 }, { header: "Total", key: "total", width: 13 }, { header: "Paid", key: "paid", width: 13 }, { header: "Balance", key: "balance", width: 13 },
    ];
    const ws = sheet("Receivables", "Aged receivables (as of today)", rcols, rc.list.map((i) => ({ ...i, issued: formatDate(d0(i.issueDate)), due: formatDate(d0(i.dueDate)) })));
    rc.list.forEach((i, n) => ["total", "paid", "balance"].forEach((k) => (ws.getRow(6 + n).getCell(k).numFmt = fmt(i.currency))));
    ws.addRow([]);
    ws.addRow(["Ageing", "", "", "", "", ...SALE_CURRENCIES]).font = { bold: true };
    for (const b of AGE_BUCKETS) ws.addRow([b, "", "", "", "", ...SALE_CURRENCIES.map((c) => rc.aged[b][c])]);
    const pcols: Column[] = [
      { header: "Date", key: "date", width: 12 }, { header: "Invoice", key: "number", width: 12 }, { header: "Client", key: "client", width: 26 }, { header: "Method", key: "method", width: 14 },
      { header: "Reference", key: "reference", width: 20 }, { header: "Currency", key: "currency", width: 9 }, { header: "Amount", key: "amount", width: 13 }, { header: "Fee", key: "fee", width: 10 },
    ];
    const pws = sheet("Payments", "Payments collected", pcols, rc.payments.map((p) => ({ ...p, date: formatDate(d0(p.date)) })));
    rc.payments.forEach((p, n) => ["amount", "fee"].forEach((k) => (pws.getRow(6 + n).getCell(k).numFmt = fmt(p.currency))));
  }
  sheet("Forecast", "Forecast: open deals by expected close month", [{ header: "Month", key: "month", width: 12 }, { header: "Deals", key: "count", width: 8 }, ...curCols("Value", "v"), ...curCols("Weighted", "w")],
    r.forecast.map((x) => ({ month: x.month, count: x.count, ...flat("v", x.value), ...flat("w", x.weighted) })));
  const fws = sheet("Pipeline", "Open deals", [
    { header: "Deal", key: "code", width: 9 }, { header: "Title", key: "title", width: 30 }, { header: "Client", key: "client", width: 24 }, { header: "Owner", key: "owner", width: 18 },
    { header: "Stage", key: "stage", width: 16 }, { header: "Expected close", key: "expected", width: 14 }, { header: "Currency", key: "currency", width: 9 }, { header: "Value", key: "value", width: 13 },
    { header: "Probability %", key: "probability", width: 12 }, { header: "Weighted", key: "weighted", width: 13 },
  ], r.pipelineList.map((d) => ({ ...d, expected: d.expected ? formatDate(d0(d.expected)) : "" })));
  r.pipelineList.forEach((d, n) => ["value", "weighted"].forEach((k) => (fws.getRow(6 + n).getCell(k).numFmt = fmt(d.currency))));

  return toFile(wb, `rfs-sales-report-${f.from}_to_${f.to}.xlsx`);
}
