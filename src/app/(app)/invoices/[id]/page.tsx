import Link from "next/link";
import { Download, ExternalLink } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { companyOptions } from "@/server/services/invoice-companies";
import { clientOptions, getInvoice, invoiceSalespeople, invoiceSettings, PAYMENT_METHODS, type InvoiceSnapshot } from "@/server/services/invoices";
import { balanceOf, displayStatus } from "@/core/invoices/calc";
import { formatMoney, SALES_DEPARTMENT_LABEL } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/common";
import { formatDate, formatDateTime } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { InvoiceActions, InvoiceEditor, RecordPaymentDialog, ReversePaymentButton } from "../invoice-client";
import { InvoiceStatusBadge } from "../status";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("invoice.read", "self");
  const inv = await getInvoice(actor, (await params).id);
  const canManage = can(actor, "invoice.manage", "self");
  const canPay = can(actor, "payment.record", "all");
  const today = toDateOnlyString(todayInPKT());
  const n = (v: unknown) => Number(v);
  const total = n(inv.total);
  const paid = n(inv.amountPaid);
  const balance = balanceOf(total, paid);
  const st = displayStatus(inv.status, toDateOnlyString(inv.dueDate), today, total, paid);
  const m = (x: number) => formatMoney(x, inv.currency);
  const snap = inv.snapshot as unknown as InvoiceSnapshot | null;
  const pdf = `/api/v1/invoices/${inv.id}/pdf`;
  const activePayments = inv.payments.filter((p) => !p.reversedAt);
  const name = (id: string | null) => (id ? (inv.userNames[id] ?? "—") : "—");

  const isDraft = inv.status === "DRAFT";
  const [clients, people, settings, companies] = isDraft && canManage ? await Promise.all([clientOptions(actor), invoiceSalespeople(), invoiceSettings(), companyOptions()]) : [[], [], null, []];
  const co = companies.find((c) => c.id === inv.companyId) ?? companies[0];

  return (
    <>
      <PageHeader
        title={inv.number ? `Invoice ${inv.number}` : "Draft invoice"}
        description={`${inv.client.name} · ${m(total)}${inv.issuedAt ? ` · issued ${formatDateTime(inv.issuedAt)} by ${name(inv.issuedById)}` : ""}`}
        actions={
          <>
            <Button asChild variant="outline"><a href={pdf} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> {isDraft ? "Preview PDF" : "View PDF"}</a></Button>
            <Button asChild variant="outline"><a href={`${pdf}?download=1`}><Download className="size-4" /> Download</a></Button>
          </>
        }
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-sm">
          <InvoiceStatusBadge status={st} sent={!!inv.sentAt} />
          {inv.status === "CANCELLED" && inv.cancelReason && <span className="text-muted-foreground">Cancelled: {inv.cancelReason}</span>}
          <Link href="/invoices" className="text-muted-foreground underline">All invoices</Link>
        </div>
        <div className="flex flex-wrap gap-2">
          {canPay && (inv.status === "ISSUED" || inv.status === "PARTIALLY_PAID") && <RecordPaymentDialog invoiceId={inv.id} balance={balance} currency={inv.currency} today={today} methods={PAYMENT_METHODS} />}
          {canManage && <InvoiceActions id={inv.id} status={inv.status} number={inv.number} sent={!!inv.sentAt} total={total} currency={inv.currency} hasPayments={activePayments.length > 0} />}
        </div>
      </div>

      {isDraft && canManage && settings ? (
        <Card>
          <CardContent>
            <InvoiceEditor
              clients={clients}
              people={people}
              companies={companies}
              defaultTaxRate={co?.defaultTaxRate ?? settings.defaultTaxRate}
              defaultTermsDays={co?.defaultTermsDays ?? settings.defaultTermsDays}
              draft={{
                id: inv.id, clientId: inv.clientId, currency: inv.currency, issueDate: toDateOnlyString(inv.issueDate), dueDate: toDateOnlyString(inv.dueDate),
                department: inv.department, salespersonId: inv.salespersonId, comments: inv.comments ?? "", companyId: inv.companyId, bankId: inv.bankId,
                lines: inv.lines.map((l) => ({ title: l.title, description: l.description, quantity: n(l.quantity), unitPrice: n(l.unitPrice), taxRate: n(l.taxRate) })),
              }}
            />
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Products &amp; services</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">VAT</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {inv.lines.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>
                      <div className="font-medium">{l.title}</div>
                      {l.description && <div className="text-xs text-muted-foreground">{l.description}</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{n(l.quantity)}</TableCell>
                    <TableCell className="text-right tabular-nums">{m(n(l.unitPrice))}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{n(l.taxRate)}%</TableCell>
                    <TableCell className="text-right tabular-nums">{m(n(l.amount))}</TableCell>
                  </TableRow>
                ))}
                <TableRow><TableCell colSpan={4} className="text-right text-muted-foreground">Subtotal</TableCell><TableCell className="text-right tabular-nums">{m(n(inv.subtotal))}</TableCell></TableRow>
                <TableRow><TableCell colSpan={4} className="text-right text-muted-foreground">VAT</TableCell><TableCell className="text-right tabular-nums">{m(n(inv.taxTotal))}</TableCell></TableRow>
                <TableRow><TableCell colSpan={4} className="text-right font-semibold">Total</TableCell><TableCell className="text-right font-semibold tabular-nums">{m(total)}</TableCell></TableRow>
                {paid > 0 && <TableRow><TableCell colSpan={4} className="text-right text-muted-foreground">Paid</TableCell><TableCell className="text-right tabular-nums">−{m(paid)}</TableCell></TableRow>}
                {inv.status !== "CANCELLED" && <TableRow><TableCell colSpan={4} className="text-right font-semibold">Balance due</TableCell><TableCell className={cn("text-right font-semibold tabular-nums", st === "OVERDUE" && "text-destructive")}>{m(balance)}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Details</CardTitle></CardHeader>
            <CardContent className="grid gap-3 text-sm">
              <div><div className="text-xs text-muted-foreground">Bill to</div><Link href={`/clients/${inv.clientId}`} className="font-medium hover:underline">{snap?.billTo.name ?? inv.client.name}</Link>{snap?.billTo.contactName && <div>{snap.billTo.contactName}</div>}</div>
              <div className="grid grid-cols-2 gap-2">
                <div><div className="text-xs text-muted-foreground">Invoice date</div>{formatDate(inv.issueDate)}</div>
                <div><div className="text-xs text-muted-foreground">Due date</div>{formatDate(inv.dueDate)}</div>
                <div><div className="text-xs text-muted-foreground">Department</div>{SALES_DEPARTMENT_LABEL[inv.department]}</div>
                <div><div className="text-xs text-muted-foreground">Salesperson</div>{inv.salesperson?.fullName ?? "—"}</div>
              </div>
              {inv.sentAt && <div><div className="text-xs text-muted-foreground">Marked as sent</div>{formatDateTime(inv.sentAt)}</div>}
              {inv.comments && <div><div className="text-xs text-muted-foreground">Comments</div><p className="whitespace-pre-line">{inv.comments}</p></div>}
              <div className="text-xs text-muted-foreground">Created by {name(inv.createdById)} · {formatDateTime(inv.createdAt)}</div>
            </CardContent>
          </Card>
        </div>
      )}

      {!isDraft && (
        <Card className="mt-6 gap-0 pb-0">
          <CardHeader className="pb-3"><CardTitle className="text-base">Payments</CardTitle></CardHeader>
          {inv.payments.length === 0 ? (
            <CardContent className="pb-6 text-sm text-muted-foreground">No payments recorded yet. A payment is only recorded once the money has arrived.</CardContent>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="hidden sm:table-cell">Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Fee</TableHead>
                  <TableHead className="hidden md:table-cell">Recorded by</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {inv.payments.map((p) => (
                  <TableRow key={p.id} className={p.reversedAt ? "text-muted-foreground line-through" : undefined}>
                    <TableCell className="whitespace-nowrap">{formatDate(p.paidOn)}</TableCell>
                    <TableCell>{p.method}{p.reversedAt && <span className="block text-xs no-underline">Reversed: {p.reverseNote}</span>}</TableCell>
                    <TableCell className="hidden sm:table-cell">{p.reference ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m(n(p.amount))}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{n(p.feeAmount) ? m(n(p.feeAmount)) : "—"}</TableCell>
                    <TableCell className="hidden md:table-cell">{name(p.recordedById)}</TableCell>
                    <TableCell className="text-right">{canPay && !p.reversedAt && <ReversePaymentButton paymentId={p.id} invoiceId={inv.id} label={`${m(n(p.amount))} on ${formatDate(p.paidOn)}`} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
