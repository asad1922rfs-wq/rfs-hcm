import Link from "next/link";
import { FolderPlus, Receipt } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { assertOwner } from "@/server/auth/owner-scope";
import { resolveScope } from "@/server/auth/permissions";
import { assignableEmployees, getDeal, timeline } from "@/server/services/crm";
import { clientOptions } from "@/server/services/invoices";
import { DEAL_STAGE_LABEL, weighted } from "@/core/crm/crm";
import { formatMoney } from "@/core/sales/tracking";
import { balanceOf } from "@/core/invoices/calc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/common";
import { formatDate, formatDateTime } from "@/lib/format";
import { ActionButton, ActivityForm, DealFormDialog, StageSelect } from "../../crm-ui";
import { ProjectStatusBadge, StageBadge } from "../../badges";
import { Timeline } from "../../timeline";
import { deleteDealAction, projectFromDealAction } from "../../actions";

export const metadata = { title: "Deal" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("crm.deal.read", "self");
  const deal = await getDeal(actor, (await params).id);
  const canEdit = can(actor, "crm.deal.manage", "self") && (await assertOwner(actor, "crm.deal.manage", deal.ownerEmployeeId, deal.createdById).then(() => true, () => false));
  const canAssign = canEdit && resolveScope(actor.grants, "crm.deal.manage") !== "self";
  const [items, people, clients] = await Promise.all([
    timeline({ dealId: deal.id }),
    canEdit ? assignableEmployees(actor, "crm.deal.manage") : [],
    canEdit ? clientOptions() : [],
  ]);
  const row = (label: string, value: React.ReactNode) => value ? <div><dt className="text-xs text-muted-foreground">{label}</dt><dd>{value}</dd></div> : null;
  const won = deal.stage === "WON";

  return (
    <>
      <PageHeader
        title={deal.title}
        description={`${deal.code} · ${deal.client.name} · ${formatMoney(deal.value, deal.currency)}`}
        actions={
          <>
            {won && can(actor, "project.manage", "self") && (deal.projects.length ? (
              <Button asChild variant="outline"><Link href={`/projects/${deal.projects[0]!.id}`}><FolderPlus className="size-4" /> Open project</Link></Button>
            ) : (
              <ActionButton action={projectFromDealAction.bind(null, deal.id)} label="Create project" icon="plus" variant="default" size="default" redirectTo={(id) => `/projects/${id}`} />
            ))}
            {won && can(actor, "invoice.manage", "all") && <Button asChild variant="outline"><Link href={`/invoices/new?client=${deal.clientId}&deal=${deal.id}`}><Receipt className="size-4" /> Create invoice</Link></Button>}
            {canEdit && <DealFormDialog deal={deal} clients={clients} people={people} canAssign={canAssign} trigger="edit" />}
            {canEdit && !deal.projects.length && !deal.invoices.length && <ActionButton action={deleteDealAction.bind(null, deal.id)} label="Delete" icon="trash" confirmText="Delete this deal and its activities?" redirectTo="/crm/pipeline" />}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base">Deal <StageBadge s={deal.stage} /></CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            {canEdit && <div className="grid gap-1"><span className="text-xs text-muted-foreground">Stage</span><StageSelect dealId={deal.id} stage={deal.stage} /></div>}
            <dl className="grid gap-3 text-sm">
              {row("Client", <Link className="underline" href={`/clients/${deal.clientId}`}>{deal.client.name}</Link>)}
              {row("Value", `${formatMoney(deal.value, deal.currency)} · ${deal.probability}% → ${formatMoney(weighted(deal.value, deal.probability), deal.currency)} weighted`)}
              {row("Expected close", deal.expectedCloseDate ? formatDate(d0(deal.expectedCloseDate)) : null)}
              {row("Owner", deal.owner?.fullName ?? "Unassigned")}
              {row("Services", deal.services)}
              {row("From lead", deal.lead && <Link className="underline" href={`/crm/leads/${deal.lead.id}`}>{deal.lead.code} · {deal.lead.name} ({deal.lead.source})</Link>)}
              {row("In stage since", formatDateTime(deal.stageChangedAt))}
              {row("Won", deal.wonAt ? formatDateTime(deal.wonAt) : null)}
              {row("Lost", deal.lostAt ? `${formatDateTime(deal.lostAt)} — ${deal.lostReason}` : null)}
              {row("Description", deal.description && <p className="whitespace-pre-line">{deal.description}</p>)}
              {deal.projects.length > 0 && row("Project", deal.projects.map((p) => <Link key={p.id} href={`/projects/${p.id}`} className="flex items-center gap-2 hover:underline">{p.code} · {p.name} <ProjectStatusBadge s={p.status} /></Link>))}
              {deal.invoices.length > 0 && row("Invoices", deal.invoices.map((i) => (
                <Link key={i.id} href={`/invoices/${i.id}`} className="block hover:underline">{i.number ?? "Draft"} · {formatMoney(Number(i.total), i.currency)}{i.status !== "DRAFT" && i.status !== "CANCELLED" ? ` · balance ${formatMoney(balanceOf(Number(i.total), Number(i.amountPaid)), i.currency)}` : ""}</Link>
              )))}
            </dl>
            {!won && deal.stage !== "LOST" && <p className="text-xs text-muted-foreground">When the client says yes, set the stage to {DEAL_STAGE_LABEL.WON} to create the project and invoice.</p>}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Activity & follow-ups</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            {canEdit && <ActivityForm link={{ dealId: deal.id, clientId: deal.clientId }} people={canAssign ? people : undefined} />}
            <Timeline items={items} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
