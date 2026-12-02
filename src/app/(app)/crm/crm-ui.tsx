"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CalendarClock, CheckCircle2, Circle, Loader2, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import {
  ACTIVITY_LABEL, ACTIVITY_TYPES, DEAL_STAGE_LABEL, DEAL_STAGES, LEAD_SOURCES, LEAD_STATUS_LABEL, PRIORITIES, PRIORITY_LABEL, STAGE_PROBABILITY, weighted,
  type DealStage, type LeadStatus, type Priority,
} from "@/core/crm/crm";
import { CURRENCY_SYMBOL, formatMoney, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import type { ActionResult } from "@/server/errors";
import type { ImportResult } from "@/server/services/crm";
import { addActivityAction, activityDoneAction, convertLeadAction, importLeadsAction, moveDealAction, saveDealAction, saveLeadAction } from "./actions";
import { STAGE_TONE } from "./badges";
import { cn } from "@/lib/utils";

type Person = { id: string; fullName: string };
type ClientOption = { id: string; name: string; currency: SaleCurrency };

/** Closes the dialog and refreshes on success; optional redirect to the new record. */
function useSaved<T>(state: ActionResult<T> | null, close: () => void, redirect?: (data: T) => string) {
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      close();
      if (redirect && state.data) router.push(redirect(state.data));
      else router.refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}

/** A button that runs a bound server action after an optional confirm, then refreshes or redirects. */
export function ActionButton({ action, label, confirmText, icon, variant = "outline", size = "sm", redirectTo, prompt: promptText }: {
  action: (input?: string) => Promise<ActionResult<{ id: string } | undefined>>; label: string; confirmText?: string; icon?: "trash" | "plus" | "check";
  variant?: React.ComponentProps<typeof Button>["variant"]; size?: React.ComponentProps<typeof Button>["size"]; redirectTo?: string | ((id: string) => string); prompt?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const Icon = icon === "trash" ? Trash2 : icon === "plus" ? Plus : icon === "check" ? CheckCircle2 : null;
  return (
    <Button variant={variant} size={size} disabled={pending} onClick={() => {
      let input: string | undefined;
      if (promptText) {
        const v = prompt(promptText);
        if (v === null) return;
        input = v;
      } else if (confirmText && !confirm(confirmText)) return;
      start(async () => {
        const r = await action(input);
        if (!r.ok) return void toast.error(r.error);
        toast.success(r.message);
        if (redirectTo) router.push(typeof redirectTo === "string" ? redirectTo : redirectTo(r.data?.id ?? ""));
        else router.refresh();
      });
    }}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : Icon ? <Icon className="size-3.5" /> : null} {label}
    </Button>
  );
}

// ───────────── Leads ─────────────

export type LeadValues = {
  id: string; name: string; companyName: string | null; email: string | null; phone: string | null; country: string | null; city: string | null; website: string | null;
  source: string; service: string | null; budget: number | null; currency: SaleCurrency; ownerEmployeeId: string | null; status: LeadStatus; priority: Priority;
  notes: string | null; nextFollowUpAt: string | null; lostReason: string | null;
};

export function LeadFormDialog({ lead, people, canAssign, trigger = "add" }: { lead?: LeadValues; people: Person[]; canAssign: boolean; trigger?: "add" | "edit" }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(saveLeadAction.bind(null, lead?.id ?? null), null);
  const [status, setStatus] = useState<LeadStatus>(lead?.status === "CONVERTED" ? "QUALIFIED" : (lead?.status ?? "NEW"));
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  const dup = state && !state.ok && state.error.startsWith("Possible duplicate");
  useSaved(state, () => setOpen(false), lead ? undefined : (d) => `/crm/leads/${d.id}`);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger === "edit" ? <Button variant="outline" size="sm"><Pencil className="size-3.5" /> Edit</Button> : <Button><Plus className="size-4" /> Add lead</Button>}</DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{lead ? "Edit lead" : "Add lead"}</DialogTitle>
          <DialogDescription>Leads with the same email, phone or company as an existing lead or client are flagged before saving.</DialogDescription>
        </DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-3">
          {state && !state.ok && <div className="sm:col-span-3"><FormMessage state={state} /></div>}
          <Field label="Name" name="name" required maxLength={160} defaultValue={lead?.name} errors={fe?.name} />
          <Field label="Company" name="companyName" maxLength={200} defaultValue={lead?.companyName ?? ""} />
          <Field label="Email" name="email" type="email" maxLength={160} defaultValue={lead?.email ?? ""} errors={fe?.email} />
          <Field label="Phone / WhatsApp" name="phone" maxLength={40} defaultValue={lead?.phone ?? ""} />
          <Field label="Country" name="country" maxLength={80} defaultValue={lead?.country ?? ""} />
          <Field label="City" name="city" maxLength={80} defaultValue={lead?.city ?? ""} />
          <Field label="Website" name="website" maxLength={200} defaultValue={lead?.website ?? ""} />
          <Field label="Source" name="source" required>
            <NativeSelect id="f-source" name="source" defaultValue={lead?.source ?? "Website"}>{LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</NativeSelect>
          </Field>
          <Field label="Service interested in" name="service" maxLength={200} defaultValue={lead?.service ?? ""} placeholder="e.g. Website + SEO" />
          <Field label="Estimated budget" name="budget" type="number" min={0} step="0.01" defaultValue={lead?.budget != null ? String(lead.budget) : ""} errors={fe?.budget} />
          <Field label="Currency" name="currency">
            <NativeSelect id="f-currency" name="currency" defaultValue={lead?.currency ?? "GBP"}>{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}</NativeSelect>
          </Field>
          <Field label="Owner" name="ownerEmployeeId" hint={canAssign ? undefined : "Your leads are assigned to you"}>
            <NativeSelect id="f-ownerEmployeeId" name="ownerEmployeeId" defaultValue={lead?.ownerEmployeeId ?? ""} disabled={!canAssign}>
              <option value="">{canAssign ? "— Unassigned —" : "Me"}</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Status" name="status">
            <NativeSelect id="f-status" name="status" value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)}>
              {(["NEW", "CONTACTED", "QUALIFIED", "LOST"] as const).map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Priority" name="priority">
            <NativeSelect id="f-priority" name="priority" defaultValue={lead?.priority ?? "MEDIUM"}>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</NativeSelect>
          </Field>
          <Field label="Next follow-up" name="nextFollowUpAt" type="date" defaultValue={lead?.nextFollowUpAt ?? ""} hint="Creates a follow-up reminder for the owner" />
          {status === "LOST" && <Field label="Why lost?" name="lostReason" required maxLength={500} defaultValue={lead?.lostReason ?? ""} className="sm:col-span-3" />}
          <div className="grid gap-1.5 sm:col-span-3">
            <Label htmlFor="f-notes">Notes</Label>
            <Textarea id="f-notes" name="notes" rows={3} maxLength={10_000} defaultValue={lead?.notes ?? ""} />
          </div>
          {dup && <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="allowDuplicate" className="size-4" /> Save anyway — this is a different person</label>}
          <div className="sm:col-span-3"><SubmitButton>{lead ? "Save lead" : "Add lead"}</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConvertLeadDialog({ leadId, title, value, currency, clients }: { leadId: string; title: string; value: number | null; currency: SaleCurrency; clients: ClientOption[] }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(convertLeadAction.bind(null, leadId), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useSaved(state, () => setOpen(false), (d) => `/crm/deals/${d.id}`);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button><CheckCircle2 className="size-4" /> Convert to deal</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Convert to deal</DialogTitle>
          <DialogDescription>Creates the client (or uses the one you pick) and opens a deal in Discovery on the pipeline. Open follow-ups move to the deal.</DialogDescription>
        </DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          <Field label="Deal title" name="title" required defaultValue={title} maxLength={200} className="sm:col-span-2" errors={fe?.title} />
          <Field label="Value" name="value" type="number" min={0} step="0.01" required defaultValue={value != null ? String(value) : ""} errors={fe?.value} />
          <Field label="Currency" name="currency"><NativeSelect id="f-cur" name="currency" defaultValue={currency}>{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</NativeSelect></Field>
          <Field label="Expected close" name="expectedCloseDate" type="date" />
          <Field label="Client" name="clientId" hint="Leave on “New client” to create one from the lead">
            <NativeSelect id="f-clientId" name="clientId" defaultValue=""><option value="">New client (or matching email / name)</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect>
          </Field>
          <div className="sm:col-span-2"><SubmitButton>Convert</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ImportLeadsDialog({ people, canAssign }: { people: Person[]; canAssign: boolean }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [state, action] = useActionState(importLeadsAction, null);
  const result: ImportResult | null = state?.ok && state.data ? state.data : null;
  useEffect(() => {
    if (state?.ok) router.refresh();
  }, [state, router]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline"><Upload className="size-4" /> Import</Button></DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import leads</DialogTitle>
          <DialogDescription>
            CSV or Excel (.xlsx), first row = column names. Recognised columns: Name, Company, Email, Phone, Country, City, Website, Source, Service, Budget, Notes.
            Leads that match an existing lead or client are skipped and listed.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-3">
          {state && !state.ok && <div className="sm:col-span-3"><FormMessage state={state} /></div>}
          <div className="grid gap-1.5 sm:col-span-3">
            <Label htmlFor="f-file">File</Label>
            <input id="f-file" name="file" type="file" accept=".csv,.xlsx,text/csv" required className="text-sm" />
          </div>
          <Field label="Source (if no column)" name="source"><NativeSelect id="f-isource" name="source" defaultValue="Other">{LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</NativeSelect></Field>
          <Field label="Currency" name="currency"><NativeSelect id="f-icur" name="currency" defaultValue="GBP">{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</NativeSelect></Field>
          <Field label="Assign to" name="ownerEmployeeId">
            <NativeSelect id="f-iowner" name="ownerEmployeeId" defaultValue="" disabled={!canAssign}><option value="">{canAssign ? "— Unassigned —" : "Me"}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect>
          </Field>
          <div className="sm:col-span-3"><SubmitButton>Import</SubmitButton></div>
        </form>
        {result && (
          <div className="grid gap-2 rounded-md border p-3 text-sm">
            <p className="font-medium">{result.created} imported · {result.duplicates.length} skipped as duplicates · {result.errors.length} with errors</p>
            {[...result.duplicates, ...result.errors].length > 0 && (
              <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-xs text-muted-foreground">{[...result.duplicates, ...result.errors].map((x) => <li key={x}>{x}</li>)}</ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Deals ─────────────

export type DealValues = {
  id: string; title: string; clientId: string; value: number; currency: SaleCurrency; probability: number; expectedCloseDate: string | null;
  ownerEmployeeId: string | null; services: string | null; description: string | null;
};

export function DealFormDialog({ deal, clients, people, canAssign, trigger = "add" }: { deal?: DealValues; clients: ClientOption[]; people: Person[]; canAssign: boolean; trigger?: "add" | "edit" }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(saveDealAction.bind(null, deal?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useSaved(state, () => setOpen(false), deal ? undefined : (d) => `/crm/deals/${d.id}`);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger === "edit" ? <Button variant="outline" size="sm"><Pencil className="size-3.5" /> Edit</Button> : <Button><Plus className="size-4" /> Add deal</Button>}</DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{deal ? "Edit deal" : "Add deal"}</DialogTitle><DialogDescription>New deals start in Discovery. Move them on the pipeline board.</DialogDescription></DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          <Field label="Title" name="title" required maxLength={200} defaultValue={deal?.title} errors={fe?.title} className="sm:col-span-2" />
          <Field label="Client" name="clientId" required errors={fe?.clientId} hint={clients.length ? undefined : "Add the client on the Clients page first"}>
            <NativeSelect id="f-dclient" name="clientId" defaultValue={deal?.clientId ?? ""} required><option value="">— Choose —</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect>
          </Field>
          <Field label="Owner" name="ownerEmployeeId">
            <NativeSelect id="f-downer" name="ownerEmployeeId" defaultValue={deal?.ownerEmployeeId ?? ""} disabled={!canAssign}><option value="">{canAssign ? "— Unassigned —" : "Me"}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect>
          </Field>
          <Field label="Value" name="value" type="number" min={0} step="0.01" required defaultValue={deal ? String(deal.value) : ""} errors={fe?.value} />
          <Field label="Currency" name="currency"><NativeSelect id="f-dcur" name="currency" defaultValue={deal?.currency ?? "GBP"}>{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}</NativeSelect></Field>
          <Field label="Probability %" name="probability" type="number" min={0} max={100} defaultValue={String(deal?.probability ?? STAGE_PROBABILITY.DISCOVERY)} errors={fe?.probability} />
          <Field label="Expected close" name="expectedCloseDate" type="date" defaultValue={deal?.expectedCloseDate ?? ""} />
          <Field label="Services" name="services" maxLength={300} defaultValue={deal?.services ?? ""} className="sm:col-span-2" placeholder="e.g. Website, SEO, hosting" />
          <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="f-ddesc">Description</Label><Textarea id="f-ddesc" name="description" rows={3} maxLength={10_000} defaultValue={deal?.description ?? ""} /></div>
          <div className="sm:col-span-2"><SubmitButton>{deal ? "Save deal" : "Add deal"}</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

async function moveWithReason(id: string, stage: DealStage): Promise<ActionResult | null> {
  let reason: string | undefined;
  if (stage === "LOST") {
    const r = prompt("Why was this deal lost?");
    if (!r?.trim()) return null;
    reason = r;
  }
  return moveDealAction(id, stage, reason);
}

export function StageSelect({ dealId, stage }: { dealId: string; stage: DealStage }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <NativeSelect aria-label="Stage" value={stage} disabled={pending} className="w-48" onChange={(e) => {
      const next = e.target.value as DealStage;
      start(async () => {
        const r = await moveWithReason(dealId, next);
        if (!r) return;
        if (r.ok) toast.success(r.message);
        else toast.error(r.error);
        router.refresh();
      });
    }}>
      {DEAL_STAGES.map((s) => <option key={s} value={s}>{DEAL_STAGE_LABEL[s]}</option>)}
    </NativeSelect>
  );
}

export type BoardDeal = {
  id: string; code: string; title: string; client: { name: string }; stage: DealStage; value: number; currency: SaleCurrency; probability: number;
  expectedCloseDate: string | null; owner: string | null; openActivities: number; canMove: boolean;
};

/** Kanban board: drag a card to another column (or use the menu on narrow screens). Column totals per currency. */
export function PipelineBoard({ deals: initial }: { deals: BoardDeal[] }) {
  const router = useRouter();
  const [deals, setDeals] = useState(initial);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<DealStage | null>(null);
  const [, start] = useTransition();
  useEffect(() => setDeals(initial), [initial]);
  const columns = useMemo(() => DEAL_STAGES.map((stage) => {
    const list = deals.filter((d) => d.stage === stage);
    const totals = SALE_CURRENCIES.map((c) => ({ c, v: list.filter((d) => d.currency === c).reduce((s, d) => s + d.value, 0), w: list.filter((d) => d.currency === c).reduce((s, d) => s + weighted(d.value, d.probability), 0) })).filter((t) => t.v > 0);
    return { stage, list, totals };
  }), [deals]);

  const drop = (stage: DealStage, id: string | null = dragging) => {
    setDragging(null);
    setOver(null);
    const deal = deals.find((d) => d.id === id);
    if (!deal || deal.stage === stage || !deal.canMove) return;
    start(async () => {
      const prev = deals;
      setDeals((ds) => ds.map((d) => (d.id === id ? { ...d, stage } : d)));
      const r = await moveWithReason(deal.id, stage);
      if (!r || !r.ok) {
        setDeals(prev);
        if (r && !r.ok) toast.error(r.error);
        return;
      }
      toast.success(r.message);
      router.refresh();
    });
  };

  return (
    <div className="flex gap-3 overflow-x-auto pb-4">
      {columns.map(({ stage, list, totals }) => (
        <section
          key={stage}
          onDragOver={(e) => { e.preventDefault(); setOver(stage); }}
          onDragLeave={() => setOver((o) => (o === stage ? null : o))}
          onDrop={() => drop(stage)}
          className={cn("flex w-72 shrink-0 flex-col rounded-lg border bg-muted/30", over === stage && "ring-2 ring-primary")}
        >
          <header className="border-b px-3 py-2">
            <div className="flex items-center justify-between">
              <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STAGE_TONE[stage])}>{DEAL_STAGE_LABEL[stage]}</span>
              <span className="text-xs text-muted-foreground">{list.length}</span>
            </div>
            <div className="mt-1 min-h-4 text-[11px] text-muted-foreground">
              {totals.length ? totals.map((t) => `${formatMoney(t.v, t.c)}${stage !== "WON" && stage !== "LOST" ? ` (≈${formatMoney(t.w, t.c)})` : ""}`).join(" · ") : "—"}
            </div>
          </header>
          <div className="grid min-h-24 content-start gap-2 p-2">
            {list.map((d) => (
              <article
                key={d.id}
                draggable={d.canMove}
                onDragStart={() => setDragging(d.id)}
                onDragEnd={() => { setDragging(null); setOver(null); }}
                className={cn("rounded-md border bg-card p-2.5 text-sm shadow-xs", d.canMove && "cursor-grab active:cursor-grabbing", dragging === d.id && "opacity-50")}
              >
                <Link href={`/crm/deals/${d.id}`} className="font-medium leading-snug hover:underline">{d.title}</Link>
                <div className="text-xs text-muted-foreground">{d.client.name}</div>
                <div className="mt-1.5 flex items-center justify-between">
                  <span className="font-semibold tabular-nums">{formatMoney(d.value, d.currency)}</span>
                  <span className="text-[11px] text-muted-foreground">{d.probability}%</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{d.owner ?? "Unassigned"}</span>
                  {d.expectedCloseDate && <span className="inline-flex items-center gap-1"><CalendarClock className="size-3" />{new Date(`${d.expectedCloseDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })}</span>}
                </div>
                {d.canMove && (
                  <NativeSelect aria-label={`Move ${d.title}`} value={d.stage} className="mt-2 h-7 text-xs md:hidden" onChange={(e) => drop(e.target.value as DealStage, d.id)}>
                    {DEAL_STAGES.map((s) => <option key={s} value={s}>{DEAL_STAGE_LABEL[s]}</option>)}
                  </NativeSelect>
                )}
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ───────────── Activities ─────────────

export function ActivityForm({ link, people, defaultType = "NOTE" }: { link: { leadId?: string; dealId?: string; clientId?: string; projectId?: string }; people?: Person[]; defaultType?: (typeof ACTIVITY_TYPES)[number] }) {
  const [state, action] = useActionState(addActivityAction, null);
  const [type, setType] = useState<(typeof ACTIVITY_TYPES)[number]>(defaultType);
  const [formKey, setFormKey] = useState(0);
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      setFormKey((k) => k + 1);
      router.refresh();
    }
  }, [state, router]);
  const scheduled = type === "FOLLOW_UP" || type === "MEETING" || type === "CALL";
  return (
    <form key={formKey} action={action} className="grid gap-3 rounded-lg border p-3">
      {state && !state.ok && <FormMessage state={state} />}
      {Object.entries(link).map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}
      <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
        <NativeSelect name="type" aria-label="Type" value={type} onChange={(e) => setType(e.target.value as (typeof ACTIVITY_TYPES)[number])}>
          {ACTIVITY_TYPES.map((t) => <option key={t} value={t}>{ACTIVITY_LABEL[t]}</option>)}
        </NativeSelect>
        <input name="subject" required maxLength={200} placeholder={type === "FOLLOW_UP" ? "What to follow up on" : "Subject, e.g. Discussed pricing"} className="h-9 rounded-md border bg-transparent px-3 text-sm" aria-label="Subject" />
      </div>
      <Textarea name="body" rows={2} maxLength={10_000} placeholder="Details (optional)" aria-label="Details" />
      <div className="flex flex-wrap items-end gap-3">
        {scheduled && (
          <label className="grid gap-1 text-xs text-muted-foreground">Due<input type="datetime-local" name="dueAt" className="h-9 rounded-md border bg-transparent px-2 text-sm text-foreground" /></label>
        )}
        {people && people.length > 0 && (
          <label className="grid gap-1 text-xs text-muted-foreground">Assign to
            <NativeSelect name="assigneeEmployeeId" defaultValue="" className="w-48"><option value="">Me</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect>
          </label>
        )}
        {scheduled && <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="done" className="size-4" /> Already done</label>}
        <div className="ml-auto"><SubmitButton>{scheduled ? "Save" : "Log"}</SubmitButton></div>
      </div>
    </form>
  );
}

export function DoneToggle({ id, done, label }: { id: string; done: boolean; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" aria-label={done ? `Reopen ${label}` : `Mark ${label} done`} disabled={pending} className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground disabled:opacity-50"
      onClick={() => start(async () => {
        const r = await activityDoneAction(id, !done);
        if (r.ok) router.refresh();
        else toast.error(r.error);
      })}>
      {pending ? <Loader2 className="size-4 animate-spin" /> : done ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Circle className="size-4" />}
    </button>
  );
}
