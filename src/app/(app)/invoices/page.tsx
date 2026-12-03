import Link from "next/link";
import { AlertTriangle, Plus, Receipt, Wallet } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { invoiceSettings, invoiceStats, listInvoices, type InvoiceListFilter } from "@/server/services/invoices";
import { displayStatus } from "@/core/invoices/calc";
import { formatMoney, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader, StatCard } from "@/components/common";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { InvoiceStatusBadge } from "./status";

export const metadata = { title: "Invoices" };

const VIEWS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "outstanding", label: "Outstanding" },
  { key: "overdue", label: "Overdue" },
  { key: "paid", label: "Paid" },
  { key: "cancelled", label: "Cancelled" },
] as const;

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
/** "£1,200.00 · $300.00" — amounts in different currencies are never added together. */
const perCurrency = (by: Record<SaleCurrency, number>) => {
  const parts = SALE_CURRENCIES.filter((c) => by[c] > 0).map((c) => formatMoney(by[c], c));
  return parts.length ? parts.join(" · ") : "—";
};

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const actor = await requirePagePermission("invoice.read", "self");
  const canManage = can(actor, "invoice.manage", "self");
  const sp = await searchParams;
  const view = (VIEWS.find((v) => v.key === sp.view)?.key ?? "all") as NonNullable<InvoiceListFilter["view"]>;
  const q = sp.q?.trim().slice(0, 80) || undefined;
  const today = toDateOnlyString(todayInPKT());
  const [rows, stats, settings] = await Promise.all([listInvoices(actor, { view, q }), invoiceStats(actor), invoiceSettings()]);

  return (
    <>
      <PageHeader
        title="Invoices"
        description="Branded invoices in GBP, USD or EUR. Issuing gives the next number and freezes the invoice; payments recorded here also appear on the Sales page."
        actions={canManage && <Button asChild><Link href="/invoices/new"><Plus className="size-4" /> New invoice</Link></Button>}
      />

      {!settings.saved && can(actor, "invoice.settings", "all") && (
        <div className="mb-6 rounded-md border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm">
          Before issuing, check the company and bank details in <Link href="/settings/invoicing" className="font-medium underline">Invoice settings</Link> and save them once.
        </div>
      )}

      <section className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Outstanding" value={perCurrency(stats.outstanding)} hint={`${stats.openCount} open invoice${stats.openCount === 1 ? "" : "s"}`} icon={Receipt} tone="info" />
        <StatCard label="Overdue" value={perCurrency(stats.overdue)} hint={`${stats.overdueCount} past the due date`} icon={AlertTriangle} tone={stats.overdueCount ? "danger" : "default"} />
        <StatCard label="Collected · last 30 days" value={perCurrency(stats.collected)} hint="Payments recorded" icon={Wallet} tone="success" />
      </section>

      <div className="flex flex-wrap items-end justify-between gap-3 border-b">
        <nav className="flex flex-wrap gap-1">
          {VIEWS.map((v) => (
            <Link
              key={v.key}
              href={`/invoices?view=${v.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              aria-current={view === v.key ? "page" : undefined}
              className={cn("-mb-px rounded-t-md border border-b-0 px-4 py-2 text-xs font-semibold uppercase tracking-wide", view === v.key ? "border-border bg-card text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
            >
              {v.label}
            </Link>
          ))}
        </nav>
        <form className="mb-2 flex gap-2" role="search">
          <input type="hidden" name="view" value={view} />
          <input name="q" defaultValue={q} placeholder="Number or client" className="h-9 w-48 rounded-md border bg-transparent px-3 text-sm" aria-label="Search invoices" />
          <Button type="submit" variant="secondary" size="sm" className="h-9">Search</Button>
        </form>
      </div>

      {rows.length === 0 ? (
        <div className="mt-4"><EmptyState title="No invoices here" description={canManage ? "Use “New invoice” to create a draft." : undefined} /></div>
      ) : (
        <Card className="rounded-t-none py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Client</TableHead>
                <TableHead className="hidden sm:table-cell">Date</TableHead>
                <TableHead className="hidden md:table-cell">Due</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const st = displayStatus(r.status, r.dueDate, today, r.total, r.paid);
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium"><Link href={`/invoices/${r.id}`} className="hover:underline">{r.number ?? "Draft"}</Link></TableCell>
                    <TableCell>
                      <Link href={`/clients/${r.client.id}`} className="hover:underline">{r.client.name}</Link>
                      {r.salesperson && <span className="block text-xs text-muted-foreground">{r.salesperson}</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{formatDate(d0(r.issueDate))}</TableCell>
                    <TableCell className={cn("hidden whitespace-nowrap md:table-cell", st === "OVERDUE" && "font-medium text-destructive")}>{formatDate(d0(r.dueDate))}</TableCell>
                    <TableCell><InvoiceStatusBadge status={st} sent={!!r.sentAt} /></TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMoney(r.total, r.currency)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{r.status === "CANCELLED" || r.status === "DRAFT" ? "—" : formatMoney(r.balance, r.currency)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}
