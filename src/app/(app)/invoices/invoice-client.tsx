"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Ban, Copy, FileCheck2, Loader2, Mail, MailCheck, Pencil, Plus, Trash2, Undo2, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { invoiceTotals } from "@/core/invoices/calc";
import { CURRENCY_SYMBOL, formatMoney, SALE_CURRENCIES, SALES_DEPARTMENT_LABEL, SALES_DEPARTMENTS, type SaleCurrency, type SalesDepartment } from "@/core/sales/tracking";
import { addDaysIso } from "@/core/attendance/engine";
import type { ActionResult } from "@/server/errors";
import {
  archiveClientAction, cancelInvoiceAction, deleteDraftAction, duplicateInvoiceAction, issueInvoiceAction, markSentAction, recordPaymentAction,
  reversePaymentAction, saveClientAction, saveDraftAction,
} from "./actions";

type ClientOption = { id: string; name: string; currency: SaleCurrency; paymentTermsDays: number; department: SalesDepartment; ownerEmployeeId: string | null };
type Person = { id: string; fullName: string };
type Line = { key: number; title: string; description: string; quantity: string; unitPrice: string; taxRate: string };

export type DraftValues = {
  id: string | null;
  clientId: string;
  currency: SaleCurrency;
  issueDate: string;
  dueDate: string;
  department: SalesDepartment;
  salespersonId: string | null;
  comments: string;
  lines: { title: string; description: string | null; quantity: number; unitPrice: number; taxRate: number }[];
  dealId?: string | null;
  companyId?: string | null;
  bankId?: string | null;
  projectId?: string | null;
};

const n = (s: string) => (s.trim() === "" ? 0 : Number(s));
let keySeq = 1;

