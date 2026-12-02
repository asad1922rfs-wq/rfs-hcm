import Link from "next/link";
import { can, requirePagePermission } from "@/server/auth/session";
import { listFollowUps } from "@/server/services/crm";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/common";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DoneToggle } from "../crm-ui";

export const metadata = { title: "Follow-ups" };

const VIEWS = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "upcoming", label: "Upcoming" },
  { key: "done", label: "Done (30 days)" },
] as const;

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<{ view?: string; everyone?: string }> }) {
  const actor = await requirePagePermission("crm.lead.read", "self");
  const sp = await searchParams;
  const view = VIEWS.find((v) => v.key === sp.view)?.key ?? "today";
  const canSeeTeam = can(actor, "crm.deal.read", "team") || can(actor, "crm.lead.read", "team");
  const everyone = canSeeTeam && sp.everyone === "1";
  const rows = await listFollowUps(actor, { view, everyone });
  const q = (v: string, e = everyone) => `/crm/follow-ups?view=${v}${e ? "&everyone=1" : ""}`;

  return (
    <>
      <PageHeader title="Follow-ups" description="Calls, meetings and follow-ups due on leads, deals and clients. Tick them off when done; log the outcome on the lead or deal." />
      <div className="flex flex-wrap items-end justify-between gap-3 border-b">
        <nav className="flex flex-wrap gap-1">
          {VIEWS.map((v) => (
            <Link key={v.key} href={q(v.key)} aria-current={view === v.key ? "page" : undefined}
              className={cn("-mb-px rounded-t-md border border-b-0 px-4 py-2 text-xs font-semibold uppercase tracking-wide", view === v.key ? "border-border bg-card text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {v.label}
            </Link>
          ))}
        </nav>
        {canSeeTeam && <Link href={q(view, !everyone)} className="mb-2 text-sm text-muted-foreground underline">{everyone ? "Show only mine" : "Show my team's too"}</Link>}
      </div>
      {rows.length === 0 ? (
        <div className="mt-4"><EmptyState title={view === "overdue" ? "Nothing overdue 🎉" : "Nothing here"} /></div>
      ) : (
        <Card className="rounded-t-none py-0">
          <ul className="divide-y">
            {rows.map((a) => {
              const overdue = !a.doneAt && a.dueAt && a.dueAt.getTime() < Date.now();
              const link = a.deal ? { href: `/crm/deals/${a.deal.id}`, label: `${a.deal.code} · ${a.deal.title}` } : a.lead ? { href: `/crm/leads/${a.lead.id}`, label: `${a.lead.code} · ${a.lead.name}` } : a.client ? { href: `/clients/${a.client.id}`, label: a.client.name } : null;
              return (
                <li key={a.id} className="flex gap-3 px-4 py-3 text-sm">
                  <DoneToggle id={a.id} done={!!a.doneAt} label={a.subject} />
                  <div className="min-w-0 flex-1">
                    <div className={cn("font-medium", a.doneAt && "text-muted-foreground line-through")}>{a.subject} <span className="ml-1 text-xs font-normal text-muted-foreground">{a.typeLabel}</span></div>
                    {link && <Link href={link.href} className="text-xs text-primary hover:underline">{link.label}</Link>}
                    {a.body && <p className="text-xs text-muted-foreground">{a.body}</p>}
                  </div>
                  <div className={cn("shrink-0 text-right text-xs text-muted-foreground", overdue && "font-medium text-destructive")}>
                    {a.dueAt ? formatDateTime(a.dueAt) : "No date"}
                    {everyone && a.assignee && <div>{a.assignee}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
