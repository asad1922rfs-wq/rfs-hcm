import Link from "next/link";
import { Building2, Download, Globe2, Landmark, TrendingUp } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { db } from "@/server/db";
import { listSales, summarise, type SaleRow, type SalesTotals } from "@/server/services/sales-tracking";
import { CURRENCY_SYMBOL, formatMoney, SALES_DEPARTMENT_LABEL, SALES_DEPARTMENTS, type SalesDepartment } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader, StatCard } from "@/components/common";
import { NativeSelect } from "@/components/form";
import { formatDate, formatUSD } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { DeleteSaleButton, SaleFormDialog } from "./sales-client";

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

function DeptBadge({ d }: { d: SalesDepartment }) {
  return <Badge variant="outline" className={cn("whitespace-nowrap", d === "SUHEB" ? "border-orange-400/50 text-orange-600 dark:text-orange-400" : "border-teal-400/50 text-teal-700 dark:text-teal-400")}>{SALES_DEPARTMENT_LABEL[d]}</Badge>;
}

function SubtotalRow({ label, t, span }: { label: string; t: SalesTotals; span: number }) {
  return (
    <TableRow>
      <TableCell colSpan={span} className="font-medium">{label} <span className="text-xs font-normal text-muted-foreground">({t.count} {t.count === 1 ? "entry" : "entries"})</span></TableCell>
      <TableCell className="hidden text-right tabular-nums md:table-cell">{formatUSD(t.grossUsd)}</TableCell>
      <TableCell className="hidden text-right tabular-nums lg:table-cell">{formatUSD(t.taxUsd + t.vatUsd + t.feeUsd)}</TableCell>
      <TableCell className="text-right font-semibold tabular-nums">{formatUSD(t.netUsd)}</TableCell>
      <TableCell />
    </TableRow>
  );
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ month?: string; from?: string; to?: string; dept?: string }> }) {
  const actor = await requirePagePermission("sales.read", "all");
  const canManage = can(actor, "sales.manage", "all");
  const sp = await searchParams;
  const today = toDateOnlyString(todayInPKT());
  const thisMonth = today.slice(0, 7);

  // A month (default: this one), or a custom from–to range.
  const custom = !!(sp.from && sp.to && ISO.test(sp.from) && ISO.test(sp.to) && sp.from <= sp.to);
  const month = !custom && sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : thisMonth;
  const from = custom ? sp.from! : `${month}-01`;
  const to = custom ? sp.to! : monthEnd(month);
  const dept = SALES_DEPARTMENTS.find((d) => d === sp.dept);

  const [all, platformRows] = await Promise.all([
    listSales(actor, { from, to }),
    canManage ? db.saleEntry.findMany({ where: { platform: { not: null } }, distinct: ["platform"], select: { platform: true }, take: 50 }) : [],
  ]);
  const rows = dept ? all.filter((r) => r.department === dept) : all;
  const s = summarise(all);
  const platforms = platformRows.map((p) => p.platform!).filter(Boolean).sort();
  const deductions = (t: SalesTotals) => t.taxUsd + t.vatUsd + t.feeUsd;
  const exportHref = `/api/v1/reports/sales?from=${from}&to=${to}`;

  const q = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const base = custom ? { from, to } : { month };
    for (const [k, v] of Object.entries({ ...base, dept, ...extra })) if (v) p.set(k, v);
    return `/sales?${p.toString()}`;
  };
  const tab = (key: SalesDepartment | undefined, label: string, t: SalesTotals) => (
    <Link
      key={key ?? "all"}
      href={q({ dept: key ?? "" })}
      aria-current={dept === key ? "page" : undefined}
      className={cn("-mb-px rounded-t-md border border-b-0 px-4 py-2 text-xs font-semibold uppercase tracking-wide", dept === key ? "border-border bg-card text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
    >
      {label} <span className="ml-1 font-normal normal-case text-muted-foreground">{t.count}</span>
    </Link>
  );

  const editValues = (r: SaleRow) => ({
    id: r.id, saleDate: r.saleDate, department: r.department, client: r.client, platform: r.platform, currency: r.currency,
    gross: r.gross, tax: r.tax, vat: r.vat, fee: r.fee, rate: r.rate, fxSource: r.fxSource, notes: r.notes,
  });

  return (
    <>
      <PageHeader
        title="Sales"
        description="Daily sales for Suheb and Freelance (Platform), entered in GBP, EUR or USD. Each entry keeps the live USD rate from when it was saved; all totals are in USD."
        actions={
          <>
            <Button asChild variant="outline"><a href={exportHref}><Download className="size-4" /> Export report (.xlsx)</a></Button>
            {canManage && <SaleFormDialog today={today} platforms={platforms} />}
          </>
        }
      />

      <Card className="mb-6 py-4">
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1">
            <Button asChild variant="outline" size="sm"><Link href={`/sales?month=${shiftMonth(custom ? from.slice(0, 7) : month, -1)}${dept ? `&dept=${dept}` : ""}`} aria-label="Previous month">‹</Link></Button>
            <span className="min-w-36 text-center text-sm font-medium">{custom ? `${formatDate(d0(from))} – ${formatDate(d0(to))}` : monthLabel(month)}</span>
            <Button asChild variant="outline" size="sm"><Link href={`/sales?month=${shiftMonth(custom ? from.slice(0, 7) : month, 1)}${dept ? `&dept=${dept}` : ""}`} aria-label="Next month">›</Link></Button>
          </div>
          <form className="flex flex-wrap items-end gap-2" role="search">
            <label className="grid gap-1 text-xs text-muted-foreground">From<input type="date" name="from" defaultValue={from} className="h-9 rounded-md border bg-transparent px-3 text-sm text-foreground" /></label>
            <label className="grid gap-1 text-xs text-muted-foreground">To<input type="date" name="to" defaultValue={to} className="h-9 rounded-md border bg-transparent px-3 text-sm text-foreground" /></label>
            <NativeSelect name="dept" defaultValue={dept ?? ""} className="w-48" aria-label="Department">
              <option value="">Both departments</option>
              {SALES_DEPARTMENTS.map((d) => <option key={d} value={d}>{SALES_DEPARTMENT_LABEL[d]}</option>)}
            </NativeSelect>
            <Button type="submit" variant="secondary">Show</Button>
          </form>
          {(custom || month !== thisMonth) && <Link href="/sales" className="text-sm text-muted-foreground underline">This month</Link>}
        </CardContent>
      </Card>

      <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Suheb · net" value={formatUSD(s.byDept.SUHEB.netUsd)} hint={`${s.byDept.SUHEB.count} entries · gross ${formatUSD(s.byDept.SUHEB.grossUsd)}`} icon={Building2} tone="warning" />
        <StatCard label="Freelance (Platform) · net" value={formatUSD(s.byDept.FREELANCE.netUsd)} hint={`${s.byDept.FREELANCE.count} entries · gross ${formatUSD(s.byDept.FREELANCE.grossUsd)}`} icon={Globe2} tone="info" />
        <StatCard label="Combined net revenue" value={formatUSD(s.combined.netUsd)} hint={`${s.combined.count} entries · gross ${formatUSD(s.combined.grossUsd)}`} icon={TrendingUp} tone="success" />
        <StatCard
          label="Tax + VAT + fees"
          value={formatUSD(deductions(s.combined))}
          hint={`Tax ${formatUSD(s.combined.taxUsd)} · VAT ${formatUSD(s.combined.vatUsd)} · fees ${formatUSD(s.combined.feeUsd)}`}
          icon={Landmark}
          tone="danger"
        />
      </section>

      <nav className="mb-0 flex flex-wrap gap-1 border-b">
        {tab(undefined, "All", s.combined)}
        {tab("SUHEB", "Suheb", s.byDept.SUHEB)}
        {tab("FREELANCE", "Freelance (Platform)", s.byDept.FREELANCE)}
      </nav>

      {rows.length === 0 ? (
        <div className="mt-4"><EmptyState title="No sales in this period" description={canManage ? "Use “Add sale” to enter a day's sale in its billing currency." : undefined} /></div>
      ) : (
        <Card className="rounded-t-none py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Client / Project</TableHead>
                <TableHead className="hidden sm:table-cell">Department</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Rate</TableHead>
                <TableHead className="hidden text-right md:table-cell">Gross (USD)</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Tax / VAT / fees</TableHead>
                <TableHead className="text-right">Net (USD)</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className="align-top">
                  <TableCell className="whitespace-nowrap">{formatDate(d0(r.saleDate))}</TableCell>
                  <TableCell>
                    <div className="font-medium">{r.client}</div>
                    <div className="text-xs text-muted-foreground">
                      {[r.platform, r.notes].filter(Boolean).join(" · ")}
                      <span className="sm:hidden">{r.platform || r.notes ? " · " : ""}{SALES_DEPARTMENT_LABEL[r.department]}</span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell"><DeptBadge d={r.department} /></TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMoney(r.gross, r.currency)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground lg:table-cell" title={r.fxFetchedAt ? `Fetched ${r.fxFetchedAt.toISOString()}` : undefined}>
                    {r.currency === "USD" ? "—" : <>{r.rate.toFixed(4)}<span className="block">{r.fxSource === "MANUAL" ? "manual" : "live"}</span></>}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{formatUSD(r.grossUsd)}</TableCell>
                  <TableCell className="hidden text-right text-xs tabular-nums text-muted-foreground lg:table-cell">
                    {r.tax + r.vat + r.fee > 0 ? (
                      <>
                        {CURRENCY_SYMBOL[r.currency]}{r.tax.toFixed(2)} / {CURRENCY_SYMBOL[r.currency]}{r.vat.toFixed(2)} / {CURRENCY_SYMBOL[r.currency]}{r.fee.toFixed(2)}
                        <span className="block">−{formatUSD(r.taxUsd + r.vatUsd + r.feeUsd)}</span>
                      </>
                    ) : "—"}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatUSD(r.netUsd)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {canManage && (
                      <>
                        <SaleFormDialog sale={editValues(r)} today={today} platforms={platforms} trigger="edit" />
                        <DeleteSaleButton id={r.id} label={`${r.client} · ${formatMoney(r.gross, r.currency)}`} />
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              {(!dept || dept === "SUHEB") && s.byDept.SUHEB.count > 0 && <SubtotalRow label="Suheb USD subtotal" t={s.byDept.SUHEB} span={5} />}
              {(!dept || dept === "FREELANCE") && s.byDept.FREELANCE.count > 0 && <SubtotalRow label="Freelance USD subtotal" t={s.byDept.FREELANCE} span={5} />}
              {!dept && <SubtotalRow label="Combined net revenue" t={s.combined} span={5} />}
            </TableFooter>
          </Table>
        </Card>
      )}

      {all.length > 0 && (
        <Card className="mt-6">
          <CardHeader><CardTitle className="text-base">By billing currency</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-3">
            {s.byCurrency.map((c) => (
              <div key={c.currency} className="rounded-md border px-3 py-2">
                <div className="text-xs font-semibold uppercase text-muted-foreground">{c.currency} ({CURRENCY_SYMBOL[c.currency]}) · {c.count} entries</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">{formatMoney(c.gross, c.currency)}</div>
                <div className="text-xs text-muted-foreground">Net {formatUSD(c.netUsd)}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}
