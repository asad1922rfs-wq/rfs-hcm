import Link from "next/link";
import { Download } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { resolveScope } from "@/server/auth/permissions";
import { assignableEmployees, listLeads } from "@/server/services/crm";
import { LEAD_SOURCES, LEAD_STATUS_LABEL, LEAD_STATUSES, type LeadStatus } from "@/core/crm/crm";
import { formatMoney } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader } from "@/components/common";
import { NativeSelect } from "@/components/form";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { ImportLeadsDialog, LeadFormDialog } from "../crm-ui";
import { LeadStatusBadge, PriorityText } from "../badges";

export const metadata = { title: "Leads" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ view?: string; status?: string; source?: string; owner?: string; q?: string }> }) {
  const actor = await requirePagePermission("crm.lead.read", "self");
  const sp = await searchParams;
  const canManage = can(actor, "crm.lead.manage", "self");
  const canAssign = canManage && resolveScope(actor.grants, "crm.lead.manage") !== "self";
  const status = LEAD_STATUSES.find((s) => s === sp.status) as LeadStatus | undefined;
  const view = sp.view === "all" ? "all" : "open";
  const source = (LEAD_SOURCES as readonly string[]).includes(sp.source ?? "") ? sp.source : undefined;
  const q = sp.q?.trim().slice(0, 80) || undefined;
  const [leads, people] = await Promise.all([
    listLeads(actor, { status, view, source, ownerId: sp.owner || undefined, q }),
    canManage ? assignableEmployees(actor, "crm.lead.manage") : [],
  ]);
  const today = toDateOnlyString(todayInPKT());
  const tabs = [{ key: "", label: "Open" }, ...LEAD_STATUSES.map((s) => ({ key: s, label: LEAD_STATUS_LABEL[s] })), { key: "all", label: "All" }];
  const active = status ?? (view === "all" ? "all" : "");
  const href = (k: string) => `/crm/leads?${k === "all" ? "view=all" : k ? `status=${k}` : ""}${source ? `&source=${encodeURIComponent(source)}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const exportHref = `/api/v1/reports/leads?${new URLSearchParams({ ...(status ? { status } : {}), view, ...(source ? { source } : {}), ...(q ? { q } : {}) }).toString()}`;

  return (
    <>
      <PageHeader
        title="Leads"
        description="Prospects from marketing and sales. Qualify them, schedule follow-ups and convert the good ones into deals on the pipeline."
        actions={
          <>
            <Button asChild variant="outline"><a href={exportHref}><Download className="size-4" /> Export</a></Button>
            {canManage && <ImportLeadsDialog people={people} canAssign={canAssign} />}
            {canManage && <LeadFormDialog people={people} canAssign={canAssign} />}
          </>
        }
      />

      <div className="flex flex-wrap items-end justify-between gap-3 border-b">
        <nav className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <Link key={t.key || "open"} href={href(t.key)} aria-current={active === t.key ? "page" : undefined}
              className={cn("-mb-px rounded-t-md border border-b-0 px-3 py-2 text-xs font-semibold uppercase tracking-wide", active === t.key ? "border-border bg-card text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {t.label}
            </Link>
          ))}
        </nav>
        <form className="mb-2 flex flex-wrap gap-2" role="search">
          {status && <input type="hidden" name="status" value={status} />}
          {view === "all" && <input type="hidden" name="view" value="all" />}
          <NativeSelect name="source" defaultValue={source ?? ""} className="h-9 w-36" aria-label="Source"><option value="">All sources</option>{LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</NativeSelect>
          {canAssign && <NativeSelect name="owner" defaultValue={sp.owner ?? ""} className="h-9 w-40" aria-label="Owner"><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect>}
          <input name="q" defaultValue={q} placeholder="Name, company, email, phone" className="h-9 w-56 rounded-md border bg-transparent px-3 text-sm" aria-label="Search leads" />
          <Button type="submit" variant="secondary" size="sm" className="h-9">Search</Button>
        </form>
      </div>

      {leads.length === 0 ? (
        <div className="mt-4"><EmptyState title="No leads here" description={canManage ? "Add a lead, or import a CSV / Excel list." : undefined} /></div>
      ) : (
        <Card className="rounded-t-none py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Lead</TableHead>
                <TableHead className="hidden md:table-cell">Contact</TableHead>
                <TableHead className="hidden sm:table-cell">Source</TableHead>
                <TableHead className="hidden lg:table-cell">Owner</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden sm:table-cell">Follow-up</TableHead>
                <TableHead className="hidden text-right xl:table-cell">Budget</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leads.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <Link href={`/crm/leads/${l.id}`} className="font-medium hover:underline">{l.name}</Link>
                    <span className="block text-xs text-muted-foreground">{l.code}{l.companyName ? ` · ${l.companyName}` : ""}{l.service ? ` · ${l.service}` : ""}</span>
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">{l.email ?? "—"}{l.phone && <span className="block text-xs text-muted-foreground">{l.phone}</span>}</TableCell>
                  <TableCell className="hidden sm:table-cell">{l.source}</TableCell>
                  <TableCell className="hidden lg:table-cell">{l.owner ?? <span className="text-muted-foreground">Unassigned</span>}</TableCell>
                  <TableCell><LeadStatusBadge s={l.status} /><span className="ml-2"><PriorityText p={l.priority} /></span></TableCell>
                  <TableCell className={cn("hidden whitespace-nowrap sm:table-cell", l.nextFollowUpAt && l.nextFollowUpAt < today && ["NEW", "CONTACTED", "QUALIFIED"].includes(l.status) && "font-medium text-destructive")}>
                    {l.nextFollowUpAt ? formatDate(d0(l.nextFollowUpAt)) : "—"}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums xl:table-cell">{l.budget != null ? formatMoney(l.budget, l.currency) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}
