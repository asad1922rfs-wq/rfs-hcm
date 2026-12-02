import Link from "next/link";
import { can, requirePagePermission } from "@/server/auth/session";
import { resolveScope } from "@/server/auth/permissions";
import { assignableEmployees, findDuplicates, getLead, timeline } from "@/server/services/crm";
import { clientOptions } from "@/server/services/invoices";
import { formatMoney } from "@/core/sales/tracking";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/common";
import { formatDate, formatDateTime } from "@/lib/format";
import { ActionButton, ActivityForm, ConvertLeadDialog, LeadFormDialog } from "../../crm-ui";
import { LeadStatusBadge, PriorityText, StageBadge } from "../../badges";
import { Timeline } from "../../timeline";
import { deleteLeadAction } from "../../actions";

export const metadata = { title: "Lead" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("crm.lead.read", "self");
  const lead = await getLead(actor, (await params).id);
  const canManage = can(actor, "crm.lead.manage", "self");
  const canAssign = canManage && resolveScope(actor.grants, "crm.lead.manage") !== "self";
  const open = ["NEW", "CONTACTED", "QUALIFIED"].includes(lead.status);
  const [items, people, clients, dups] = await Promise.all([
    timeline({ leadId: lead.id }),
    canManage ? assignableEmployees(actor, "crm.lead.manage") : [],
    canManage && can(actor, "crm.deal.manage", "self") ? clientOptions() : [],
    findDuplicates(lead, lead.id),
  ]);
  const row = (label: string, value: React.ReactNode) => value ? <div><dt className="text-xs text-muted-foreground">{label}</dt><dd>{value}</dd></div> : null;

  return (
    <>
      <PageHeader
        title={lead.name}
        description={`${lead.code}${lead.companyName ? ` · ${lead.companyName}` : ""} · added ${formatDateTime(lead.createdAt)}`}
        actions={canManage && (
          <>
            {open && can(actor, "crm.deal.manage", "self") && <ConvertLeadDialog leadId={lead.id} title={lead.service ? `${lead.companyName ?? lead.name} — ${lead.service}` : (lead.companyName ?? lead.name)} value={lead.budget} currency={lead.currency} clients={clients} />}
            {lead.status !== "CONVERTED" && <LeadFormDialog lead={lead} people={people} canAssign={canAssign} trigger="edit" />}
            {lead.deals.length === 0 && <ActionButton action={deleteLeadAction.bind(null, lead.id)} label="Delete" icon="trash" confirmText="Delete this lead and its activities?" redirectTo="/crm/leads" />}
          </>
        )}
      />

      {dups.length > 0 && (
        <div className="mb-6 rounded-md border border-amber-400/40 bg-amber-500/10 px-4 py-2.5 text-sm">
          Possible duplicate of: {dups.map((d, i) => <span key={d.id}>{i > 0 && " · "}<Link className="underline" href={d.kind === "lead" ? `/crm/leads/${d.id}` : `/clients/${d.id}`}>{d.label}</Link></span>)}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base">Details <LeadStatusBadge s={lead.status} /> <PriorityText p={lead.priority} /></CardTitle></CardHeader>
          <CardContent>
            <dl className="grid gap-3 text-sm">
              {row("Email", lead.email && <a className="underline" href={`mailto:${lead.email}`}>{lead.email}</a>)}
              {row("Phone / WhatsApp", lead.phone && <a className="underline" href={`https://wa.me/${lead.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">{lead.phone}</a>)}
              {row("Location", [lead.city, lead.country].filter(Boolean).join(", "))}
              {row("Website", lead.website)}
              {row("Source", lead.source)}
              {row("Service", lead.service)}
              {row("Estimated budget", lead.budget != null ? formatMoney(lead.budget, lead.currency) : null)}
              {row("Owner", lead.owner?.fullName ?? "Unassigned")}
              {row("Next follow-up", lead.nextFollowUpAt ? formatDate(d0(lead.nextFollowUpAt)) : null)}
              {row("Lost because", lead.lostReason)}
              {row("Client", lead.client && <Link className="underline" href={`/clients/${lead.client.id}`}>{lead.client.name}</Link>)}
              {lead.deals.length > 0 && row("Deals", <div className="grid gap-1">{lead.deals.map((d) => <Link key={d.id} href={`/crm/deals/${d.id}`} className="flex items-center gap-2 hover:underline">{d.code} · {d.title} <StageBadge s={d.stage} /></Link>)}</div>)}
              {row("Notes", lead.notes && <p className="whitespace-pre-line">{lead.notes}</p>)}
            </dl>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Activity & follow-ups</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            {canManage && lead.status !== "CONVERTED" && <ActivityForm link={{ leadId: lead.id }} people={canAssign ? people : undefined} defaultType="CALL" />}
            <Timeline items={items} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
