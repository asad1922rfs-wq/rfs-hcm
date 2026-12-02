import { can, requirePagePermission } from "@/server/auth/session";
import { ownerIds } from "@/server/auth/owner-scope";
import { resolveScope } from "@/server/auth/permissions";
import { assignableEmployees, listDeals } from "@/server/services/crm";
import { clientOptions } from "@/server/services/invoices";
import { OPEN_STAGES, weighted } from "@/core/crm/crm";
import { formatMoney, SALE_CURRENCIES } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/common";
import { NativeSelect } from "@/components/form";
import { DealFormDialog, PipelineBoard } from "../crm-ui";

export const metadata = { title: "Pipeline" };

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ owner?: string; q?: string }> }) {
  const actor = await requirePagePermission("crm.deal.read", "self");
  const sp = await searchParams;
  const canManage = can(actor, "crm.deal.manage", "self");
  const canAssign = canManage && resolveScope(actor.grants, "crm.deal.manage") !== "self";
  const q = sp.q?.trim().slice(0, 80) || undefined;
  const [deals, people, clients, manageIds] = await Promise.all([
    listDeals(actor, { ownerId: sp.owner || undefined, q }),
    canManage ? assignableEmployees(actor, "crm.deal.manage") : [],
    canManage ? clientOptions() : [],
    canManage ? ownerIds(actor, "crm.deal.manage") : Promise.resolve([] as string[]),
  ]);
  const open = deals.filter((d) => OPEN_STAGES.includes(d.stage));
  const totals = SALE_CURRENCIES.map((c) => ({ c, v: open.filter((d) => d.currency === c).reduce((s, d) => s + d.value, 0), w: open.filter((d) => d.currency === c).reduce((s, d) => s + weighted(d.value, d.probability), 0) })).filter((t) => t.v > 0);
  const board = deals.map((d) => ({ ...d, canMove: canManage && (manageIds === null || (!!d.ownerEmployeeId && manageIds.includes(d.ownerEmployeeId))) }));

  return (
    <>
      <PageHeader
        title="Pipeline"
        description={`Drag a deal to move it. ${open.length} open deal${open.length === 1 ? "" : "s"}${totals.length ? ` · ${totals.map((t) => `${formatMoney(t.v, t.c)} (weighted ${formatMoney(t.w, t.c)})`).join(" · ")}` : ""}. Won and lost deals stay visible for 90 days.`}
        actions={canManage && <DealFormDialog clients={clients} people={people} canAssign={canAssign} />}
      />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        {canAssign && <NativeSelect name="owner" defaultValue={sp.owner ?? ""} className="h-9 w-44" aria-label="Owner"><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect>}
        <input name="q" defaultValue={q} placeholder="Deal, code or client" className="h-9 w-56 rounded-md border bg-transparent px-3 text-sm" aria-label="Search deals" />
        <Button type="submit" variant="secondary" size="sm" className="h-9">Filter</Button>
      </form>
      <PipelineBoard deals={board} />
    </>
  );
}
