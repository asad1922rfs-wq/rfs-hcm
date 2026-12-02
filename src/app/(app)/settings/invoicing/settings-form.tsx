"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import type { InvoiceSettings } from "@/server/services/invoices";
import { saveInvoiceSettingsAction } from "../../invoices/actions";

function Area({ name, label, defaultValue, rows = 4, hint, placeholder }: { name: string; label: string; defaultValue: string; rows?: number; hint?: string; placeholder?: string }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={`f-${name}`}>{label}</Label>
      <Textarea id={`f-${name}`} name={name} rows={rows} defaultValue={defaultValue} placeholder={placeholder} maxLength={1000} className="font-mono text-xs" />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function InvoiceSettingsForm({ s }: { s: InvoiceSettings }) {
  const [state, action] = useActionState(saveInvoiceSettingsAction, null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useEffect(() => {
    if (state?.ok) toast.success(state.message);
  }, [state]);

  return (
    <form action={action} className="grid gap-6">
      {state && !state.ok && <FormMessage state={state} />}
      {!s.saved && <p className="rounded-md border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm">Company details are filled in from invoice INV-1058. Check them, add the bank details for each currency you bill in, and press Save once — invoices can be issued after that.</p>}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Company on the invoice</CardTitle>
          <CardDescription>Printed at the top of every invoice and in the footer.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name" name="issuerName" required defaultValue={s.issuerName} errors={fe?.issuerName} />
          <Field label="VAT number" name="vatNumber" defaultValue={s.vatNumber} errors={fe?.vatNumber} hint='As printed, e.g. "GB VAT 495987013"' />
          <Area name="issuerAddress" label="Address" defaultValue={s.issuerAddress} rows={4} />
          <div className="grid content-start gap-4">
            <Field label="Company registration no." name="companyNumber" defaultValue={s.companyNumber ?? ""} errors={fe?.companyNumber} hint="Optional" />
            <Field label="Email" name="email" type="email" defaultValue={s.email ?? ""} errors={fe?.email} hint="Optional — shown under the address" />
          </div>
          <Field label="Phone" name="phone" defaultValue={s.phone ?? ""} errors={fe?.phone} hint="Optional" />
          <Field label="Website" name="website" defaultValue={s.website ?? ""} errors={fe?.website} hint="Optional" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Numbering &amp; defaults</CardTitle>
          <CardDescription>Numbers are given when an invoice is issued and are never reused. The next number can only move forward.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-4">
          <Field label="Prefix" name="numberPrefix" defaultValue={s.numberPrefix} errors={fe?.numberPrefix} />
          <Field label="Next number" name="nextNumber" type="number" min={1} defaultValue={String(s.nextNumber)} errors={fe?.nextNumber} hint={`Next invoice: ${s.numberPrefix}${s.nextNumber}`} />
          <Field label="Default VAT %" name="defaultTaxRate" type="number" min={0} max={100} step="0.01" defaultValue={String(s.defaultTaxRate)} errors={fe?.defaultTaxRate} hint="Per line; set 0 for clients without VAT" />
          <Field label="Default terms (days)" name="defaultTermsDays" type="number" min={0} max={365} defaultValue={String(s.defaultTermsDays)} errors={fe?.defaultTermsDays} hint="0 = due on the invoice date" />
          <div className="sm:col-span-4"><Area name="footerNote" label="Footer note" defaultValue={s.footerNote} rows={2} hint="{CURRENCY} is replaced with GBP, USD or EUR." /></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bank details by currency</CardTitle>
          <CardDescription>Printed under “Comments” on invoices in that currency, exactly as typed. Stored encrypted. An invoice cannot be issued in a currency that has no bank details here.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-3">
          <Area name="bankGBP" label="GBP (£) account" defaultValue={s.bank.GBP ?? ""} rows={7} placeholder={"Bank name\nAccount name\nIBAN\nSWIFT\nAccount number\nSort code"} />
          <Area name="bankUSD" label="USD ($) account" defaultValue={s.bank.USD ?? ""} rows={7} placeholder={"Bank / Wise / Payoneer\nAccount name\nAccount number, routing (ACH)\nSWIFT"} />
          <Area name="bankEUR" label="EUR (€) account" defaultValue={s.bank.EUR ?? ""} rows={7} placeholder={"Bank / Wise\nAccount name\nIBAN\nSWIFT / BIC"} />
        </CardContent>
      </Card>

      <div><SubmitButton>Save invoice settings</SubmitButton></div>
    </form>
  );
}
