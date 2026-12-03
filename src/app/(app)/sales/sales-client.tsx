"use client";

import { startTransition, useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Lock, LockOpen, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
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
import { deleteSaleAction, liveRateAction, lockSalesMonthAction, saveSaleAction } from "./actions";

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
  const [override, setOverride] = useState(sale?.fxSource === "MANUAL");
  const [manualRate, setManualRate] = useState(sale?.fxSource === "MANUAL" ? String(sale.rate) : "");
  const [refresh, setRefresh] = useState(false);
  const [live, setLive] = useState<{ currency: SaleCurrency; rate: number; provider: string } | { currency: SaleCurrency; error: string } | null>(null);
  const [liveMap, setLiveMap] = useState<Partial<Record<SaleCurrency, number>>>({});
  const [loadingRate, startRate] = useTransition();

  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      setOpen(false);
    }
  }, [state]);

  const fetchRate = (c: SaleCurrency) => {
    if (c === "USD") return;
    startRate(async () => {
      const r = await liveRateAction(c);
      setLive(r.ok && r.data ? { currency: c, rate: r.data.rate, provider: r.data.provider } : { currency: c, error: r.ok ? "No rate" : r.error });
      if (r.ok && r.data) setLiveMap((m) => ({ ...m, [c]: r.data!.rate }));
    });
  };
  const keepsSavedRate = !!sale && sale.currency === currency && !refresh && !override;
  useEffect(() => {
    if (open && currency !== "USD" && !keepsSavedRate && !override && live?.currency !== currency) fetchRate(currency);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currency, keepsSavedRate, override]);

  const liveRate = live && "rate" in live && live.currency === currency ? live.rate : null;
  const rate = currency === "USD" ? 1 : override ? n(manualRate) : keepsSavedRate ? sale!.rate : liveRate;
  // What arrived: by default the same currency and amount the client sent.
  const receivedCur = rcurTouched ? rcur : currency;
  const receivedAmt = amounts.received.trim() ? n(amounts.received) : receivedCur === currency ? n(amounts.gross) : 0;
  useEffect(() => {
    if (open && receivedCur !== "USD" && receivedCur !== currency && liveMap[receivedCur] == null) {
      liveRateAction(receivedCur).then((r) => r.ok && r.data && setLiveMap((m) => ({ ...m, [receivedCur]: r.data!.rate })));
    }
  }, [open, receivedCur, currency, liveMap]);
  const recvRate = receivedCur === currency ? rate : receivedCur === "USD" ? 1 : (liveMap[receivedCur] ?? null);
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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger === "edit" ? (
          <Button size="sm" variant="ghost" aria-label={`Edit sale ${sale?.client}`}><Pencil className="size-3.5" /></Button>
        ) : (
          <Button><Plus className="size-4" /> Add sale</Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{sale ? "Edit sale" : "Add sale"}</DialogTitle>
          <DialogDescription>
            Amounts are in the billing currency; tax, VAT and fees in the same currency. The USD rate is fetched live when you save and stays with the entry.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-5">
          {state && !state.ok && <FormMessage state={state} />}

          <section className="grid gap-4 sm:grid-cols-3">
            <Field label="Sale date" name="saleDate" type="date" required defaultValue={sale?.saleDate ?? today} errors={fe?.saleDate} />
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
            {options.salespeople.length > 0 && (
              <Field label="Salesperson" name="ownerEmployeeId" errors={fe?.ownerEmployeeId}>
                <NativeSelect id="f-ownerEmployeeId" name="ownerEmployeeId" defaultValue={sale ? (sale.ownerEmployeeId ?? "") : (options.defaultOwnerId ?? "")}>
                  <option value="">— Unassigned / company —</option>
                  {options.salespeople.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.employeeCode})</option>)}
                </NativeSelect>
              </Field>
            )}
            <OptionSelect label="Payment mode" name="paymentMode" options={options.paymentMode} value={text.paymentMode} onChange={setT("paymentMode")} placeholder="e.g. Upsell" />
            <OptionSelect label="Account / channel" name="account" options={options.account} value={text.account} onChange={setT("account")} placeholder="e.g. Lloyds" />
          </section>

          <section className="grid gap-4 sm:grid-cols-3">
            <Field label="Client name" name="client" required maxLength={200} value={text.client} onChange={(e) => onClient(e.target.value)} list="sale-clients" errors={fe?.client} placeholder="Type or pick a client" />
            <datalist id="sale-clients">{clientNames.map((c) => <option key={c} value={c} />)}</datalist>
            <Field label="Phone" name="contactPhone" maxLength={40} value={text.contactPhone} onChange={(e) => setT("contactPhone")(e.target.value)} errors={fe?.contactPhone} />
            <Field label="Email" name="contactEmail" type="email" maxLength={120} value={text.contactEmail} onChange={(e) => setT("contactEmail")(e.target.value)} errors={fe?.contactEmail} />
            <Field label="Project / package / task" name="project" maxLength={200} defaultValue={sale?.project ?? ""} errors={fe?.project} placeholder="e.g. 1 year maintenance" className="sm:col-span-2" />
            <Field label="Website" name="website" maxLength={200} value={text.website} onChange={(e) => setT("website")(e.target.value)} errors={fe?.website} placeholder="example.com" />
            {department === "FREELANCE" && (
              <>
                <OptionSelect label="Platform" name="platform" options={options.platform} value={text.platform} onChange={setT("platform")} placeholder="e.g. Upwork" />
                <Field label="Milestone ID" name="milestoneId" maxLength={40} defaultValue={sale?.milestoneId ?? ""} errors={fe?.milestoneId} placeholder="e.g. M-03" />
              </>
            )}
            {department !== "FREELANCE" && <input type="hidden" name="platform" value={text.platform} />}
          </section>

          <section className="grid gap-4 rounded-lg border p-4 sm:grid-cols-3">
            <h3 className="text-base font-semibold sm:col-span-3">Client sent</h3>
            <Field label="Currency" name="currency" required errors={fe?.currency}>
              <NativeSelect id="f-currency" name="currency" value={currency} onChange={(e) => { setCurrency(e.target.value as SaleCurrency); setRefresh(false); }}>
                {SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}
              </NativeSelect>
            </Field>
            <Field label={`Amount (${sym})`} name="grossAmount" type="number" step="0.01" min={0} inputMode="decimal" required value={amounts.gross} onChange={setAmount("gross")} errors={fe?.grossAmount} />
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Rate to USD</span>
              <div className="flex h-9 items-center gap-2 rounded-md border bg-muted/40 px-3 text-sm tabular-nums">
                {currency === "USD" ? "1.0000 (USD)" : override ? "Manual" : keepsSavedRate ? `${sale!.rate.toFixed(4)} (saved)` : loadingRate ? <Loader2 className="size-4 animate-spin" /> : liveRate ? `${liveRate.toFixed(4)} · live` : "—"}
                {currency !== "USD" && !override && (
                  <button type="button" className="ml-auto text-muted-foreground hover:text-foreground" aria-label="Fetch the live rate again" onClick={() => fetchRate(currency)}>
                    <RefreshCw className="size-3.5" />
                  </button>
                )}
              </div>
              {currency !== "USD" && !override && live && "error" in live && live.currency === currency && <p className="text-xs text-destructive">{live.error}</p>}
              {currency !== "USD" && !override && liveRate && !keepsSavedRate && live && "provider" in live && <p className="text-xs text-muted-foreground">1 {currency} = {liveRate.toFixed(4)} USD · {live.provider}</p>}
            </div>
            <h3 className="mt-2 border-t pt-4 text-base font-semibold sm:col-span-3">Received payment</h3>
            <Field label="Received currency" name="receivedCurrency" required>
              <NativeSelect id="f-rcur" name="receivedCurrency" value={receivedCur} onChange={(e) => { setRcur(e.target.value as SaleCurrency); setRcurTouched(true); }}>
                {SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}
              </NativeSelect>
            </Field>
            <Field label={`Received amount (${rsym})`} name="receivedAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.received} onChange={setAmount("received")} placeholder={receivedCur === currency ? (amounts.gross || "Same as sent") : "Required"} required={receivedCur !== currency} errors={fe?.receivedAmount} hint={receivedCur === currency ? "Leave empty if the full amount arrived" : undefined} />
            <div />
            <Field label={receivedGiven ? `Tax / cut (${rsym}) · auto` : `Tax (${rsym})`} name="taxAmount" type="number" step="0.01" min={0} inputMode="decimal" value={taxValue}
              onChange={(e) => { setTaxTyped(true); setAmount("tax")(e); }} placeholder="0" errors={fe?.taxAmount}
              hint={receivedGiven && expected != null ? `Expected ${formatMoney(expected, receivedCur)} − received ${formatMoney(receivedAmt, receivedCur)}` : undefined} />
            <Field label={`VAT (${rsym})`} name="vatAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.vat} onChange={setAmount("vat")} placeholder="0" errors={fe?.vatAmount} />
            <div />
            <Field label={`Platform / freelancer fee (${rsym})`} name="feeAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.fee} onChange={setAmount("fee")} placeholder="0" errors={fe?.feeAmount} />
            <input type="hidden" name="bankFeeAmount" value={amounts.bankFee} />
            {currency !== "USD" && (
              <div className="grid content-start gap-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="overrideRate" checked={override} onChange={(e) => setOverride(e.target.checked)} className="size-4" />
                  Enter rate manually
                </label>
                {override && <Input aria-label={`1 ${currency} = ? USD`} name="manualRate" type="number" step="0.000001" min={0} inputMode="decimal" required value={manualRate} onChange={(e) => setManualRate(e.target.value)} placeholder={`1 ${currency} = ? USD`} />}
                {sale && sale.currency === currency && !override && (
                  <label className="flex items-center gap-2 text-muted-foreground">
                    <input type="checkbox" name="refreshRate" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} className="size-4" />
                    Use today&apos;s live rate
                  </label>
                )}
              </div>
            )}
          </section>

          <section className="grid gap-4 sm:grid-cols-3">
            <Field label="Delivery date" name="deliveryDate" type="date" defaultValue={sale?.deliveryDate ?? ""} errors={fe?.deliveryDate} />
            <Field label="Payment date" name="paymentDate" type="date" defaultValue={sale?.paymentDate ?? ""} errors={fe?.paymentDate} />
            <Field label="Reference / txn ID" name="reference" maxLength={120} defaultValue={sale?.reference ?? ""} errors={fe?.reference} />
            <Field label="Notes" name="notes" maxLength={500} defaultValue={sale?.notes ?? ""} errors={fe?.notes} className="sm:col-span-3" />
          </section>

          <div className="rounded-md bg-muted/50 px-3 py-2.5 text-sm">
            {amountError ? (
              <span className="text-destructive">{amountError}</span>
            ) : preview ? (
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-muted-foreground">
                  {formatMoney(n(amounts.gross), currency)} sent · {formatMoney(values.gross, receivedCur)} received − deductions {formatMoney(values.tax + values.vat + values.fee + values.bankFee, receivedCur)}{receivedCur !== currency ? "" : ""}
                </span>
                <span className="font-semibold">Net {formatUSD(preview.netUsd)}</span>
              </div>
            ) : (
              <span className="text-muted-foreground">Net USD appears here as you type.</span>
            )}
          </div>

          <div className="flex justify-end">
            <Button type="submit" disabled={saving || !!amountError}>{saving && <Loader2 className="size-4 animate-spin" />} {sale ? "Save changes" : "Add sale"}</Button>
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
