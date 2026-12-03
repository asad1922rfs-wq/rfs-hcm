"use client";

import { startTransition, useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Lock, LockOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FormMessage, NativeSelect } from "@/components/form";
import {
  CURRENCY_SYMBOL, formatMoney, SALE_CURRENCIES, SALE_STATUS_LABEL, SALE_STATUSES, SALES_DEPARTMENT_LABEL, SALES_DEPARTMENTS, saleAmountError, saleUsd,
  type SaleCurrency, type SalesDepartment, type SaleStatus,
} from "@/core/sales/tracking";
import { formatUSD } from "@/lib/format";
import { deleteSaleAction, lockSalesMonthAction, saveSaleAction } from "./actions";

export type SaleFormValues = {
  id: string;
  saleDate: string;
  department: SalesDepartment;
  status: SaleStatus;
  ownerEmployeeId: string | null;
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
  receivedCurrency: SaleCurrency;
  received: number;
  receivedSet: boolean;
  tax: number;
  vat: number;
  fee: number;
  bankFee: number;
  rate: number;
  fxSource: string;
  deliveryDate: string | null;
  paymentDate: string | null;
  reference: string | null;
  notes: string | null;
};

export type SaleFormOptions = {
  platform: string[];
  paymentMode: string[];
  account: string[];
  clients: Record<string, { contactPhone: string | null; contactEmail: string | null; website: string | null; platform: string | null; account: string | null; department: SalesDepartment }>;
  /** Admins pick the salesperson; empty for sales staff (always themselves). */
  salespeople: { id: string; fullName: string; employeeCode: string }[];
  /** Pre-selected salesperson for new sales (the admin's own employee record, if any). */
  defaultOwnerId: string | null;
  /** Rates from the Exchange rates panel (1 unit in USD). */
  rates: Record<SaleCurrency, number>;
};

const n = (s: string) => (s.trim() === "" ? 0 : Number(s));
const NEW = "__new__";

/** A dropdown of known values with "Add new…", which turns into a text box. The chosen value is posted as `name`. */
function OptionSelect({ label, name, options, value, onChange, placeholder }: { label: string; name: string; options: string[]; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const known = !value || options.some((o) => o.toLowerCase() === value.toLowerCase());
  const [typing, setTyping] = useState(!known);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (typing) inputRef.current?.focus();
  }, [typing]);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={`f-${name}`}>{label}</Label>
      {typing ? (
        <div className="flex gap-1">
          <Input ref={inputRef} id={`f-${name}`} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? "Type a new value"} maxLength={80} />
          <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => { setTyping(false); if (!options.includes(value)) onChange(""); }}>List</Button>
        </div>
      ) : (
        <NativeSelect id={`f-${name}`} value={known ? (options.find((o) => o.toLowerCase() === value.toLowerCase()) ?? "") : ""} onChange={(e) => (e.target.value === NEW ? (setTyping(true), onChange("")) : onChange(e.target.value))}>
          <option value="">—</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value={NEW}>＋ Add new…</option>
        </NativeSelect>
      )}
      <input type="hidden" name={name} value={value} />
    </div>
  );
}

