"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Landmark, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { CURRENCY_SYMBOL, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import type { ActionResult } from "@/server/errors";
import { deleteBankAction, removeCompanyLogoAction, saveBankAction, saveCompanyAction } from "./actions";

function useSaved(state: ActionResult | null, close: () => void) {
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      close();
      router.refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}

export type CompanyValues = {
  id: string; name: string; address: string | null; vatNumber: string | null; companyNumber: string | null; email: string | null; phone: string | null; website: string | null;
  numberPrefix: string; nextNumber: number; defaultTermsDays: number; defaultTaxRate: number; footerNote: string | null; isDefault: boolean; active: boolean; logoPath: string | null;
};

export function CompanyDialog({ company }: { company?: CompanyValues }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(saveCompanyAction.bind(null, company?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useSaved(state, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{company ? <Button variant="outline" size="sm"><Pencil className="size-3.5" /> Edit</Button> : <Button><Plus className="size-4" /> Add company</Button>}</DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{company ? `Edit ${company.name}` : "Add company"}</DialogTitle>
          <DialogDescription>Printed at the top of its invoices. Each company has its own number series. Issued invoices keep the details they were issued with.</DialogDescription>
        </DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          <Field label="Company name" name="name" required maxLength={200} defaultValue={company?.name} errors={fe?.name} className="sm:col-span-2" />
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="f-caddr">Address</Label>
            <Textarea id="f-caddr" name="address" rows={3} maxLength={500} defaultValue={company?.address ?? ""} placeholder={"Street\nCity, Postcode\nCountry"} />
          </div>
          <Field label="VAT number" name="vatNumber" maxLength={60} defaultValue={company?.vatNumber ?? ""} hint='As printed, e.g. "GB VAT 495987013"' />
          <Field label="Company registration no." name="companyNumber" maxLength={60} defaultValue={company?.companyNumber ?? ""} />
          <Field label="Email" name="email" type="email" maxLength={160} defaultValue={company?.email ?? ""} errors={fe?.email} />
          <Field label="Phone" name="phone" maxLength={40} defaultValue={company?.phone ?? ""} />
          <Field label="Website" name="website" maxLength={200} defaultValue={company?.website ?? ""} />
          <div className="grid gap-1.5">
            <Label htmlFor="f-logo">Logo</Label>
            <input id="f-logo" name="logo" type="file" accept="image/png,image/jpeg,image/webp" className="text-sm" />
            <p className="text-xs text-muted-foreground">{company?.logoPath ? "Upload to replace the current logo." : "PNG, JPG or WEBP, under 1 MB. Without one, the main logo is used."}</p>
          </div>
          <Field label="Number prefix" name="numberPrefix" required maxLength={20} defaultValue={company?.numberPrefix ?? "INV-"} errors={fe?.numberPrefix} />
          <Field label="Next number" name="nextNumber" type="number" min={1} required defaultValue={String(company?.nextNumber ?? 1)} errors={fe?.nextNumber} hint={company ? `Next invoice: ${company.numberPrefix}${company.nextNumber}` : undefined} />
          <Field label="Default VAT %" name="defaultTaxRate" type="number" min={0} max={100} step="0.01" defaultValue={String(company?.defaultTaxRate ?? 20)} />
          <Field label="Default terms (days)" name="defaultTermsDays" type="number" min={0} max={365} defaultValue={String(company?.defaultTermsDays ?? 0)} hint="0 = due on the invoice date" />
          <Field label="Footer note" name="footerNote" maxLength={500} defaultValue={company?.footerNote ?? "All fees are listed in {CURRENCY} and are subject to sales tax (as applicable)."} hint="{CURRENCY} becomes GBP, USD or EUR" className="sm:col-span-2" />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isDefault" defaultChecked={company?.isDefault ?? false} className="size-4" /> Default company for new invoices</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={company?.active ?? true} className="size-4" /> Active</label>
          <div className="sm:col-span-2"><SubmitButton>{company ? "Save company" : "Add company"}</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BankDialog({ companyId, bank }: { companyId: string; bank?: { id: string; label: string; currency: SaleCurrency; details: string; isDefault: boolean; active: boolean } }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(saveBankAction.bind(null, companyId, bank?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useSaved(state, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{bank ? <Button variant="ghost" size="sm" aria-label={`Edit ${bank.label}`}><Pencil className="size-3.5" /></Button> : <Button variant="outline" size="sm"><Landmark className="size-3.5" /> Add bank</Button>}</DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{bank ? "Edit bank account" : "Add bank account"}</DialogTitle><DialogDescription>Printed under “Bank details” on the invoice, exactly as typed. Stored encrypted.</DialogDescription></DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          <Field label="Name" name="label" required maxLength={80} defaultValue={bank?.label} placeholder="e.g. Lloyds GBP" errors={fe?.label} />
          <Field label="Currency" name="currency"><NativeSelect id="f-bcur" name="currency" defaultValue={bank?.currency ?? "GBP"}>{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}</NativeSelect></Field>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="f-bdetails">Bank details</Label>
            <Textarea id="f-bdetails" name="details" required rows={7} maxLength={1000} defaultValue={bank?.details ?? ""} className="font-mono text-xs" placeholder={"Bank name\nAccount name\nIBAN\nSWIFT\nAccount number\nSort code / routing"} />
            {fe?.details && <p className="text-xs text-destructive">{fe.details[0]}</p>}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isDefault" defaultChecked={bank?.isDefault ?? false} className="size-4" /> Default for this currency</label>
          {bank && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={bank.active} className="size-4" /> Active</label>}
          <div className="sm:col-span-2"><SubmitButton>Save bank account</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SmallAction({ run, label, confirmText, icon }: { run: () => Promise<ActionResult>; label: string; confirmText: string; icon?: "trash" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="sm" disabled={pending} aria-label={label} onClick={() => {
      if (!confirm(confirmText)) return;
      start(async () => {
        const r = await run();
        if (r.ok) {
          toast.success(r.message);
          router.refresh();
        } else toast.error(r.error);
      });
    }}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : icon === "trash" ? <Trash2 className="size-3.5 text-destructive" /> : null} {icon ? "" : label}
    </Button>
  );
}

export { deleteBankAction, removeCompanyLogoAction };