/** Create or edit a draft invoice: client, currency, dates, salesperson and line items with live totals. */
export function InvoiceEditor({ draft, clients, people, defaultTaxRate, defaultTermsDays, companies }: {
  draft: DraftValues; clients: ClientOption[]; people: Person[]; defaultTaxRate: number; defaultTermsDays: number;
  companies: { id: string; name: string; banks: { id: string; label: string; currency: SaleCurrency; isDefault: boolean }[] }[];
}) {
  const router = useRouter();
  const [saving, start] = useTransition();
  const pickBank = (companyId: string, currency: SaleCurrency, current?: string | null) => {
    const banks = companies.find((c) => c.id === companyId)?.banks.filter((b) => b.currency === currency) ?? [];
    return banks.find((b) => b.id === current)?.id ?? banks.find((b) => b.isDefault)?.id ?? banks[0]?.id ?? "";
  };
  const firstCompany = draft.companyId ?? companies[0]?.id ?? "";
  const [v, setV] = useState({ ...draft, salespersonId: draft.salespersonId ?? "", companyId: firstCompany, bankId: pickBank(firstCompany, draft.currency, draft.bankId) });
  const bankChoices = companies.find((c) => c.id === v.companyId)?.banks.filter((b) => b.currency === v.currency) ?? [];
  const [lines, setLines] = useState<Line[]>(() =>
    (draft.lines.length ? draft.lines : [{ title: "", description: "", quantity: 1, unitPrice: 0, taxRate: defaultTaxRate }]).map((l) => ({
      key: keySeq++, title: l.title, description: l.description ?? "", quantity: String(l.quantity), unitPrice: l.unitPrice ? String(l.unitPrice) : "", taxRate: String(l.taxRate),
    })),
  );
  const [error, setError] = useState<string | null>(null);
  const totals = useMemo(() => invoiceTotals(lines.filter((l) => l.title.trim()).map((l) => ({ quantity: n(l.quantity), unitPrice: n(l.unitPrice), taxRate: n(l.taxRate) }))), [lines]);
  const m = (x: number) => formatMoney(x, v.currency);
  const sym = CURRENCY_SYMBOL[v.currency];

  const pickClient = (id: string) => {
    const c = clients.find((x) => x.id === id);
    setV((s) => ({
      ...s, clientId: id,
      ...(c ? { currency: c.currency, bankId: pickBank(s.companyId, c.currency, s.bankId), department: c.department, salespersonId: c.ownerEmployeeId ?? s.salespersonId, dueDate: addDaysIso(s.issueDate, c.paymentTermsDays ?? defaultTermsDays) } : {}),
    }));
  };
  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = () => {
    setError(null);
    start(async () => {
      const r = await saveDraftAction(draft.id, {
        ...v, salespersonId: v.salespersonId || null, comments: v.comments || null, companyId: v.companyId || null, bankId: v.bankId || null,
        lines: lines.filter((l) => l.title.trim()).map((l) => ({ title: l.title, description: l.description || null, quantity: n(l.quantity), unitPrice: n(l.unitPrice), taxRate: n(l.taxRate) })),
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(r.message);
      if (!draft.id && r.data) router.push(`/invoices/${r.data.id}`);
      else router.refresh();
    });
  };

  return (
    <div className="grid gap-5">
      {error && <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="From company" name="companyId" required className="sm:col-span-2">
          <NativeSelect id="f-companyId" value={v.companyId} onChange={(e) => setV((s) => ({ ...s, companyId: e.target.value, bankId: pickBank(e.target.value, s.currency) }))}>
            {companies.length === 0 && <option value="">— Add a company in Invoice settings —</option>}
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Bank account on invoice" name="bankId" className="sm:col-span-2" hint={bankChoices.length ? undefined : `No ${v.currency} bank for this company — add one in Invoice settings`}>
          <NativeSelect id="f-bankId" value={v.bankId} onChange={(e) => setV((s) => ({ ...s, bankId: e.target.value }))}>
            {bankChoices.length === 0 && <option value="">—</option>}
            {bankChoices.map((b) => <option key={b.id} value={b.id}>{b.label}{b.isDefault ? " (default)" : ""}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Client" name="clientId" required className="sm:col-span-2">
          <NativeSelect id="f-clientId" value={v.clientId} onChange={(e) => pickClient(e.target.value)}>
            <option value="">— Choose a client —</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Currency" name="currency" required>
          <NativeSelect id="f-currency" value={v.currency} onChange={(e) => setV((s) => ({ ...s, currency: e.target.value as SaleCurrency, bankId: pickBank(s.companyId, e.target.value as SaleCurrency, s.bankId) }))}>
            {SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}
          </NativeSelect>
        </Field>
        <Field label="Department" name="department">
          <NativeSelect id="f-department" value={v.department} onChange={(e) => setV((s) => ({ ...s, department: e.target.value as SalesDepartment }))}>
            {SALES_DEPARTMENTS.map((d) => <option key={d} value={d}>{SALES_DEPARTMENT_LABEL[d]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Invoice date" name="issueDate" type="date" required value={v.issueDate} onChange={(e) => setV((s) => ({ ...s, issueDate: e.target.value }))} />
        <Field label="Due date" name="dueDate" type="date" required value={v.dueDate} min={v.issueDate} onChange={(e) => setV((s) => ({ ...s, dueDate: e.target.value }))} />
        <Field label="Salesperson" name="salespersonId" className="sm:col-span-2" hint="Credited on the Sales page when the invoice is paid">
          <NativeSelect id="f-salespersonId" value={v.salespersonId} onChange={(e) => setV((s) => ({ ...s, salespersonId: e.target.value }))}>
            <option value="">— None —</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </NativeSelect>
        </Field>
      </section>

      <section className="overflow-hidden rounded-lg border">
        <div className="hidden grid-cols-[minmax(0,1fr)_72px_120px_72px_110px_36px] gap-2 bg-muted/60 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:grid">
          <span>Products &amp; services</span><span className="text-right">Qty</span><span className="text-right">Unit price ({sym})</span><span className="text-right">VAT %</span><span className="text-right">Amount</span><span />
        </div>
        {lines.map((l) => (
          <div key={l.key} className="grid gap-2 border-t px-3 py-3 first:border-t-0 md:grid-cols-[minmax(0,1fr)_72px_120px_72px_110px_36px] md:items-start">
            <div className="grid min-w-0 gap-1.5">
              <Input aria-label="Item" placeholder="Item, e.g. Managed Email Hosting" value={l.title} maxLength={200} onChange={(e) => setLine(l.key, { title: e.target.value })} />
              <Input aria-label="Description" placeholder="Description (optional)" value={l.description} maxLength={500} className="h-8 text-xs" onChange={(e) => setLine(l.key, { description: e.target.value })} />
            </div>
            <Input aria-label="Quantity" type="number" min={0} step="0.01" inputMode="decimal" className="min-w-0 px-2 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} />
            <Input aria-label="Unit price" type="number" min={0} step="0.01" inputMode="decimal" className="min-w-0 px-2 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} />
            <Input aria-label="VAT percent" type="number" min={0} max={100} step="0.01" inputMode="decimal" className="min-w-0 px-2 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={l.taxRate} onChange={(e) => setLine(l.key, { taxRate: e.target.value })} />
            <div className="flex h-9 items-center justify-end whitespace-nowrap text-sm font-medium tabular-nums">{m(Math.round(n(l.quantity) * n(l.unitPrice) * 100) / 100)}</div>
            <Button type="button" variant="ghost" size="icon" className="size-9" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><X className="size-4" /></Button>
          </div>
        ))}
        <div className="border-t px-3 py-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setLines((ls) => [...ls, { key: keySeq++, title: "", description: "", quantity: "1", unitPrice: "", taxRate: String(defaultTaxRate) }])}><Plus className="size-4" /> Add line</Button>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-[1fr_320px]">
        <div className="grid gap-1.5">
          <Label htmlFor="f-comments">Comments (shown above the bank details)</Label>
          <Textarea id="f-comments" rows={4} maxLength={4000} value={v.comments} onChange={(e) => setV((s) => ({ ...s, comments: e.target.value }))} placeholder="Optional, e.g. Thank you for your business." />
        </div>
        <dl className="grid content-start gap-1 rounded-lg border p-3 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="tabular-nums">{m(totals.subtotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">VAT</dt><dd className="tabular-nums">{m(totals.taxTotal)}</dd></div>
          <div className="mt-1 flex justify-between border-t pt-2 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{m(totals.total)}</dd></div>
        </dl>
      </section>

      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={save} disabled={saving}>{saving && <Loader2 className="size-4 animate-spin" />} Save draft</Button>
      </div>
    </div>
  );
}

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult<{ id: string } | undefined>>, after?: (r: ActionResult<{ id: string } | undefined>) => void) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message);
        after?.(r);
        router.refresh();
      } else toast.error(r.error);
    });
  return { pending, run, router };
}

/** Buttons on the invoice page: issue / delete (draft), sent, duplicate, cancel (issued). */
export function InvoiceActions({ id, status, number, sent, total, currency, hasPayments }: {
  id: string; status: string; number: string | null; sent: boolean; total: number; currency: SaleCurrency; hasPayments: boolean;
}) {
  const { pending, run, router } = useRun();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <div className="flex flex-wrap gap-2">
      {status === "DRAFT" && (
        <>
          <Button disabled={pending} onClick={() => confirm(`Issue this invoice for ${formatMoney(total, currency)}? It gets the next invoice number and can no longer be edited.`) && run(() => issueInvoiceAction(id))}>
            <FileCheck2 className="size-4" /> Issue invoice
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => confirm("Delete this draft?") && run(() => deleteDraftAction(id), () => router.push("/invoices"))}>
            <Trash2 className="size-4" /> Delete draft
          </Button>
        </>
      )}
      {(status === "ISSUED" || status === "PARTIALLY_PAID" || status === "PAID") && (
        <Button variant="outline" disabled={pending} onClick={() => run(() => markSentAction(id, !sent))}>
          {sent ? <MailCheck className="size-4" /> : <Mail className="size-4" />} {sent ? "Sent ✓ (undo)" : "Mark as sent"}
        </Button>
      )}
      <Button variant="outline" disabled={pending} onClick={() => run(() => duplicateInvoiceAction(id), (r) => r.ok && r.data && router.push(`/invoices/${r.data.id}`))}>
        <Copy className="size-4" /> Duplicate
      </Button>
      {(status === "ISSUED" || status === "PARTIALLY_PAID" || status === "PAID") && (
        <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
          <DialogTrigger asChild><Button variant="outline" disabled={hasPayments} title={hasPayments ? "Reverse the payments first" : undefined}><Ban className="size-4" /> Cancel invoice</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Cancel {number}</DialogTitle>
              <DialogDescription>The invoice stays on record as Cancelled and its number is never reused. To bill again, duplicate it into a new invoice.</DialogDescription>
            </DialogHeader>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" rows={3} maxLength={500} />
            <Button variant="destructive" disabled={pending || reason.trim().length < 3} onClick={() => run(() => cancelInvoiceAction(id, reason), () => setCancelOpen(false))}>
              {pending && <Loader2 className="size-4 animate-spin" />} Cancel invoice
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function RecordPaymentDialog({ invoiceId, balance, currency, today, methods }: { invoiceId: string; balance: number; currency: SaleCurrency; today: string; methods: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [state, action] = useActionState(recordPaymentAction.bind(null, invoiceId), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      setOpen(false);
      router.refresh();
    }
  }, [state, router]);
  const sym = CURRENCY_SYMBOL[currency];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button><Wallet className="size-4" /> Record payment</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>Balance due {formatMoney(balance, currency)}. Record only money that has actually arrived. It is also added to the Sales page as Received.</DialogDescription>
        </DialogHeader>
        <form action={action} className="grid gap-4">
          {state && !state.ok && <FormMessage state={state} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Amount received (${sym})`} name="amount" type="number" step="0.01" min={0.01} max={balance} defaultValue={String(balance)} required errors={fe?.amount} />
            <Field label="Payment date" name="paidOn" type="date" max={today} defaultValue={today} required errors={fe?.paidOn} />
            <Field label="Method" name="method" required errors={fe?.method}>
              <NativeSelect id="f-method" name="method" defaultValue="Bank transfer">{methods.map((m) => <option key={m} value={m}>{m}</option>)}</NativeSelect>
            </Field>
            <Field label={`Bank / processor fee (${sym})`} name="feeAmount" type="number" step="0.01" min={0} placeholder="0" errors={fe?.feeAmount} hint="Charges taken off this payment" />
            <Field label="Transaction reference" name="reference" maxLength={120} errors={fe?.reference} hint="Used to catch the same payment entered twice" className="sm:col-span-2" />
            <Field label="Notes" name="notes" maxLength={500} errors={fe?.notes} className="sm:col-span-2" />
          </div>
          <SubmitButton>Record payment</SubmitButton>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ReversePaymentButton({ paymentId, invoiceId, label }: { paymentId: string; invoiceId: string; label: string }) {
  const { pending, run } = useRun();
  return (
    <Button size="sm" variant="ghost" disabled={pending} aria-label={`Reverse payment ${label}`} onClick={() => {
      const note = prompt(`Reverse the payment ${label}? It stays on record as reversed and is removed from the Sales page.\n\nReason:`);
      if (note && note.trim().length >= 3) run(() => reversePaymentAction(paymentId, invoiceId, note));
      else if (note !== null) toast.error("Give a reason (at least 3 characters).");
    }}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />} Reverse
    </Button>
  );
}

// ───────────── Clients ─────────────

export type ClientValues = {
  id: string; name: string; contactName: string | null; email: string | null; phone: string | null; address: string | null; country: string | null;
  taxNumber: string | null; currency: SaleCurrency; paymentTermsDays: number; department: SalesDepartment; ownerEmployeeId: string | null; notes: string | null;
};

export function ClientFormDialog({ client, people, trigger }: { client?: ClientValues; people: Person[]; trigger?: "add" | "edit" }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [state, action] = useActionState(saveClientAction.bind(null, client?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      setOpen(false);
      router.refresh();
    }
  }, [state, router]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger === "edit" ? <Button variant="outline" size="sm"><Pencil className="size-3.5" /> Edit</Button> : <Button><Plus className="size-4" /> Add client</Button>}
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{client ? "Edit client" : "Add client"}</DialogTitle>
          <DialogDescription>These details are printed in the “Bill to” block. Issued invoices keep the details they were issued with.</DialogDescription>
        </DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          <Field label="Client / company name" name="name" required maxLength={200} defaultValue={client?.name} errors={fe?.name} />
          <Field label="Contact person" name="contactName" maxLength={120} defaultValue={client?.contactName ?? ""} errors={fe?.contactName} />
          <Field label="Email" name="email" type="email" maxLength={160} defaultValue={client?.email ?? ""} errors={fe?.email} />
          <Field label="Phone" name="phone" maxLength={40} defaultValue={client?.phone ?? ""} errors={fe?.phone} />
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="f-address">Billing address</Label>
            <Textarea id="f-address" name="address" rows={3} maxLength={500} defaultValue={client?.address ?? ""} placeholder={"Street\nCity, Postcode"} />
          </div>
          <Field label="Country" name="country" maxLength={80} defaultValue={client?.country ?? ""} errors={fe?.country} />
          <Field label="VAT / tax number" name="taxNumber" maxLength={60} defaultValue={client?.taxNumber ?? ""} errors={fe?.taxNumber} hint="Optional" />
          <Field label="Billing currency" name="currency" required>
            <NativeSelect id="f-currency" name="currency" defaultValue={client?.currency ?? "GBP"}>{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}</NativeSelect>
          </Field>
          <Field label="Payment terms (days)" name="paymentTermsDays" type="number" min={0} max={365} defaultValue={String(client?.paymentTermsDays ?? 0)} errors={fe?.paymentTermsDays} hint="0 = due on the invoice date" />
          <Field label="Department" name="department">
            <NativeSelect id="f-department" name="department" defaultValue={client?.department ?? "FRONT"}>{SALES_DEPARTMENTS.map((d) => <option key={d} value={d}>{SALES_DEPARTMENT_LABEL[d]}</option>)}</NativeSelect>
          </Field>
          <Field label="Salesperson" name="ownerEmployeeId">
            <NativeSelect id="f-ownerEmployeeId" name="ownerEmployeeId" defaultValue={client?.ownerEmployeeId ?? ""}>
              <option value="">— None —</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Internal notes" name="notes" maxLength={1000} defaultValue={client?.notes ?? ""} errors={fe?.notes} className="sm:col-span-2" />
          <div className="sm:col-span-2"><SubmitButton>{client ? "Save client" : "Add client"}</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ArchiveClientButton({ id, archived }: { id: string; archived: boolean }) {
  const { pending, run } = useRun();
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => archiveClientAction(id, !archived))}>
      {archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />} {archived ? "Restore" : "Archive"}
    </Button>
  );
}
