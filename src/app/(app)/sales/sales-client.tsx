"use client";

import { startTransition, useActionState, useEffect, useState, useTransition } from "react";
import { Loader2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FormMessage, NativeSelect } from "@/components/form";
import {
  CURRENCY_SYMBOL, formatMoney, SALE_CURRENCIES, SALES_DEPARTMENT_LABEL, SALES_DEPARTMENTS, saleAmountError, saleUsd,
  type SaleCurrency, type SalesDepartment,
} from "@/core/sales/tracking";
import { formatUSD } from "@/lib/format";
import { deleteSaleAction, liveRateAction, saveSaleAction } from "./actions";

export type SaleFormValues = {
  id: string;
  saleDate: string;
  department: SalesDepartment;
  client: string;
  platform: string | null;
  currency: SaleCurrency;
  gross: number;
  tax: number;
  vat: number;
  fee: number;
  rate: number;
  fxSource: string;
  notes: string | null;
};

const n = (s: string) => (s.trim() === "" ? 0 : Number(s));

/** Add a sale, or edit one (`sale` given). The live rate is shown here and fetched again when saving. */
export function SaleFormDialog({ sale, today, platforms, trigger }: { sale?: SaleFormValues; today: string; platforms: string[]; trigger?: "add" | "edit" }) {
  const [open, setOpen] = useState(false);
  const [state, action, saving] = useActionState(saveSaleAction.bind(null, sale?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;

  const [currency, setCurrency] = useState<SaleCurrency>(sale?.currency ?? "USD");
  const [amounts, setAmounts] = useState({ gross: sale ? String(sale.gross) : "", tax: sale?.tax ? String(sale.tax) : "", vat: sale?.vat ? String(sale.vat) : "", fee: sale?.fee ? String(sale.fee) : "" });
  const [override, setOverride] = useState(sale?.fxSource === "MANUAL");
  const [manualRate, setManualRate] = useState(sale?.fxSource === "MANUAL" ? String(sale.rate) : "");
  const [refresh, setRefresh] = useState(false);
  const [live, setLive] = useState<{ currency: SaleCurrency; rate: number; fetchedAt: string; provider: string } | { currency: SaleCurrency; error: string } | null>(null);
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
      setLive(r.ok && r.data ? { currency: c, ...r.data } : { currency: c, error: r.ok ? "No rate" : r.error });
    });
  };
  // A new entry (or a currency change) shows the current live rate.
  const keepsSavedRate = !!sale && sale.currency === currency && !refresh && !override;
  useEffect(() => {
    if (open && currency !== "USD" && !keepsSavedRate && live?.currency !== currency) fetchRate(currency);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currency, keepsSavedRate]);

  const liveRate = live && "rate" in live && live.currency === currency ? live.rate : null;
  const rate = currency === "USD" ? 1 : override ? n(manualRate) : keepsSavedRate ? sale!.rate : liveRate;
  const values = { gross: n(amounts.gross), tax: n(amounts.tax), vat: n(amounts.vat), fee: n(amounts.fee) };
  const amountError = amounts.gross ? saleAmountError(values) : null;
  const preview = rate && rate > 0 && !amountError && values.gross > 0 ? saleUsd({ ...values, rate }) : null;
  const sym = CURRENCY_SYMBOL[currency];

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => action(fd));
  };
  const setAmount = (k: keyof typeof amounts) => (e: React.ChangeEvent<HTMLInputElement>) => setAmounts((a) => ({ ...a, [k]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger === "edit" ? (
          <Button size="sm" variant="ghost" aria-label={`Edit sale ${sale?.client}`}><Pencil className="size-3.5" /></Button>
        ) : (
          <Button><Plus className="size-4" /> Add sale</Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{sale ? "Edit sale" : "Add daily sale"}</DialogTitle>
          <DialogDescription>
            Enter amounts in the billing currency. Tax, VAT and fees are in the same currency. The exchange rate to USD is fetched live
            when you save and stays saved with the entry.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4">
          {state && !state.ok && <FormMessage state={state} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sale date" name="saleDate" type="date" required max={today} defaultValue={sale?.saleDate ?? today} errors={fe?.saleDate} />
            <Field label="Department" name="department" required errors={fe?.department}>
              <NativeSelect id="f-department" name="department" defaultValue={sale?.department ?? "SUHEB"} required>
                {SALES_DEPARTMENTS.map((d) => <option key={d} value={d}>{SALES_DEPARTMENT_LABEL[d]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Client / Project" name="client" required maxLength={200} defaultValue={sale?.client} errors={fe?.client} placeholder="e.g. Acme Ltd — website order #123" />
            <Field label="Platform / Source" name="platform" maxLength={80} defaultValue={sale?.platform ?? ""} errors={fe?.platform} list="sale-platforms" placeholder="e.g. Upwork, Fiverr, Direct" hint="Optional" />
            <datalist id="sale-platforms">{platforms.map((p) => <option key={p} value={p} />)}</datalist>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Currency" name="currency" required errors={fe?.currency}>
              <NativeSelect id="f-currency" name="currency" value={currency} onChange={(e) => { setCurrency(e.target.value as SaleCurrency); setRefresh(false); }}>
                {SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}
              </NativeSelect>
            </Field>
            <Field label={`Gross amount (${sym})`} name="grossAmount" type="number" step="0.01" min={0} inputMode="decimal" required value={amounts.gross} onChange={setAmount("gross")} errors={fe?.grossAmount} />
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
              {currency !== "USD" && !override && liveRate && !keepsSavedRate && live && "provider" in live && (
                <p className="text-xs text-muted-foreground">1 {currency} = {liveRate.toFixed(4)} USD · {live.provider}</p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={`Tax (${sym})`} name="taxAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.tax} onChange={setAmount("tax")} placeholder="0" errors={fe?.taxAmount} />
            <Field label={`VAT (${sym})`} name="vatAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.vat} onChange={setAmount("vat")} placeholder="0" errors={fe?.vatAmount} />
            <Field label={`Other / platform fee (${sym})`} name="feeAmount" type="number" step="0.01" min={0} inputMode="decimal" value={amounts.fee} onChange={setAmount("fee")} placeholder="0" errors={fe?.feeAmount} hint="Bank charges, platform commission" />
          </div>

          {currency !== "USD" && (
            <div className="grid gap-2 rounded-md border px-3 py-2.5">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="overrideRate" checked={override} onChange={(e) => setOverride(e.target.checked)} className="size-4" />
                Enter the rate manually (e.g. the rate the bank actually paid)
              </label>
              {override && (
                <Field label={`1 ${currency} = ? USD`} name="manualRate" type="number" step="0.000001" min={0} inputMode="decimal" required value={manualRate} onChange={(e) => setManualRate(e.target.value)} errors={fe?.manualRate} />
              )}
              {sale && sale.currency === currency && !override && (
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <input type="checkbox" name="refreshRate" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} className="size-4" />
                  Replace the saved rate ({sale.rate.toFixed(4)}) with today&apos;s live rate
                </label>
              )}
            </div>
          )}

          <Field label="Notes" name="notes" maxLength={500} defaultValue={sale?.notes ?? ""} errors={fe?.notes} placeholder="Optional — invoice no., payment reference…" />

          <div className="rounded-md bg-muted/50 px-3 py-2.5 text-sm">
            {amountError ? (
              <span className="text-destructive">{amountError}</span>
            ) : preview ? (
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-muted-foreground">
                  {formatMoney(values.gross, currency)} → {formatUSD(preview.grossUsd)} − deductions {formatUSD(round(preview.taxUsd + preview.vatUsd + preview.feeUsd))}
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

const round = (x: number) => Math.round(x * 100) / 100;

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