/** Add a sale, or edit one (`sale` given). The live rate is shown here and fetched again when saving. */
export function SaleFormDialog({ sale, today, options, trigger }: { sale?: SaleFormValues; today: string; options: SaleFormOptions; trigger?: "add" | "edit" }) {
  const [open, setOpen] = useState(false);
  const [state, action, saving] = useActionState(saveSaleAction.bind(null, sale?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;

  const [department, setDepartment] = useState<SalesDepartment>(sale?.department ?? "FRONT");
  const [currency, setCurrency] = useState<SaleCurrency>(sale?.currency ?? (sale ? "USD" : "GBP"));
  const [text, setText] = useState({
    client: sale?.client ?? "", contactPhone: sale?.contactPhone ?? "", contactEmail: sale?.contactEmail ?? "", website: sale?.website ?? "",
    platform: sale?.platform ?? "", paymentMode: sale?.paymentMode ?? "", account: sale?.account ?? "",
  });
  const [rcur, setRcur] = useState<SaleCurrency>(sale?.receivedCurrency ?? sale?.currency ?? "GBP");
  const [rcurTouched, setRcurTouched] = useState(!!sale?.receivedSet);
  const [amounts, setAmounts] = useState({
    gross: sale ? String(sale.gross) : "", received: sale?.receivedSet ? String(sale.received) : "", tax: sale?.tax ? String(sale.tax) : "", vat: sale?.vat ? String(sale.vat) : "",
    fee: sale?.fee ? String(sale.fee) : "", bankFee: sale?.bankFee ? String(sale.bankFee) : "",
  });

  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      setOpen(false);
    }
  }, [state]);


  const rate = options.rates[currency] || null;
  // What arrived: by default the same currency and amount the client sent.
  const receivedCur = rcurTouched ? rcur : currency;
  const receivedAmt = amounts.received.trim() ? n(amounts.received) : receivedCur === currency ? n(amounts.gross) : 0;
  const recvRate = options.rates[receivedCur] || null;
  // A separate received amount is already net of what was cut: Tax = expected (sent, in the received currency) − received.
  const receivedGiven = !!amounts.received.trim() || receivedCur !== currency;
  const expected = rate && recvRate ? Math.round(((n(amounts.gross) * rate) / recvRate) * 100) / 100 : null;
  const autoTax = receivedGiven && expected != null && receivedAmt > 0 ? Math.max(0, Math.round((expected - receivedAmt) * 100) / 100) : null;
  const [taxTyped, setTaxTyped] = useState(false);
  const taxValue = receivedGiven && !taxTyped && autoTax != null ? String(autoTax) : amounts.tax;
  const values = { gross: receivedAmt, tax: receivedGiven ? 0 : n(amounts.tax), vat: n(amounts.vat), fee: n(amounts.fee), bankFee: n(amounts.bankFee) };
  const amountError = amounts.gross && receivedAmt ? saleAmountError(values) : null;
  const preview = recvRate && recvRate > 0 && !amountError && values.gross > 0 ? saleUsd({ ...values, rate: recvRate }) : null;
  const sym = CURRENCY_SYMBOL[currency];
  const rsym = CURRENCY_SYMBOL[receivedCur];
  const clientNames = Object.keys(options.clients).sort((a, b) => a.localeCompare(b));

  const setT = (k: keyof typeof text) => (v: string) => setText((t) => ({ ...t, [k]: v }));
  // Picking a known client fills in their details (only empty fields), department and channel.
  const onClient = (v: string) => {
    const info = options.clients[v.trim()];
    setText((t) => (info ? {
      ...t, client: v, contactPhone: t.contactPhone || info.contactPhone || "", contactEmail: t.contactEmail || info.contactEmail || "",
      website: t.website || info.website || "", platform: t.platform || info.platform || "", account: t.account || info.account || "",
    } : { ...t, client: v }));
    if (info && !sale) setDepartment(info.department);
  };
  const setAmount = (k: keyof typeof amounts) => (e: React.ChangeEvent<HTMLInputElement>) => setAmounts((a) => ({ ...a, [k]: e.target.value }));
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => action(fd));
  };

  const same = !receivedGiven;
  const setSame = (v: boolean) => {
    if (v) {
      setRcurTouched(false);
      setAmounts((a) => ({ ...a, received: "" }));
      setTaxTyped(false);
    } else {
      setRcurTouched(true);
      setRcur(currency);
      setAmounts((a) => ({ ...a, received: a.received || a.gross }));
    }
  };
  const deductions = values.tax + values.vat + values.fee + values.bankFee + (receivedGiven ? n(taxValue) : 0);
  const step = (no: number, title: string, hint?: string) => (
    <div className="flex items-baseline gap-2 sm:col-span-full">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{no}</span>
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger === "edit" ? (
          <Button size="sm" variant="ghost" aria-label={`Edit sale ${sale?.client}`}><Pencil className="size-3.5" /></Button>
        ) : (
          <Button><Plus className="size-4" /> Add sale</Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>{sale ? "Edit sale" : "Add sale"}</DialogTitle>
          <DialogDescription>Fill in the three steps. USD is calculated with the rates from the Exchange rates panel.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-6 px-6 pb-0">
          {state && !state.ok && <FormMessage state={state} />}

          <section className="grid gap-4 sm:grid-cols-4">
            {step(1, "Sale")}
            <Field label="Date" name="saleDate" type="date" required defaultValue={sale?.saleDate ?? today} errors={fe?.saleDate} />
            <Field label="Department" name="department" required errors={fe?.department}>
              <NativeSelect id="f-department" name="department" value={department} onChange={(e) => setDepartment(e.target.value as SalesDepartment)}>
                {SALES_DEPARTMENTS.map((d) => <option key={d} value={d}>{SALES_DEPARTMENT_LABEL[d]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Status" name="status" required errors={fe?.status}>
              <NativeSelect id="f-status" name="status" defaultValue={sale?.status ?? "RECEIVED"}>
                {SALE_STATUSES.map((s) => <option key={s} value={s}>{SALE_STATUS_LABEL[s]}</option>)}
              </NativeSelect>
            </Field>
            {options.salespeople.length > 0 ? (
              <Field label="Salesperson" name="ownerEmployeeId" errors={fe?.ownerEmployeeId}>
                <NativeSelect id="f-ownerEmployeeId" name="ownerEmployeeId" defaultValue={sale ? (sale.ownerEmployeeId ?? "") : (options.defaultOwnerId ?? "")}>
                  <option value="">— Company —</option>
                  {options.salespeople.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                </NativeSelect>
              </Field>
            ) : <div />}
          </section>

          <section className="grid gap-4 sm:grid-cols-4">
            {step(2, "Client", "pick an existing client to fill in their details")}
            <Field label="Client name" name="client" required maxLength={200} value={text.client} onChange={(e) => onClient(e.target.value)} list="sale-clients" errors={fe?.client} placeholder="Type or pick" className="sm:col-span-2" />
            <datalist id="sale-clients">{clientNames.map((c) => <option key={c} value={c} />)}</datalist>
            <Field label="Work / task" name="project" maxLength={200} defaultValue={sale?.project ?? ""} errors={fe?.project} placeholder="e.g. Homepage UI" className="sm:col-span-2" />
            <Field label="Website" name="website" maxLength={200} value={text.website} onChange={(e) => setT("website")(e.target.value)} errors={fe?.website} placeholder="example.com" />
            {department === "FREELANCE" ? (
              <>
                <Field label="Milestone ID" name="milestoneId" maxLength={40} defaultValue={sale?.milestoneId ?? ""} errors={fe?.milestoneId} placeholder="e.g. M-03" />
                <OptionSelect label="Platform" name="platform" options={options.platform} value={text.platform} onChange={setT("platform")} placeholder="e.g. Upwork" />
              </>
            ) : <input type="hidden" name="platform" value={text.platform} />}
          </section>

          <section className="grid gap-4">
            {step(3, "Money")}
            <div className="grid items-stretch gap-3 md:grid-cols-[1fr_auto_1fr]">
              <div className="grid gap-3 rounded-lg border p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Client sent</div>
                <div className="grid grid-cols-[110px_1fr] gap-2">
                  <NativeSelect id="f-currency" name="currency" aria-label="Currency sent" value={currency} onChange={(e) => setCurrency(e.target.value as SaleCurrency)}>
                    {SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} {CURRENCY_SYMBOL[c]}</option>)}
                  </NativeSelect>
                  <Input name="grossAmount" aria-label="Amount sent" type="number" step="0.01" min={0} inputMode="decimal" required value={amounts.gross} onChange={setAmount("gross")} placeholder={`0.00 ${sym}`} className="text-right text-base font-semibold tabular-nums" />
                </div>
                {fe?.grossAmount && <p className="text-xs text-destructive">{fe.grossAmount[0]}</p>}
                <p className="text-xs text-muted-foreground">1 {currency} = {rate ? rate.toFixed(4) : "—"} USD</p>
              </div>
              <div className="hidden items-center justify-center text-2xl text-muted-foreground md:flex" aria-hidden>→</div>
              <div className="grid content-start gap-3 rounded-lg border p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">You received</span>
                  <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} className="size-3.5" /> Same as sent</label>
                </div>
                {same ? (
                  <>
                    <div className="flex h-9 items-center justify-end rounded-md border bg-muted/40 px-3 text-base font-semibold tabular-nums">{formatMoney(n(amounts.gross), currency)}</div>
                    <input type="hidden" name="receivedCurrency" value={currency} />
                    <input type="hidden" name="receivedAmount" value="" />
                    <p className="text-xs text-muted-foreground">Untick if a different amount or currency arrived.</p>
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-[110px_1fr] gap-2">
                      <NativeSelect id="f-rcur" name="receivedCurrency" aria-label="Currency received" value={receivedCur} onChange={(e) => { setRcur(e.target.value as SaleCurrency); setRcurTouched(true); }}>
                        {SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} {CURRENCY_SYMBOL[c]}</option>)}
                      </NativeSelect>
                      <Input name="receivedAmount" aria-label="Amount received" type="number" step="0.01" min={0} inputMode="decimal" required value={amounts.received} onChange={setAmount("received")} placeholder={`0.00 ${rsym}`} className="text-right text-base font-semibold tabular-nums" />
                    </div>
                    {fe?.receivedAmount && <p className="text-xs text-destructive">{fe.receivedAmount[0]}</p>}
                    <p className="text-xs text-muted-foreground">{expected != null ? `Expected ${formatMoney(expected, receivedCur)} at today's rates` : "\u00a0"}</p>
                  </>
                )}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={receivedGiven ? `Tax / cut (${rsym}) — auto` : `Tax (${rsym})`} name="taxAmount" type="number" step="0.01" min={0} inputMode="decimal" value={taxValue}
                onChange={(e) => { setTaxTyped(true); setAmount("tax")(e); }} placeholder="0" errors={fe?.taxAmount}
                hint={receivedGiven ? "Expected − received; you can change it" : undefined} />
              <Field label={`VAT (${rsym})`} name="vatAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.vat} onChange={setAmount("vat")} placeholder="0" errors={fe?.vatAmount} />
              <Field label={`Platform fee (${rsym})`} name="feeAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.fee} onChange={setAmount("fee")} placeholder="0" errors={fe?.feeAmount} />
              <input type="hidden" name="bankFeeAmount" value={amounts.bankFee} />
            </div>
          </section>

          <details className="group rounded-lg border px-4 py-3" open={!!(sale?.reference || sale?.notes || sale?.deliveryDate)}>
            <summary className="cursor-pointer text-sm font-medium text-muted-foreground group-open:mb-3">More details (optional) — dates, payment mode, account, reference, notes</summary>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Delivery date" name="deliveryDate" type="date" defaultValue={sale?.deliveryDate ?? ""} errors={fe?.deliveryDate} />
              <Field label="Payment date" name="paymentDate" type="date" defaultValue={sale?.paymentDate ?? ""} errors={fe?.paymentDate} />
              <Field label="Reference / txn ID" name="reference" maxLength={120} defaultValue={sale?.reference ?? ""} errors={fe?.reference} />
              <OptionSelect label="Payment mode" name="paymentMode" options={options.paymentMode} value={text.paymentMode} onChange={setT("paymentMode")} placeholder="e.g. Upsell" />
              <OptionSelect label="Account / channel" name="account" options={options.account} value={text.account} onChange={setT("account")} placeholder="e.g. Lloyds" />
              <Field label="Phone" name="contactPhone" maxLength={40} value={text.contactPhone} onChange={(e) => setT("contactPhone")(e.target.value)} errors={fe?.contactPhone} />
              <Field label="Email" name="contactEmail" type="email" maxLength={120} value={text.contactEmail} onChange={(e) => setT("contactEmail")(e.target.value)} errors={fe?.contactEmail} />
              <Field label="Notes" name="notes" maxLength={500} defaultValue={sale?.notes ?? ""} errors={fe?.notes} className="sm:col-span-2" />
            </div>
          </details>

          <div className="sticky bottom-0 -mx-6 grid gap-3 border-t bg-background/95 px-6 py-4 backdrop-blur sm:grid-cols-[1fr_auto] sm:items-center">
            {amountError ? (
              <p className="text-sm text-destructive">{amountError}</p>
            ) : (
              <dl className="grid grid-cols-4 gap-2 text-center text-xs">
                <div><dt className="text-muted-foreground">Sent</dt><dd className="font-semibold tabular-nums">{amounts.gross ? formatMoney(n(amounts.gross), currency) : "—"}</dd></div>
                <div><dt className="text-muted-foreground">Received</dt><dd className="font-semibold tabular-nums">{receivedAmt ? formatMoney(receivedAmt, receivedCur) : "—"}</dd></div>
                <div><dt className="text-muted-foreground">Cut & fees</dt><dd className="font-semibold tabular-nums text-destructive">{deductions ? `−${formatMoney(deductions, receivedCur)}` : "—"}</dd></div>
                <div className="rounded-md bg-primary/10 py-1"><dt className="text-muted-foreground">Net USD</dt><dd className="text-base font-bold tabular-nums">{preview ? formatUSD(preview.netUsd) : "—"}</dd></div>
              </dl>
            )}
            <Button type="submit" size="lg" disabled={saving || !!amountError}>{saving && <Loader2 className="size-4 animate-spin" />} {sale ? "Save changes" : "Add sale"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteSaleButton({ id, label }: { id: string; label: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Delete sale ${label}`}
      disabled={pending}
      onClick={() => {
        if (!confirm(`Delete the sale "${label}"? This cannot be undone (it stays in the audit log).`)) return;
        start(async () => {
          const r = await deleteSaleAction(id);
          if (r.ok) toast.success(r.message);
          else toast.error(r.error);
        });
      }}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5 text-destructive" />}
    </Button>
  );
}

/** Admin: lock a month (sales staff can no longer add, edit or delete its sales) or unlock it. */
export function MonthLockButton({ month, label, locked }: { month: string; label: string; locked: boolean }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant={locked ? "outline" : "secondary"}
      size="sm"
      disabled={pending}
      onClick={() => {
        if (!confirm(locked ? `Unlock ${label}? Sales staff will be able to change its sales again.` : `Lock ${label}? Nobody can add, edit or delete its sales until it is unlocked.`)) return;
        start(async () => {
          const r = await lockSalesMonthAction(month, !locked);
          if (r.ok) toast.success(r.message);
          else toast.error(r.error);
        });
      }}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : locked ? <LockOpen className="size-4" /> : <Lock className="size-4" />}
      {locked ? "Unlock month" : "Lock month"}
    </Button>
  );
}
