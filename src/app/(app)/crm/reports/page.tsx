import Link from "next/link";
import { Download } from "lucide-react";
import { requirePagePermission } from "@/server/auth/session";
import { assignableEmployees } from "@/server/services/crm";
import { salesReport } from "@/server/services/crm-reports";
import { AGE_BUCKETS } from "@/core/crm/crm";
import { formatMoney, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/common";
import { NativeSelect } from "@/components/form";
import { formatDate, formatUSD } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { PERIODS, periodRange } from "../period";
import { PrintButton } from "./print-button";

export const metadata = { title: "Sales reports" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
type Money = Record<SaleCurrency, number>;
const per = (m: Money) => {
  const parts = SALE_CURRENCIES.filter((c) => m[c] > 0).map((c) => formatMoney(m[c], c));
  return parts.length ? parts.join(" · ") : "—";
};

function GroupTable({ title, description, rows, label }: { title: string; description?: string; rows: { key: string; label: string; count: number; gross: Money; netUsd: number }[]; label: string }) {
  return (
    <Card className="gap-0 pb-0 break-inside-avoid">
      <CardHeader className="pb-3"><CardTitle className="text-base">{title}</CardTitle>{description && <CardDescription>{description}</CardDescription>}</CardHeader>
      {rows.length === 0 ? <CardContent className="pb-6 text-sm text-muted-foreground">No received sales in this period.</CardContent> : (
        <Table>
          <TableHeader><TableRow><TableHead>{label}</TableHead><TableHead className="text-right">Sales</TableHead><TableHead className="text-right">Gross (original)</TableHead><TableHead className="text-right">Net USD</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-medium">{r.label}</TableCell>
                <TableCell className="text-right tabular-nums">{r.count}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{per(r.gross)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatUSD(r.netUsd)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

export default async function CrmReportsPage({ searchParams }: { searchParams: Promise<{ period?: string; from?: string; to?: string; currency?: string; owner?: string; client?: string }> }) {
  const actor = await requirePagePermission("crm.report.read", "team");
  const sp = await searchParams;
  const today = toDateOnlyString(todayInPKT());
  const p = periodRange(sp.period ?? "year", today, sp.from, sp.to);
  const currency = SALE_CURRENCIES.find((c) => c === sp.currency);
  const clientQ = sp.client?.trim().slice(0, 80) || undefined;
  const [r, people] = await Promise.all([
    salesReport(actor, { from: p.from, to: p.to, currency, ownerId: sp.owner || undefined, clientQ }),
    assignableEmployees(actor, "crm.deal.manage").catch(() => []),
  ]);
  const qs = new URLSearchParams({ from: p.from, to: p.to, ...(currency ? { currency } : {}), ...(sp.owner ? { owner: sp.owner } : {}), ...(clientQ ? { client: clientQ } : {}) }).toString();

  return (
    <>
      <PageHeader
        title="Sales reports"
        description={`${formatDate(d0(p.from))} – ${formatDate(d0(p.to))}. Amounts stay in their billing currency (GBP, USD, EUR); “Net USD” is consolidated at the rate saved with each sale.`}
        actions={<><PrintButton /><Button asChild><a href={`/api/v1/reports/crm?${qs}`}><Download className="size-4" /> Excel</a></Button></>}
      />

      <div className="mb-6 flex flex-wrap items-end gap-2 print:hidden">
        {PERIODS.map((x) => (
          <Link key={x.key} href={`/crm/reports?period=${x.key}${currency ? `&currency=${currency}` : ""}`} className={cn("rounded-full border px-3 py-1 text-xs font-medium", p.key === x.key ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{x.label}</Link>
        ))}
        <form className="ml-auto flex flex-wrap items-end gap-2" role="search">
          <label className="grid gap-1 text-xs text-muted-foreground">From<input type="date" name="from" defaultValue={p.from} className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground" /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">To<input type="date" name="to" defaultValue={p.to} className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground" /></label>
          <NativeSelect name="currency" defaultValue={currency ?? ""} className="h-8 w-28" aria-label="Currency"><option value="">All currencies</option>{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</NativeSelect>
          {people.length > 1 && <NativeSelect name="owner" defaultValue={sp.owner ?? ""} className="h-8 w-40" aria-label="Salesperson"><option value="">All salespeople</option>{people.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</NativeSelect>}
          <input name="client" defaultValue={clientQ} placeholder="Client" className="h-8 w-32 rounded-md border bg-transparent px-2 text-sm" aria-label="Client" />
          <Button type="submit" variant="secondary" size="sm">Apply</Button>
        </form>
      </div>

      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Revenue received</div><div className="text-xl font-semibold">{formatUSD(r.revenue.totalUsd)}</div><div className="text-xs text-muted-foreground">{per(r.revenue.total)} · {r.revenue.count} sales</div></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Deals won / lost</div><div className="text-xl font-semibold">{r.deals.won} / {r.deals.lost}</div><div className="text-xs text-muted-foreground">Won {per(r.deals.wonValue)}</div></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Conversion</div><div className="text-xl font-semibold">{r.deals.conversion.winRate ?? "—"}% win rate</div><div className="text-xs text-muted-foreground">Lead → deal {r.deals.conversion.leadToDeal ?? "—"}% of {r.deals.leads} leads</div></CardContent></Card>
        {r.receivables ? (
          <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Outstanding today</div><div className="text-xl font-semibold">{per(r.receivables.outstanding)}</div><div className="text-xs text-muted-foreground">Collected in period: {per(r.receivables.collected)}</div></CardContent></Card>
        ) : <div />}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <GroupTable title="Revenue by month" rows={r.revenue.byMonth} label="Month" />
        <div className="grid content-start gap-6">
          <GroupTable title="By quarter" rows={r.revenue.byQuarter} label="Quarter" />
          <GroupTable title="By year" rows={r.revenue.byYear} label="Year" />
        </div>
        <GroupTable title="Revenue by client" rows={r.revenue.byClient} label="Client" />
        <GroupTable title="Revenue by salesperson" rows={r.revenue.byPerson} label="Salesperson" />
        <GroupTable title="Revenue by project" description="Invoice payments on project invoices." rows={r.revenue.byProject} label="Project" />

        <Card className="gap-0 pb-0 break-inside-avoid">
          <CardHeader className="pb-3"><CardTitle className="text-base">Deals won & lost</CardTitle><CardDescription>{r.deals.reasons.length ? `Top loss reasons: ${r.deals.reasons.slice(0, 3).map((x) => `${x.reason} (${x.count})`).join(" · ")}` : "Closed in the period."}</CardDescription></CardHeader>
          {r.deals.list.length === 0 ? <CardContent className="pb-6 text-sm text-muted-foreground">No deals closed in this period.</CardContent> : (
            <Table>
              <TableHeader><TableRow><TableHead>Deal</TableHead><TableHead className="hidden sm:table-cell">Owner</TableHead><TableHead>Result</TableHead><TableHead className="text-right">Value</TableHead></TableRow></TableHeader>
              <TableBody>
                {r.deals.list.map((d) => (
                  <TableRow key={d.code}>
                    <TableCell><div className="font-medium">{d.title}</div><div className="text-xs text-muted-foreground">{d.code} · {d.client} · {formatDate(d0(d.date))}{d.lostReason ? ` · ${d.lostReason}` : ""}</div></TableCell>
                    <TableCell className="hidden sm:table-cell">{d.owner || "—"}</TableCell>
                    <TableCell className={d.stage === "WON" ? "text-emerald-600" : "text-red-600"}>{d.stage === "WON" ? "Won" : "Lost"}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(d.value, d.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        {r.receivables && (
          <Card className="gap-0 pb-0 break-inside-avoid lg:col-span-2">
            <CardHeader className="pb-3"><CardTitle className="text-base">Aged receivables (today)</CardTitle><CardDescription>Unpaid balances by days past the due date.</CardDescription></CardHeader>
            <Table>
              <TableHeader><TableRow><TableHead>Age</TableHead>{SALE_CURRENCIES.map((c) => <TableHead key={c} className="text-right">{c}</TableHead>)}</TableRow></TableHeader>
              <TableBody>
                {AGE_BUCKETS.map((b) => (
                  <TableRow key={b}><TableCell className={cn("font-medium", b === "90+ days" && "text-red-600")}>{b}</TableCell>{SALE_CURRENCIES.map((c) => <TableCell key={c} className="text-right tabular-nums">{r.receivables!.aged[b][c] ? formatMoney(r.receivables!.aged[b][c], c) : "—"}</TableCell>)}</TableRow>
                ))}
              </TableBody>
            </Table>
            {r.receivables.list.length > 0 && (
              <Table>
                <TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Client</TableHead><TableHead className="hidden sm:table-cell">Due</TableHead><TableHead className="hidden sm:table-cell">Age</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
                <TableBody>
                  {r.receivables.list.map((i) => (
                    <TableRow key={i.number}><TableCell className="font-medium">{i.number}</TableCell><TableCell>{i.client}</TableCell><TableCell className="hidden sm:table-cell">{formatDate(d0(i.dueDate))}</TableCell><TableCell className="hidden sm:table-cell">{i.bucket}</TableCell><TableCell className="text-right tabular-nums">{formatMoney(i.balance, i.currency)}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        )}

        <Card className="gap-0 pb-0 break-inside-avoid lg:col-span-2">
          <CardHeader className="pb-3"><CardTitle className="text-base">Forecast</CardTitle><CardDescription>Open deals by expected close month; weighted = value × win probability.</CardDescription></CardHeader>
          {r.forecast.length === 0 ? <CardContent className="pb-6 text-sm text-muted-foreground">No open deals.</CardContent> : (
            <Table>
              <TableHeader><TableRow><TableHead>Month</TableHead><TableHead className="text-right">Deals</TableHead><TableHead className="text-right">Value</TableHead><TableHead className="text-right">Weighted</TableHead></TableRow></TableHeader>
              <TableBody>
                {r.forecast.map((f) => (
                  <TableRow key={f.month}>
                    <TableCell className="font-medium">{f.month === "No date" ? "No expected date" : new Date(`${f.month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.count}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{per(f.value)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{per(f.weighted)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
