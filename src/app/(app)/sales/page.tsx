import Link from "next/link";
import { ChevronLeft, ChevronRight, Clock3, Download, Globe2, Lock, Store, TrendingUp } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { listSales, lockedMonths, saleFormOptions, salesScope, salespeople, summarise, type SaleRow, type SalesTotals } from "@/server/services/sales-tracking";
import {
  formatMoney, SALE_STATUS_LABEL, SALE_STATUSES, SALES_DEPARTMENTS, salespersonLabel, type SalesDepartment, type SaleStatus,
} from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader, StatCard } from "@/components/common";
import { NativeSelect } from "@/components/form";
import { formatDate, formatUSD } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { DeleteSaleButton, MonthLockButton, SaleFormDialog, type SaleFormOptions } from "./sales-client";
import { rateBoard } from "@/server/services/sales-rates";
import { RateBoard } from "./rate-board";
import { DailyNetChart, DepartmentDonut, SalespersonChart } from "./sales-charts";

export const metadata = { title: "Sales" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const monthEnd = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
};
const shiftMonth = (ym: string, by: number) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);

const STATUS_TONE: Record<SaleStatus, string> = {
  RECEIVED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  PENDING: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  ONGOING: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
};
function StatusBadge({ s }: { s: SaleStatus }) {
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_TONE[s])}>{SALE_STATUS_LABEL[s]}</span>;
}

const PAGE_SIZE = 8;

