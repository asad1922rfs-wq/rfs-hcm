import Link from "next/link";
import { BadgeCheck, Briefcase, FolderKanban, Handshake, Receipt, Target, TrendingUp, UserPlus } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { crmDashboard, monthlyRevenue } from "@/server/services/crm";
import { DEAL_STAGE_LABEL } from "@/core/crm/crm";
import { formatMoney, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/common";
import { formatDate, formatUSD } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { CountBars, CurrencyDonut, MonthlyRevenueChart, PersonChart } from "./crm-charts";
import { PERIODS, periodRange } from "./period";

export const metadata = { title: "CRM" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const perCurrency = (m: Record<SaleCurrency, number>) => {
  const parts = SALE_CURRENCIES.filter((c) => m[c] > 0).map((c) => formatMoney(m[c], c));
  return parts.length ? parts.join(" · ") : "—";
};

export default async function CrmDashboardPage({ searchParams }: { searchParams: Promise<{ period?: string; from?: string; to?: string }> }) {
  const actor = await requirePagePermission("crm.report.read", "team");
  const sp = await searchParams;
  const today = toDateOnlyString(todayInPKT());
  const p = periodRange(sp.period, today, sp.from, sp.to);
  const [d, months] = await Promise.all([crmDashboard(actor, p.from, p.to), monthlyRevenue(actor, 12)]);

  return (
    <>
      <PageHeader
        title="CRM dashboard"
        description={`Leads, pipeline, revenue and invoices · ${formatDate(d0(p.from))} – ${formatDate(d0(p.to))}. Revenue is received sales (manual and invoice payments) in net USD at the rates saved with each sale.`}
        actions={<Button asChild variant="outline"><Link href={`/crm/reports?from=${p.from}&to=${p.to}`}>Reports</Link></Button>}
      />

      <div className="mb-6 flex flex-wrap items-end gap-2">
        {PERIODS.map((x) => (
          <Link key={x.key} href={`/crm?period=${x.key}`} className={cn("rounded-full border px-3 py-1 text-xs font-medium", p.key === x.key ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{x.label}</Link>
        ))}
        <form className="ml-auto flex items-end gap-2" role="search">
          <label className="grid gap-1 text-xs text-muted-foreground">From<input type="date" name="from" defaultValue={p.from} className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground" /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">To<input type="date" name="to" defaultValue={p.to} className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground" /></label>
          <Button type="submit" variant="secondary" size="sm">Show</Button>
        </form>
      </div>

      <section className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Leads (new in period)" value={String(d.leads.total)} hint={`${d.leads.new} still new · ${d.leads.qualified} qualified · ${d.leads.converted} converted`} icon={UserPlus} tone="info" />
        <StatCard label="Active deals" value={String(d.deals.active)} hint={d.deals.byStage.map((s) => `${s.count} ${DEAL_STAGE_LABEL[s.stage].toLowerCase()}`).join(" · ")} icon={Handshake} tone="default" />
        <StatCard label="Won / lost (period)" value={`${d.deals.won} / ${d.deals.lost}`} hint={`Win rate ${d.conversion.winRate ?? "—"}% · lead → deal ${d.conversion.leadToDeal ?? "—"}%`} icon={BadgeCheck} tone="success" />
        <StatCard label="Revenue received (period)" value={formatUSD(d.revenueUsd)} hint={perCurrency(d.revenueGross)} icon={TrendingUp} tone="success" />
      </section>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Pipeline value (open)" value={perCurrency(d.pipeline)} hint={`Weighted: ${perCurrency(d.weightedPipe)}`} icon={Target} tone="warning" />
        <StatCard label="Won value (period)" value={perCurrency(d.wonValue)} icon={Briefcase} tone="success" />
        <StatCard label="Projects" value={`${d.projects.active} active`} hint={`${d.projects.total} in total`} icon={FolderKanban} tone="info" />
        {d.invoices ? (
          <StatCard label="Invoices" value={perCurrency(d.invoices.outstanding)} hint={`${d.invoices.pending} unpaid · ${d.invoices.overdue} overdue · ${d.invoices.paid} paid in period`} icon={Receipt} tone={d.invoices.overdue ? "danger" : "default"} />
        ) : <div />}
      </section>

      <section className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Monthly revenue</CardTitle><CardDescription>Received sales, last 12 months, net USD.</CardDescription></CardHeader>
          <CardContent><MonthlyRevenueChart data={months} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Revenue by currency</CardTitle><CardDescription>Period, net USD per billing currency.</CardDescription></CardHeader>
          <CardContent><CurrencyDonut data={SALE_CURRENCIES.map((c) => ({ name: `${c} sales`, value: d.revenueUsdByCurrency[c] }))} /></CardContent>
        </Card>
      </section>

      <section className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-base">Leads by source</CardTitle><CardDescription>New leads in the period.</CardDescription></CardHeader>
          <CardContent><CountBars data={d.bySource} nameKey="source" label="Leads" /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Open deals by stage</CardTitle></CardHeader>
          <CardContent><CountBars data={d.deals.byStage.map((s) => ({ stage: DEAL_STAGE_LABEL[s.stage], count: s.count }))} nameKey="stage" label="Deals" /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Performance by salesperson</CardTitle><CardDescription>Net revenue (period){can(actor, "crm.report.read", "all") ? "" : " · your team"}.</CardDescription></CardHeader>
          <CardContent>
            <PersonChart data={d.byPerson} />
            {d.byPerson.some((x) => x.won) && <p className="mt-2 text-xs text-muted-foreground">Deals won: {d.byPerson.filter((x) => x.won).map((x) => `${x.name} ${x.won}`).join(" · ")}</p>}
          </CardContent>
        </Card>
      </section>
    </>
  );
}
