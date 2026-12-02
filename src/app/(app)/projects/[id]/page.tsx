import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { can, requirePagePermission } from "@/server/auth/session";
import { resolveScope } from "@/server/auth/permissions";
import { timeline } from "@/server/services/crm";
import { clientOptions } from "@/server/services/invoices";
import { getProject, teamCandidates } from "@/server/services/projects";
import { TASK_STATUS_LABEL, TASK_STATUSES, type Priority, type ProjectStatus, type TaskStatus } from "@/core/crm/crm";
import { balanceOf, displayStatus } from "@/core/invoices/calc";
import { formatMoney } from "@/core/sales/tracking";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/common";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { PriorityText, Progress, ProjectStatusBadge } from "../../crm/badges";
import { ActionButton, ActivityForm } from "../../crm/crm-ui";
import { Timeline } from "../../crm/timeline";
import { InvoiceStatusBadge } from "../../invoices/status";
import { MilestoneDialog, ProjectFormDialog, TaskDialog, TaskStatusSelect, TeamDialog } from "../project-ui";
import { deleteMilestoneAction, deleteTaskAction, invoiceMilestoneAction, milestoneDoneAction } from "../actions";

export const metadata = { title: "Project" };

const iso = (d: Date | null) => (d ? toDateOnlyString(d) : null);

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("project.read", "self");
  const p = await getProject(actor, (await params).id);
  const manage = p.canManage;
  const canInvoice = can(actor, "invoice.manage", "all");
  const [items, clients, people] = await Promise.all([
    timeline({ projectId: p.id }),
    manage ? clientOptions() : [],
    manage ? teamCandidates() : [],
  ]);
  const team = p.members.map((m) => ({ id: m.employee.id, fullName: m.employee.fullName }));
  const today = toDateOnlyString(todayInPKT());
  const n = (v: unknown) => (v == null ? null : Number(v));

  return (
    <>
      <PageHeader
        title={p.name}
        description={`${p.code} · ${p.client.name}${p.contractValue != null ? ` · ${formatMoney(Number(p.contractValue), p.currency)}` : ""}`}
        actions={manage && (
          <>
            <TeamDialog projectId={p.id} members={p.members.map((m) => ({ employeeId: m.employeeId, role: m.role }))} people={people} />
            <ProjectFormDialog
              trigger="edit" clients={clients} people={people} canPickManager={resolveScope(actor.grants, "project.manage") !== "self"}
              project={{
                id: p.id, name: p.name, clientId: p.clientId, dealId: p.dealId, description: p.description, contractValue: n(p.contractValue), currency: p.currency,
                managerEmployeeId: p.managerEmployeeId, status: p.status as ProjectStatus, startDate: iso(p.startDate), deadline: iso(p.deadline), paymentTerms: p.paymentTerms,
              }}
            />
          </>
        )}
      />

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base">Overview <ProjectStatusBadge s={p.status as ProjectStatus} /></CardTitle></CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <Progress value={p.progress} />
            <div className="grid grid-cols-2 gap-2">
              <div><div className="text-xs text-muted-foreground">Start</div>{p.startDate ? formatDate(p.startDate) : "—"}</div>
              <div><div className="text-xs text-muted-foreground">Deadline</div><span className={cn(p.deadline && iso(p.deadline)! < today && !["COMPLETED", "CANCELLED"].includes(p.status) && "font-medium text-destructive")}>{p.deadline ? formatDate(p.deadline) : "—"}</span></div>
              <div><div className="text-xs text-muted-foreground">Manager</div>{p.manager?.fullName ?? "—"}</div>
              <div><div className="text-xs text-muted-foreground">Client</div><Link className="underline" href={`/clients/${p.clientId}`}>{p.client.name}</Link></div>
            </div>
            {p.deal && <div><div className="text-xs text-muted-foreground">From deal</div><Link className="underline" href={`/crm/deals/${p.deal.id}`}>{p.deal.code} · {p.deal.title}</Link></div>}
            {p.paymentTerms && <div><div className="text-xs text-muted-foreground">Payment terms</div>{p.paymentTerms}</div>}
            {p.description && <p className="whitespace-pre-line text-muted-foreground">{p.description}</p>}
            <div>
              <div className="mb-1 text-xs text-muted-foreground">Team ({p.members.length})</div>
              <ul className="grid gap-1">{p.members.map((m) => <li key={m.id}>{m.employee.fullName}<span className="text-xs text-muted-foreground">{m.role ? ` · ${m.role}` : m.employee.designation ? ` · ${m.employee.designation.title}` : ""}</span></li>)}</ul>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2 gap-0 pb-0">
          <CardHeader className="flex flex-row items-center justify-between pb-3"><CardTitle className="text-base">Milestones</CardTitle>{manage && <MilestoneDialog projectId={p.id} currency={p.currency} />}</CardHeader>
          {p.milestones.length === 0 ? <CardContent className="pb-6 text-sm text-muted-foreground">No milestones yet.</CardContent> : (
            <Table>
              <TableBody>
                {p.milestones.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="w-8">{m.doneAt ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Circle className="size-4 text-muted-foreground" />}</TableCell>
                    <TableCell><div className={cn("font-medium", m.doneAt && "text-muted-foreground line-through")}>{m.title}</div><div className="text-xs text-muted-foreground">{m.dueDate ? `Due ${formatDate(m.dueDate)}` : "No date"}{m.doneAt ? ` · reached ${formatDate(m.doneAt)}` : ""}</div></TableCell>
                    <TableCell className="text-right tabular-nums">{m.amount != null ? formatMoney(Number(m.amount), p.currency) : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {manage && <ActionButton action={milestoneDoneAction.bind(null, p.id, m.id, !m.doneAt)} label={m.doneAt ? "Reopen" : "Reached"} variant="ghost" icon={m.doneAt ? undefined : "check"} />}
                      {canInvoice && m.amount != null && <ActionButton action={invoiceMilestoneAction.bind(null, p.id, m.id)} label="Invoice" variant="ghost" redirectTo={(id) => `/invoices/${id}`} />}
                      {manage && <MilestoneDialog projectId={p.id} currency={p.currency} milestone={{ id: m.id, title: m.title, dueDate: iso(m.dueDate), amount: n(m.amount) }} />}
                      {manage && <ActionButton action={deleteMilestoneAction.bind(null, p.id, m.id)} label="" icon="trash" variant="ghost" confirmText={`Delete milestone "${m.title}"?`} />}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>

      <Card className="mb-6 gap-0 pb-0">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base">Tasks <span className="ml-1 text-sm font-normal text-muted-foreground">{TASK_STATUSES.map((s) => `${p.tasks.filter((t) => t.status === s).length} ${TASK_STATUS_LABEL[s].toLowerCase()}`).join(" · ")}</span></CardTitle>
          {manage && <TaskDialog projectId={p.id} team={team} milestones={p.milestones.map((m) => ({ id: m.id, title: m.title }))} />}
        </CardHeader>
        {p.tasks.length === 0 ? <CardContent className="pb-6 text-sm text-muted-foreground">No tasks yet.</CardContent> : (
          <Table>
            <TableHeader><TableRow><TableHead>Task</TableHead><TableHead className="hidden sm:table-cell">Assignee</TableHead><TableHead className="hidden md:table-cell">Due</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {p.tasks.map((t) => {
                const mine = !!actor.employeeId && t.assigneeEmployeeId === actor.employeeId;
                const due = iso(t.dueDate);
                return (
                  <TableRow key={t.id}>
                    <TableCell>
                      <div className={cn("font-medium", t.status === "DONE" && "text-muted-foreground line-through")}>{t.title}</div>
                      <div className="text-xs text-muted-foreground"><PriorityText p={t.priority as Priority} />{t.milestone ? ` · ${t.milestone.title}` : ""}{t.description ? ` · ${t.description.slice(0, 80)}` : ""}</div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{t.assignee?.fullName ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className={cn("hidden whitespace-nowrap md:table-cell", due && due < today && t.status !== "DONE" && "font-medium text-destructive")}>{due ? formatDate(t.dueDate!) : "—"}</TableCell>
                    <TableCell>{manage || mine ? <TaskStatusSelect taskId={t.id} projectId={p.id} status={t.status as TaskStatus} label={t.title} /> : TASK_STATUS_LABEL[t.status as TaskStatus]}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {manage && <TaskDialog projectId={p.id} team={team} milestones={p.milestones.map((m) => ({ id: m.id, title: m.title }))} task={{ id: t.id, title: t.title, description: t.description, assigneeEmployeeId: t.assigneeEmployeeId, milestoneId: t.milestoneId, priority: t.priority as Priority, dueDate: due, status: t.status as TaskStatus }} />}
                      {manage && <ActionButton action={deleteTaskAction.bind(null, p.id, t.id)} label="" icon="trash" variant="ghost" confirmText={`Delete task "${t.title}"?`} />}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Comments & timeline</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <ActivityForm link={{ projectId: p.id }} />
            <Timeline items={items} />
          </CardContent>
        </Card>
        <Card className="gap-0 pb-0">
          <CardHeader className="pb-3"><CardTitle className="text-base">Invoices & payments</CardTitle></CardHeader>
          {p.invoices.length === 0 ? <CardContent className="pb-6 text-sm text-muted-foreground">No invoices yet{canInvoice ? " — use “Invoice” on a milestone." : "."}</CardContent> : (
            <ul className="divide-y text-sm">
              {p.invoices.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 px-6 py-2.5">
                  <div><Link href={`/invoices/${i.id}`} className="font-medium hover:underline">{i.number ?? "Draft"}</Link><div className="text-xs text-muted-foreground">{formatDate(i.issueDate)}</div></div>
                  <div className="text-right">
                    <div className="tabular-nums">{formatMoney(Number(i.total), i.currency)}</div>
                    <InvoiceStatusBadge status={displayStatus(i.status, today, today, Number(i.total), Number(i.amountPaid))} />
                    {i.status !== "DRAFT" && i.status !== "CANCELLED" && balanceOf(Number(i.total), Number(i.amountPaid)) > 0 && <div className="text-xs text-muted-foreground">due {formatMoney(balanceOf(Number(i.total), Number(i.amountPaid)), i.currency)}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
