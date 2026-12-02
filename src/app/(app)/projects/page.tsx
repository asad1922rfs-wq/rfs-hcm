import Link from "next/link";
import { can, requirePagePermission } from "@/server/auth/session";
import { resolveScope } from "@/server/auth/permissions";
import { assignableEmployees } from "@/server/services/crm";
import { clientOptions } from "@/server/services/invoices";
import { listProjects, myTasks } from "@/server/services/projects";
import { PROJECT_STATUS_LABEL, PROJECT_STATUSES, type ProjectStatus, type TaskStatus } from "@/core/crm/crm";
import { formatMoney } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader } from "@/components/common";
import { formatDate } from "@/lib/format";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { Progress, ProjectStatusBadge } from "../crm/badges";
import { ProjectFormDialog, TaskStatusSelect } from "./project-ui";

export const metadata = { title: "Projects" };

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ view?: string; status?: string; q?: string }> }) {
  const actor = await requirePagePermission("project.read", "self");
  const sp = await searchParams;
  const view = sp.view === "tasks" ? "tasks" : sp.view === "all" ? "all" : "active";
  const status = PROJECT_STATUSES.find((s) => s === sp.status) as ProjectStatus | undefined;
  const q = sp.q?.trim().slice(0, 80) || undefined;
  const canCreate = can(actor, "project.manage", "self");
  const canPickManager = canCreate && resolveScope(actor.grants, "project.manage") !== "self";
  const [projects, tasks, clients, people] = await Promise.all([
    view === "tasks" ? [] : listProjects(actor, { view: view === "all" ? "all" : "active", status, q }),
    view === "tasks" ? myTasks(actor) : [],
    canCreate ? clientOptions() : [],
    canCreate ? assignableEmployees(actor, "project.manage") : [],
  ]);
  const today = toDateOnlyString(todayInPKT());
  const tabs = [{ key: "active", label: "Active" }, { key: "all", label: "All" }, ...(actor.employeeId ? [{ key: "tasks", label: "My tasks" }] : [])];

  return (
    <>
      <PageHeader
        title="Projects"
        description="Work delivered for clients, usually started from a won deal. Team from your employees, milestones that can be invoiced, and tasks."
        actions={canCreate && <ProjectFormDialog clients={clients} people={people} canPickManager={canPickManager} />}
      />
      <div className="flex flex-wrap items-end justify-between gap-3 border-b">
        <nav className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <Link key={t.key} href={`/projects?view=${t.key}`} aria-current={view === t.key ? "page" : undefined}
              className={cn("-mb-px rounded-t-md border border-b-0 px-4 py-2 text-xs font-semibold uppercase tracking-wide", view === t.key ? "border-border bg-card text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {t.label}
            </Link>
          ))}
        </nav>
        {view !== "tasks" && (
          <form className="mb-2 flex gap-2" role="search">
            <input type="hidden" name="view" value={view} />
            <select name="status" defaultValue={status ?? ""} className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label="Status"><option value="">Any status</option>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}</select>
            <input name="q" defaultValue={q} placeholder="Project, code or client" className="h-9 w-52 rounded-md border bg-transparent px-3 text-sm" aria-label="Search projects" />
            <Button type="submit" variant="secondary" size="sm" className="h-9">Search</Button>
          </form>
        )}
      </div>

      {view === "tasks" ? (
        tasks.length === 0 ? <div className="mt-4"><EmptyState title="No tasks assigned to you" /></div> : (
          <Card className="rounded-t-none py-0">
            <Table>
              <TableHeader><TableRow><TableHead>Task</TableHead><TableHead className="hidden sm:table-cell">Project</TableHead><TableHead>Due</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {tasks.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell><div className="font-medium">{t.title}</div>{t.description && <div className="line-clamp-1 text-xs text-muted-foreground">{t.description}</div>}</TableCell>
                    <TableCell className="hidden sm:table-cell"><Link href={`/projects/${t.project.id}`} className="hover:underline">{t.project.code} · {t.project.name}</Link></TableCell>
                    <TableCell className={cn("whitespace-nowrap", t.dueDate && t.dueDate < today && t.status !== "DONE" && "font-medium text-destructive")}>{t.dueDate ? formatDate(d0(t.dueDate)) : "—"}</TableCell>
                    <TableCell><TaskStatusSelect taskId={t.id} projectId={t.projectId} status={t.status as TaskStatus} label={t.title} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )
      ) : projects.length === 0 ? (
        <div className="mt-4"><EmptyState title="No projects here" description={canCreate ? "Win a deal and use “Create project”, or start one with “New project”." : undefined} /></div>
      ) : (
        <Card className="rounded-t-none py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead>
                <TableHead className="hidden md:table-cell">Manager</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden sm:table-cell">Progress</TableHead>
                <TableHead className="hidden sm:table-cell">Deadline</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <Link href={`/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                    <span className="block text-xs text-muted-foreground">{p.code} · {p.client.name} · {p.team} people · {p.openTasks} open tasks</span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{p.manager ?? "—"}</TableCell>
                  <TableCell><ProjectStatusBadge s={p.status} /></TableCell>
                  <TableCell className="hidden sm:table-cell"><Progress value={p.progress} /></TableCell>
                  <TableCell className={cn("hidden whitespace-nowrap sm:table-cell", p.overdue && "font-medium text-destructive")}>{p.deadline ? formatDate(d0(p.deadline)) : "—"}</TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">{p.contractValue != null ? formatMoney(p.contractValue, p.currency) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}