function SubtotalRow({ label, t, span }: { label: string; t: SalesTotals; span: number }) {
  return (
    <TableRow>
      <TableCell colSpan={span} className="text-right font-medium">{label} <span className="text-xs font-normal text-muted-foreground">({t.count} {t.count === 1 ? "entry" : "entries"})</span></TableCell>
      <TableCell className="text-right font-semibold tabular-nums">{formatUSD(t.netUsd)}</TableCell>
      <TableCell />
    </TableRow>
  );
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ month?: string; from?: string; to?: string; dept?: string; status?: string; owner?: string; page?: string }> }) {
  const actor = await requirePagePermission("sales.read", "self");
  const scope = salesScope(actor);
  const isAdmin = can(actor, "sales.manage", "all");
  const canAdd = can(actor, "sales.manage", "self");
  const sp = await searchParams;
  const today = toDateOnlyString(todayInPKT());
  const thisMonth = today.slice(0, 7);

  // A month (default: this one), or a custom from–to range.
  const custom = !!(sp.from && sp.to && ISO.test(sp.from) && ISO.test(sp.to) && sp.from <= sp.to);
  const month = !custom && sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : custom ? sp.from!.slice(0, 7) : thisMonth;
  const from = custom ? sp.from! : `${month}-01`;
  const to = custom ? sp.to! : monthEnd(month);
  const dept = SALES_DEPARTMENTS.find((d) => d === sp.dept);
  const status = SALE_STATUSES.find((s) => s === sp.status);
  const owner = scope === "all" && sp.owner ? sp.owner : undefined;

  // Previous period of the same length, for the trend on the first card.
  const days = Math.round((d0(to).getTime() - d0(from).getTime()) / 86_400_000) + 1;
  const prevFrom = custom ? toDateOnlyString(new Date(d0(from).getTime() - days * 86_400_000)) : `${shiftMonth(month, -1)}-01`;
  const prevEnd = custom ? toDateOnlyString(new Date(d0(from).getTime() - 86_400_000)) : monthEnd(shiftMonth(month, -1));

  const [all, prev, opts, people, locks, board] = await Promise.all([
    listSales(actor, { from, to, ownerEmployeeId: owner }),
    listSales(actor, { from: prevFrom, to: prevEnd, ownerEmployeeId: owner }),
    canAdd ? saleFormOptions(actor) : null,
    salespeople(actor),
    lockedMonths(),
    rateBoard(),
  ]);
  const rows = all.filter((r) => (!dept || r.department === dept) && (!status || r.status === status));
  // ID column: 1, 2, 3… per month, oldest first (rows arrive newest first).
  const seq = new Map<string, number>();
  const perMonth = new Map<string, number>();
  for (const r of [...rows].reverse()) {
    const m = r.saleDate.slice(0, 7);
    perMonth.set(m, (perMonth.get(m) ?? 0) + 1);
    seq.set(r.id, perMonth.get(m)!);
  }
  // The table shows PAGE_SIZE sales at a time; the totals below it still cover the whole period.
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1));
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const hasVat = rows.some((r) => r.tax + r.vat > 0);
  const span = hasVat ? 11 : 10;
  const s = summarise(all, { from, to });
  const p = summarise(prev);
  const monthLocked = !custom && locks.has(month);
  const options: SaleFormOptions | null = opts && { ...opts, salespeople: people, defaultOwnerId: actor.employeeId, rates: board.effective };
  const exportHref = `/api/v1/reports/sales?from=${from}&to=${to}`;

  const q = (extra: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const base = custom ? { from, to } : { month };
    for (const [k, v] of Object.entries({ ...base, dept, status, owner, ...extra })) if (v) params.set(k, v);
    return `/sales?${params.toString()}`;
  };
  const monthHref = (m: string) => q({ month: m, from: undefined, to: undefined });
  const tab = (key: SalesDepartment | undefined, label: string, count: number) => (
    <Link
      key={key ?? "all"}
      href={q({ dept: key ?? "" })}
      aria-current={dept === key ? "page" : undefined}
      className={cn("-mb-px rounded-t-md border border-b-0 px-4 py-2 text-xs font-semibold uppercase tracking-wide", dept === key ? "border-border bg-card text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
    >
      {label} <span className="ml-1 font-normal normal-case text-muted-foreground">{count}</span>
    </Link>
  );
  const trend = (now: number, before: number) => {
    const t = pct(now, before);
    return t === null ? "No received sales in the previous period" : `${t >= 0 ? "▲" : "▼"} ${Math.abs(t)}% vs previous period (${formatUSD(before)})`;
  };
  const editValues = (r: SaleRow) => ({
    id: r.id, saleDate: r.saleDate, department: r.department, status: r.status, ownerEmployeeId: r.ownerEmployeeId, client: r.client,
    contactPhone: r.contactPhone, contactEmail: r.contactEmail, project: r.project, website: r.website, milestoneId: r.milestoneId, platform: r.platform,
    paymentMode: r.paymentMode, account: r.account, currency: r.currency, gross: r.gross, receivedCurrency: r.receivedCurrency, received: r.received, receivedSet: r.receivedSet, tax: r.tax, vat: r.vat, fee: r.fee, bankFee: r.bankFee,
    rate: r.savedRate, fxSource: r.fxSource, deliveryDate: r.deliveryDate, paymentDate: r.paymentDate, reference: r.reference, notes: r.notes,
  });
  const avgDeal = s.combined.count ? s.combined.netUsd / s.combined.count : 0;
  const periodLabel = custom ? `${formatDate(d0(from))} – ${formatDate(d0(to))}` : monthLabel(month);
  const countFor = (d?: SalesDepartment) => all.filter((r) => (!d || r.department === d) && (!status || r.status === status)).length;

  return (
    <>
      <PageHeader
        title={scope === "self" ? "My sales" : "Sales"}
        description={
          scope === "self"
            ? "Your sales only. Add each sale in its billing currency; the USD rate is saved with it. Locked months can no longer be changed."
            : "Front Sales and Freelance (Platform), entered in GBP, EUR or USD. Each entry keeps the USD rate from when it was saved; all totals are in USD. Only Received sales count as revenue."
        }
        actions={
          <>
            <Button asChild variant="outline"><a href={exportHref}><Download className="size-4" /> Export (.xlsx)</a></Button>
            {options && !monthLocked && <SaleFormDialog today={today} options={options} />}
          </>
        }
      />

      <Card className="mb-6 py-4">
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1">
            <Button asChild variant="outline" size="icon" className="size-9"><Link href={monthHref(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeft className="size-4" /></Link></Button>
            <span className="min-w-40 text-center text-sm font-semibold">{periodLabel}{monthLocked && <Lock className="ml-1.5 inline size-3.5 text-muted-foreground" aria-label="Locked" />}</span>
            <Button asChild variant="outline" size="icon" className="size-9"><Link href={monthHref(shiftMonth(month, 1))} aria-label="Next month"><ChevronRight className="size-4" /></Link></Button>
          </div>
          <form className="flex flex-wrap items-end gap-2" role="search">
            <label className="grid gap-1 text-xs text-muted-foreground">From<input type="date" name="from" defaultValue={from} className="h-9 rounded-md border bg-transparent px-3 text-sm text-foreground" /></label>
            <label className="grid gap-1 text-xs text-muted-foreground">To<input type="date" name="to" defaultValue={to} className="h-9 rounded-md border bg-transparent px-3 text-sm text-foreground" /></label>
            <NativeSelect name="status" defaultValue={status ?? ""} className="w-40" aria-label="Status">
              <option value="">All statuses</option>
              {SALE_STATUSES.map((x) => <option key={x} value={x}>{SALE_STATUS_LABEL[x]}</option>)}
            </NativeSelect>
            {scope === "all" && (
              <NativeSelect name="owner" defaultValue={owner ?? ""} className="w-44" aria-label="Salesperson">
                <option value="">All salespeople</option>
                {people.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
              </NativeSelect>
            )}
            {dept && <input type="hidden" name="dept" value={dept} />}
            <Button type="submit" variant="secondary">Show</Button>
          </form>
          <div className="ml-auto flex items-center gap-2">
            {(custom || month !== thisMonth || status || owner) && <Link href="/sales" className="text-sm text-muted-foreground underline">Reset</Link>}
            {isAdmin && !custom && <MonthLockButton month={month} label={monthLabel(month)} locked={monthLocked} />}
          </div>
        </CardContent>
      </Card>

      {monthLocked && (
        <div className="mb-6 flex items-center gap-2 rounded-md border border-amber-400/40 bg-amber-500/10 px-4 py-2.5 text-sm">
          <Lock className="size-4 shrink-0" /> {monthLabel(month)} is locked. Its sales can no longer be added, changed or deleted{isAdmin ? " — unlock the month to make changes." : "."}
        </div>
      )}

      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Net revenue (received)" value={formatUSD(s.combined.netUsd)} hint={trend(s.combined.netUsd, p.combined.netUsd)} icon={TrendingUp} tone="success" />
        <StatCard label="Front Sales · received" value={formatUSD(s.byDept.FRONT.netUsd)} hint={`${s.byDept.FRONT.count} sales · pipeline ${formatUSD(s.pipelineByDept.FRONT.netUsd)}`} icon={Store} tone="warning" />
        <StatCard label="Freelance · received" value={formatUSD(s.byDept.FREELANCE.netUsd)} hint={`${s.byDept.FREELANCE.count} sales · pipeline ${formatUSD(s.pipelineByDept.FREELANCE.netUsd)}`} icon={Globe2} tone="info" />
        <StatCard label="Pipeline (pending + ongoing)" value={formatUSD(s.pipeline.netUsd)} hint={`${s.byStatus.PENDING.count} to be confirmed · ${s.byStatus.ONGOING.count} ongoing`} icon={Clock3} tone="default" />
      </section>

      <section className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Daily net revenue (USD)</CardTitle>
            <CardDescription>Received sales per day by department, with the pipeline alongside.</CardDescription>
          </CardHeader>
          <CardContent>{all.length ? <DailyNetChart data={s.daily} /> : <p className="flex h-72 items-center justify-center text-sm text-muted-foreground">No sales in this period</p>}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Department split</CardTitle>
            <CardDescription>Share of received net revenue.</CardDescription>
          </CardHeader>
          <CardContent>
            <DepartmentDonut front={s.byDept.FRONT.netUsd} freelance={s.byDept.FREELANCE.netUsd} />
            <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-md border px-2 py-1.5"><dt className="text-muted-foreground">Average deal</dt><dd className="font-semibold tabular-nums">{formatUSD(avgDeal)}</dd></div>
              <div className="rounded-md border px-2 py-1.5"><dt className="text-muted-foreground">Tax + VAT + fees</dt><dd className="font-semibold tabular-nums">{formatUSD(s.combined.grossUsd - s.combined.netUsd)}</dd></div>
            </dl>
          </CardContent>
        </Card>
      </section>

      <section className="mb-6 grid gap-6 lg:grid-cols-3">
        {scope === "all" && all.length > 0 ? (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">By salesperson</CardTitle>
              <CardDescription>Net USD received and in the pipeline for {periodLabel}.</CardDescription>
            </CardHeader>
            <CardContent><SalespersonChart data={s.byOwner.map((o) => ({ name: o.name, received: o.received.netUsd, pipeline: o.pipeline.netUsd }))} /></CardContent>
          </Card>
        ) : null}
        <RateBoard canEdit={isAdmin} board={{ mode: board.mode, manual: board.manual, live: board.live && { ...board.live, fetchedAt: board.live.fetchedAt.toISOString() } }} />
      </section>

      <nav className="flex flex-wrap gap-1 border-b">
        {tab(undefined, "All", countFor())}
        {tab("FRONT", "Front Sales", countFor("FRONT"))}
        {tab("FREELANCE", "Freelance (Platform)", countFor("FREELANCE"))}
      </nav>

      {rows.length === 0 ? (
        <div className="mt-4"><EmptyState title="No sales here" description={canAdd && !monthLocked ? "Use “Add sale” to enter a sale in its billing currency." : undefined} /></div>
      ) : (
        <Card className="rounded-t-none py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead>
                <TableHead>Client</TableHead>
                <TableHead className="hidden md:table-cell">Work / task</TableHead>
                <TableHead className="hidden sm:table-cell">Delivery date</TableHead>
                <TableHead>Currency</TableHead>
                <TableHead className="text-right">Agreed amount</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Bank / platform fee</TableHead>
                {hasVat && <TableHead className="hidden text-right lg:table-cell">Tax / VAT</TableHead>}
                <TableHead className="text-right">Payout amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Amount (USD)</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((r) => {
                const payout = Math.round((r.received - r.fee - r.bankFee - r.vat - (r.receivedSet ? 0 : r.tax)) * 100) / 100;
                const mine = isAdmin || r.ownerEmployeeId === actor.employeeId;
                const m = (x: number) => formatMoney(x, r.receivedCurrency);
                return (
                  <TableRow key={r.id} className="align-top">
                    <TableCell className="whitespace-nowrap font-medium">
                      {seq.get(r.id)}
                      {r.milestoneId && <div className="text-[11px] font-normal text-muted-foreground">{r.milestoneId}</div>}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{r.client}</div>
                      {scope === "all" && salespersonLabel(r.ownerName, r.notes) && <div className="text-xs text-muted-foreground">{salespersonLabel(r.ownerName, r.notes)}</div>}
                    </TableCell>
                    <TableCell className="hidden min-w-36 max-w-56 whitespace-normal text-xs md:table-cell">
                      {r.website ? <span className="underline">{r.website}</span> : null}
                      {r.project && <div className={r.website ? "text-xs text-muted-foreground" : undefined}>{r.project}</div>}
                      {!r.website && !r.project && "—"}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{formatDate(d0(r.deliveryDate ?? r.saleDate))}</TableCell>
                    <TableCell>{r.currency}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMoney(r.gross, r.currency)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{m(r.received)}{r.receivedCurrency !== r.currency && <span className="block text-[11px] text-muted-foreground">{r.receivedCurrency}</span>}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{m(r.fee + r.bankFee)}</TableCell>
                    {hasVat && <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{m(r.tax + r.vat)}</TableCell>}
                    <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{m(payout)}</TableCell>
                    <TableCell><StatusBadge s={r.status} /></TableCell>
                    <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{formatUSD(r.netUsd)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {r.locked ? (
                        <Lock className="ml-auto size-3.5 text-muted-foreground" aria-label="Locked month" />
                      ) : (
                        options && mine && (
                          <>
                            <SaleFormDialog sale={editValues(r)} today={today} options={options} trigger="edit" />
                            <DeleteSaleButton id={r.id} label={`${r.client} · ${formatMoney(r.gross, r.currency)}`} />
                          </>
                        )
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
            <TableFooter>
              {(!dept || dept === "FRONT") && s.byDept.FRONT.count > 0 && (!status || status === "RECEIVED") && <SubtotalRow label="Front Sales — received" t={s.byDept.FRONT} span={span} />}
              {(!dept || dept === "FREELANCE") && s.byDept.FREELANCE.count > 0 && (!status || status === "RECEIVED") && <SubtotalRow label="Freelance — received" t={s.byDept.FREELANCE} span={span} />}
              {!dept && (!status || status === "RECEIVED") && <SubtotalRow label="Combined net revenue (received)" t={s.combined} span={span} />}
              {!dept && status !== "RECEIVED" && s.pipeline.count > 0 && <SubtotalRow label="Pipeline — to be confirmed / ongoing" t={s.pipeline} span={span} />}
            </TableFooter>
          </Table>
          {pages > 1 && (
            <div className="flex items-center justify-between gap-2 border-t px-4 py-3 text-sm">
              <span className="text-muted-foreground">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, rows.length)} of {rows.length} · Page {page} of {pages}
              </span>
              <div className="flex gap-2">
                {page > 1 ? (
                  <Button asChild variant="outline" size="sm"><Link href={q({ page: String(page - 1) })}><ChevronLeft className="size-4" /> Previous</Link></Button>
                ) : (
                  <Button variant="outline" size="sm" disabled><ChevronLeft className="size-4" /> Previous</Button>
                )}
                {page < pages ? (
                  <Button asChild variant="outline" size="sm"><Link href={q({ page: String(page + 1) })}>Next <ChevronRight className="size-4" /></Link></Button>
                ) : (
                  <Button variant="outline" size="sm" disabled>Next <ChevronRight className="size-4" /></Button>
                )}
              </div>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
