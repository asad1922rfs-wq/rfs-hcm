import Link from "next/link";
import { Plus } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { getClient, invoiceSalespeople, listInvoices } from "@/server/services/invoices";
import { balanceOf, displayStatus } from "@/core/invoices/calc";
import { formatMoney, round2, SALES_DEPARTMENT_LABEL, type SaleCurrency } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader } from "@/components/common";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { ArchiveClientButton, ClientFormDialog } from "../../invoices/invoice-client";
import { InvoiceStatusBadge } from "../../invoices/status";

export const metadata = { title: "Client" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("client.read", "self");
  const c = await getClient(actor, (await params).id);
  const canManage = can(actor, "client.manage", "self");
  const canInvoice = can(actor, "invoice.manage", "self");
  const canSeeInvoices = can(actor, "invoice.read", "self");
  const [invoices, people] = await Promise.all([canSeeInvoices ? listInvoices(actor, { clientId: c.id }) : [], canManage ? invoiceSalespeople() : []]);
  const today = toDateOnlyString(todayInPKT());

  // Billed / paid / outstanding per currency (never added across currencies).
  const per = new Map<SaleCurrency, { billed: number; paid: number }>();
  for (const i of invoices) {
    if (i.status === "DRAFT" || i.status === "CANCELLED") continue;
    const t = per.get(i.currency) ?? { billed: 0, paid: 0 };
    per.set(i.currency, { billed: round2(t.billed + i.total), paid: round2(t.paid + i.paid) });
  }

  return (
    <>
      <PageHeader
        title={c.name}
        description={[c.contactName, c.email, c.phone].filter(Boolean).join(" · ") || "Client"}
        actions={
          <>
            {canManage && <ClientFormDialog client={c} people={people} trigger="edit" />}
            {canManage && <ArchiveClientButton id={c.id} archived={!!c.archivedAt} />}
            {canInvoice && !c.archivedAt && <Button asChild size="sm"><Link href={`/invoices/new?client=${c.id}`}><Plus className="size-4" /> New invoice</Link></Button>}
          </>
        }
      />

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-base">Billing details</CardTitle></CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {c.address && <p className="whitespace-pre-line">{c.address}</p>}
            {c.country && <p>{c.country}</p>}
            {c.taxNumber && <p className="text-muted-foreground">VAT / tax no. {c.taxNumber}</p>}
            <p className="text-muted-foreground">Bills in {c.currency} · {c.paymentTermsDays ? `due in ${c.paymentTermsDays} days` : "due on the invoice date"}</p>
            <p className="text-muted-foreground">{SALES_DEPARTMENT_LABEL[c.department]}{c.owner ? ` · ${c.owner.fullName}` : ""}</p>
            {c.notes && <p className="rounded-md bg-muted/50 px-2 py-1.5 text-xs">{c.notes}</p>}
            {c.archivedAt && <p className="text-xs font-medium text-amber-600">Archived</p>}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Account</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-3">
            {per.size === 0 ? <p className="text-sm text-muted-foreground sm:col-span-3">No issued invoices yet.</p> : [...per.entries()].map(([cur, t]) => (
              <div key={cur} className="rounded-md border px-3 py-2 text-sm">
                <div className="text-xs font-semibold uppercase text-muted-foreground">{cur}</div>
                <div className="mt-1 flex justify-between"><span className="text-muted-foreground">Billed</span><span className="tabular-nums">{formatMoney(t.billed, cur)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Paid</span><span className="tabular-nums">{formatMoney(t.paid, cur)}</span></div>
                <div className="flex justify-between font-semibold"><span>Outstanding</span><span className="tabular-nums">{formatMoney(balanceOf(t.billed, t.paid), cur)}</span></div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {canSeeInvoices && (invoices.length === 0 ? <EmptyState title="No invoices for this client yet" /> : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="hidden sm:table-cell">Due</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="font-medium"><Link href={`/invoices/${i.id}`} className="hover:underline">{i.number ?? "Draft"}</Link></TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(d0(i.issueDate))}</TableCell>
                  <TableCell className="hidden whitespace-nowrap sm:table-cell">{formatDate(d0(i.dueDate))}</TableCell>
                  <TableCell><InvoiceStatusBadge status={displayStatus(i.status, i.dueDate, today, i.total, i.paid)} sent={!!i.sentAt} /></TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(i.total, i.currency)}</TableCell>
                  <TableCell className="text-right tabular-nums">{i.status === "DRAFT" || i.status === "CANCELLED" ? "—" : formatMoney(i.balance, i.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ))}
    </>
  );
}
