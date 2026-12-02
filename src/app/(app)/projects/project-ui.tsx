"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { PRIORITIES, PRIORITY_LABEL, PROJECT_STATUS_LABEL, PROJECT_STATUSES, TASK_STATUS_LABEL, TASK_STATUSES, type Priority, type ProjectStatus, type TaskStatus } from "@/core/crm/crm";
import { CURRENCY_SYMBOL, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import type { ActionResult } from "@/server/errors";
import { saveMilestoneAction, saveProjectAction, saveTaskAction, setMembersAction, taskStatusAction } from "./actions";

type Person = { id: string; fullName: string };

function useSaved<T>(state: ActionResult<T> | null, close: () => void, redirect?: (d: T) => string) {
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

export type ProjectValues = {
  id: string; name: string; clientId: string; dealId: string | null; description: string | null; contractValue: number | null; currency: SaleCurrency;
  managerEmployeeId: string | null; status: ProjectStatus; startDate: string | null; deadline: string | null; paymentTerms: string | null;
};

export function ProjectFormDialog({ project, clients, people, canPickManager, trigger = "add" }: {
  project?: ProjectValues; clients: { id: string; name: string; currency: SaleCurrency }[]; people: Person[]; canPickManager: boolean; trigger?: "add" | "edit";
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(saveProjectAction.bind(null, project?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useSaved(state, () => setOpen(false), project ? undefined : (d) => `/projects/${d.id}`);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger === "edit" ? <Button variant="outline" size="sm"><Pencil className="size-3.5" /> Edit</Button> : <Button><Plus className="size-4" /> New project</Button>}</DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{project ? "Edit project" : "New project"}</DialogTitle><DialogDescription>Projects from won deals are created from the deal page; you can also start one here.</DialogDescription></DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          {project?.dealId && <input type="hidden" name="dealId" value={project.dealId} />}
          <Field label="Project name" name="name" required maxLength={200} defaultValue={project?.name} errors={fe?.name} className="sm:col-span-2" />
          <Field label="Client" name="clientId" required errors={fe?.clientId}>
            <NativeSelect id="f-pclient" name="clientId" defaultValue={project?.clientId ?? ""} required><option value="">— Choose —</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect>
          </Field>
          <Field label="Project manager" name="managerEmployeeId">
            <NativeSelect id="f-pm" name="managerEmployeeId" defaultValue={project?.managerEmployeeId ?? ""} disabled={!canPickManager}><option value="">{canPickManager ? "— None —" : "Me"}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect>
          </Field>
          <Field label="Contract value" name="contractValue" type="number" min={0} step="0.01" defaultValue={project?.contractValue != null ? String(project.contractValue) : ""} errors={fe?.contractValue} />
          <Field label="Currency" name="currency"><NativeSelect id="f-pcur" name="currency" defaultValue={project?.currency ?? "GBP"}>{SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({CURRENCY_SYMBOL[c]})</option>)}</NativeSelect></Field>
          <Field label="Start date" name="startDate" type="date" defaultValue={project?.startDate ?? ""} />
          <Field label="Deadline" name="deadline" type="date" defaultValue={project?.deadline ?? ""} errors={fe?.deadline} />
          <Field label="Status" name="status"><NativeSelect id="f-pstatus" name="status" defaultValue={project?.status ?? "NOT_STARTED"}>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}</NativeSelect></Field>
          <Field label="Payment terms" name="paymentTerms" maxLength={300} defaultValue={project?.paymentTerms ?? ""} placeholder="e.g. 50% upfront, 50% on delivery" />
          <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="f-pdesc">Description</Label><Textarea id="f-pdesc" name="description" rows={4} maxLength={10_000} defaultValue={project?.description ?? ""} /></div>
          <div className="sm:col-span-2"><SubmitButton>{project ? "Save project" : "Create project"}</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Pick the team from existing employees (no duplicate staff records), with an optional role each. */
export function TeamDialog({ projectId, members, people }: { projectId: string; members: { employeeId: string; role: string | null }[]; people: Person[] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [sel, setSel] = useState<Record<string, string | null>>(() => Object.fromEntries(members.map((m) => [m.employeeId, m.role])));
  const [filter, setFilter] = useState("");
  const save = () => start(async () => {
    const r = await setMembersAction(projectId, Object.entries(sel).map(([employeeId, role]) => ({ employeeId, role })));
    if (r.ok) {
      toast.success(r.message);
      setOpen(false);
      router.refresh();
    } else toast.error(r.error);
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><Users className="size-3.5" /> Team</Button></DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Project team</DialogTitle><DialogDescription>Tick the employees working on this project. Tasks can only be assigned to team members.</DialogDescription></DialogHeader>
        <Input placeholder="Search employees" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul className="grid max-h-80 gap-1 overflow-y-auto">
          {people.filter((p) => p.fullName.toLowerCase().includes(filter.toLowerCase())).map((p) => {
            const on = p.id in sel;
            return (
              <li key={p.id} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted/50">
                <input type="checkbox" className="size-4" checked={on} aria-label={p.fullName} onChange={(e) => setSel((s) => {
                  const n = { ...s };
                  if (e.target.checked) n[p.id] = null;
                  else delete n[p.id];
                  return n;
                })} />
                <span className="flex-1 text-sm">{p.fullName}</span>
                {on && <Input className="h-7 w-36 text-xs" placeholder="Role (optional)" value={sel[p.id] ?? ""} maxLength={80} onChange={(e) => setSel((s) => ({ ...s, [p.id]: e.target.value }))} />}
              </li>
            );
          })}
        </ul>
        <Button onClick={save} disabled={pending}>Save team ({Object.keys(sel).length})</Button>
      </DialogContent>
    </Dialog>
  );
}

export function MilestoneDialog({ projectId, milestone, currency }: { projectId: string; milestone?: { id: string; title: string; dueDate: string | null; amount: number | null }; currency: SaleCurrency }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(saveMilestoneAction.bind(null, projectId, milestone?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useSaved(state, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{milestone ? <Button variant="ghost" size="sm" aria-label={`Edit ${milestone.title}`}><Pencil className="size-3.5" /></Button> : <Button variant="outline" size="sm"><Plus className="size-3.5" /> Milestone</Button>}</DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{milestone ? "Edit milestone" : "Add milestone"}</DialogTitle><DialogDescription>A milestone with an amount can be turned into an invoice when it is reached.</DialogDescription></DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          <Field label="Title" name="title" required maxLength={200} defaultValue={milestone?.title} errors={fe?.title} className="sm:col-span-2" />
          <Field label="Due date" name="dueDate" type="date" defaultValue={milestone?.dueDate ?? ""} />
          <Field label={`Amount (${CURRENCY_SYMBOL[currency]})`} name="amount" type="number" min={0} step="0.01" defaultValue={milestone?.amount != null ? String(milestone.amount) : ""} hint="Optional — billable amount" />
          <div className="sm:col-span-2"><SubmitButton>Save milestone</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export type TaskValues = { id: string; title: string; description: string | null; assigneeEmployeeId: string | null; milestoneId: string | null; priority: Priority; dueDate: string | null; status: TaskStatus };

export function TaskDialog({ projectId, task, team, milestones }: { projectId: string; task?: TaskValues; team: Person[]; milestones: { id: string; title: string }[] }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(saveTaskAction.bind(null, projectId, task?.id ?? null), null);
  const fe = state && !state.ok ? state.fieldErrors : undefined;
  useSaved(state, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{task ? <Button variant="ghost" size="sm" aria-label={`Edit ${task.title}`}><Pencil className="size-3.5" /></Button> : <Button size="sm"><Plus className="size-3.5" /> Task</Button>}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>{task ? "Edit task" : "Add task"}</DialogTitle></DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          {state && !state.ok && <div className="sm:col-span-2"><FormMessage state={state} /></div>}
          <Field label="Task" name="title" required maxLength={200} defaultValue={task?.title} errors={fe?.title} className="sm:col-span-2" />
          <Field label="Assignee" name="assigneeEmployeeId"><NativeSelect id="f-tassign" name="assigneeEmployeeId" defaultValue={task?.assigneeEmployeeId ?? ""}><option value="">— Unassigned —</option>{team.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect></Field>
          <Field label="Due date" name="dueDate" type="date" defaultValue={task?.dueDate ?? ""} />
          <Field label="Priority" name="priority"><NativeSelect id="f-tprio" name="priority" defaultValue={task?.priority ?? "MEDIUM"}>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</NativeSelect></Field>
          <Field label="Milestone" name="milestoneId"><NativeSelect id="f-tms" name="milestoneId" defaultValue={task?.milestoneId ?? ""}><option value="">—</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</NativeSelect></Field>
          {task && <Field label="Status" name="status"><NativeSelect id="f-tstatus" name="status" defaultValue={task.status}>{TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>)}</NativeSelect></Field>}
          <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="f-tdesc">Details</Label><Textarea id="f-tdesc" name="description" rows={3} maxLength={10_000} defaultValue={task?.description ?? ""} /></div>
          <div className="sm:col-span-2"><SubmitButton>Save task</SubmitButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TaskStatusSelect({ taskId, projectId, status, label }: { taskId: string; projectId: string; status: TaskStatus; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <NativeSelect aria-label={`Status of ${label}`} value={status} disabled={pending} className="h-8 w-32 text-xs" onChange={(e) => start(async () => {
      const r = await taskStatusAction(taskId, projectId, e.target.value);
      if (r.ok) router.refresh();
      else toast.error(r.error);
    })}>
      {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>)}
    </NativeSelect>
  );
}
