import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { recordAudit } from "@/server/audit";
import { AppError, ForbiddenError, NotFoundError } from "@/server/errors";
import { assertPermission, can, type Actor } from "@/server/auth/session";
import { ownerIds } from "@/server/auth/owner-scope";
import { nextCode } from "@/server/services/crm";
import { invoiceSettings, saveDraft } from "@/server/services/invoices";
import { projectProgress, type Priority, type ProjectStatus, type TaskStatus } from "@/core/crm/crm";
import { round2, type SaleCurrency } from "@/core/sales/tracking";
import { addDaysIso } from "@/core/attendance/engine";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";

// Projects (usually from a won deal): team from existing employees, milestones (billable), tasks and a timeline.
// "self" sees projects they manage, are a member of or have tasks on; "self" managers run the projects they manage.

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const num = (v: Prisma.Decimal | number | null | undefined) => (v == null ? 0 : Number(v));
const clean = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : null);
const isoOrNull = (d: Date | null) => (d ? toDateOnlyString(d) : null);

async function visible(actor: Actor): Promise<Prisma.ProjectWhereInput> {
  const ids = await ownerIds(actor, "project.read");
  if (ids === null) return {};
  return {
    OR: [
      { managerEmployeeId: { in: ids } }, { members: { some: { employeeId: { in: ids } } } },
      { tasks: { some: { assigneeEmployeeId: { in: ids } } } }, { createdById: actor.userId },
    ],
  };
}

/** May the actor run this project (edit, team, milestones, tasks)? */
async function canManage(actor: Actor, p: { managerEmployeeId: string | null; createdById: string }): Promise<boolean> {
  if (!can(actor, "project.manage", "self")) return false;
  const ids = await ownerIds(actor, "project.manage");
  return ids === null || p.createdById === actor.userId || (!!p.managerEmployeeId && ids.includes(p.managerEmployeeId));
}

async function managed(actor: Actor, projectId: string) {
  const p = await db.project.findUnique({ where: { id: projectId } });
  if (!p) throw new NotFoundError("Project not found.");
  if (!(await canManage(actor, p))) throw new ForbiddenError("Only the project manager can change this project.");
  return p;
}

export type ProjectInput = {
  name: string; clientId: string; dealId?: string | null; description?: string | null; contractValue?: number | null; currency: SaleCurrency;
  managerEmployeeId?: string | null; status: ProjectStatus; startDate?: string | null; deadline?: string | null; paymentTerms?: string | null;
};

function projectData(i: ProjectInput) {
  if (!i.name.trim()) throw new AppError("Name the project.");
  if (!i.clientId) throw new AppError("Choose the client.");
  if (i.startDate && i.deadline && i.deadline < i.startDate) throw new AppError("The deadline is before the start date.");
  return {
    name: i.name.trim().slice(0, 200), clientId: i.clientId, dealId: i.dealId || null, description: clean(i.description, 10_000),
    contractValue: i.contractValue == null ? null : round2(i.contractValue), currency: i.currency, managerEmployeeId: i.managerEmployeeId || null,
    status: i.status, startDate: i.startDate ? d0(i.startDate) : null, deadline: i.deadline ? d0(i.deadline) : null, paymentTerms: clean(i.paymentTerms, 300),
  };
}

export async function saveProject(actor: Actor, id: string | null, input: ProjectInput) {
  assertPermission(actor, "project.manage", "self");
  const data = projectData(input);
  // A "self" project manager can only make themselves the manager.
  if ((await ownerIds(actor, "project.manage")) !== null && data.managerEmployeeId && data.managerEmployeeId !== actor.employeeId) {
    throw new ForbiddenError("You can only manage your own projects.");
  }
  if (!id) {
    data.managerEmployeeId ??= actor.employeeId;
    const after = await db.$transaction(async (tx) => {
      const p = await tx.project.create({ data: { ...data, code: await nextCode(tx, "P"), createdById: actor.userId } });
      if (p.managerEmployeeId) await tx.projectMember.create({ data: { projectId: p.id, employeeId: p.managerEmployeeId, role: "Project manager" } });
      return p;
    });
    await recordAudit({ actor, action: "project.create", entityType: "Project", entityId: after.id, after });
    return after;
  }
  const before = await managed(actor, id);
  const after = await db.project.update({ where: { id }, data });
  if (after.managerEmployeeId) await db.projectMember.upsert({ where: { projectId_employeeId: { projectId: id, employeeId: after.managerEmployeeId } }, create: { projectId: id, employeeId: after.managerEmployeeId, role: "Project manager" }, update: {} });
  await recordAudit({ actor, action: "project.update", entityType: "Project", entityId: id, before, after });
  return after;
}

/** Start a project from a won deal: client, value and currency are copied; the deal owner joins the team. */
export async function projectFromDeal(actor: Actor, dealId: string) {
  assertPermission(actor, "project.manage", "self");
  const deal = await db.crmDeal.findUnique({ where: { id: dealId }, include: { projects: { select: { id: true } } } });
  if (!deal) throw new NotFoundError("Deal not found.");
  if (deal.stage !== "WON") throw new AppError("Only a won deal can become a project.");
  if (deal.projects.length) return db.project.findUniqueOrThrow({ where: { id: deal.projects[0]!.id } });
  const p = await saveProject(actor, null, {
    name: deal.title, clientId: deal.clientId, dealId: deal.id, description: deal.description, contractValue: num(deal.value), currency: deal.currency,
    managerEmployeeId: actor.employeeId, status: "NOT_STARTED", startDate: toDateOnlyString(todayInPKT()),
  });
  if (deal.ownerEmployeeId && deal.ownerEmployeeId !== p.managerEmployeeId) {
    await db.projectMember.create({ data: { projectId: p.id, employeeId: deal.ownerEmployeeId, role: "Account manager" } }).catch(() => undefined);
  }
  await db.crmActivity.create({ data: { type: "NOTE", subject: `Project ${p.code} started`, dealId: deal.id, projectId: p.id, clientId: deal.clientId, doneAt: new Date(), createdById: actor.userId } });
  return p;
}

export async function setMembers(actor: Actor, projectId: string, members: { employeeId: string; role?: string | null }[]) {
  const p = await managed(actor, projectId);
  const ids = [...new Set(members.map((m) => m.employeeId))];
  const found = await db.employee.count({ where: { id: { in: ids }, status: "ACTIVE" } });
  if (found !== ids.length) throw new AppError("Choose active employees only.");
  if (p.managerEmployeeId && !ids.includes(p.managerEmployeeId)) ids.push(p.managerEmployeeId);
  await db.$transaction(async (tx) => {
    await tx.projectMember.deleteMany({ where: { projectId, employeeId: { notIn: ids } } });
    for (const m of members) {
      await tx.projectMember.upsert({
        where: { projectId_employeeId: { projectId, employeeId: m.employeeId } },
        create: { projectId, employeeId: m.employeeId, role: clean(m.role, 80) },
        update: { role: clean(m.role, 80) },
      });
    }
  });
  await recordAudit({ actor, action: "project.team", entityType: "Project", entityId: projectId, after: { members: ids } });
}

// ───────────── Milestones ─────────────

export async function saveMilestone(actor: Actor, projectId: string, id: string | null, input: { title: string; dueDate?: string | null; amount?: number | null }) {
  await managed(actor, projectId);
  if (!input.title.trim()) throw new AppError("Name the milestone.");
  const data = { title: input.title.trim().slice(0, 200), dueDate: input.dueDate ? d0(input.dueDate) : null, amount: input.amount == null ? null : round2(input.amount) };
  if (id) await db.projectMilestone.update({ where: { id, projectId }, data });
  else {
    const last = await db.projectMilestone.findFirst({ where: { projectId }, orderBy: { position: "desc" }, select: { position: true } });
    await db.projectMilestone.create({ data: { ...data, projectId, position: (last?.position ?? 0) + 1 } });
  }
}

export async function setMilestoneDone(actor: Actor, projectId: string, id: string, done: boolean) {
  await managed(actor, projectId);
  const m = await db.projectMilestone.update({ where: { id, projectId }, data: { doneAt: done ? new Date() : null } });
  if (done) await db.crmActivity.create({ data: { type: "NOTE", subject: `Milestone reached: ${m.title}`, projectId, doneAt: new Date(), createdById: actor.userId } });
}

export async function deleteMilestone(actor: Actor, projectId: string, id: string) {
  await managed(actor, projectId);
  await db.projectMilestone.delete({ where: { id, projectId } });
}

/** Draft invoice for a milestone's amount (finance then checks and issues it). */
export async function invoiceMilestone(actor: Actor, projectId: string, milestoneId: string) {
  assertPermission(actor, "invoice.manage", "all");
  const p = await db.project.findUnique({ where: { id: projectId }, include: { client: true, deal: { select: { ownerEmployeeId: true } } } });
  const m = await db.projectMilestone.findFirst({ where: { id: milestoneId, projectId } });
  if (!p || !m) throw new NotFoundError("Milestone not found.");
  if (!m.amount || num(m.amount) <= 0) throw new AppError("Give the milestone an amount first.");
  const settings = await invoiceSettings();
  const today = toDateOnlyString(todayInPKT());
  return saveDraft(actor, null, {
    clientId: p.clientId, currency: p.currency, issueDate: today, dueDate: addDaysIso(today, p.client.paymentTermsDays), department: p.client.department,
    salespersonId: p.deal?.ownerEmployeeId ?? p.client.ownerEmployeeId, comments: null, projectId: p.id, dealId: p.dealId,
    lines: [{ title: `${p.name} — ${m.title}`, description: `Project ${p.code}`, quantity: 1, unitPrice: num(m.amount), taxRate: settings.defaultTaxRate }],
  });
}

// ───────────── Tasks ─────────────

export type TaskInput = { title: string; description?: string | null; assigneeEmployeeId?: string | null; milestoneId?: string | null; priority: Priority; dueDate?: string | null; status?: TaskStatus };

export async function saveTask(actor: Actor, projectId: string, id: string | null, input: TaskInput) {
  await managed(actor, projectId);
  if (!input.title.trim()) throw new AppError("Name the task.");
  if (input.assigneeEmployeeId) {
    const member = await db.projectMember.findUnique({ where: { projectId_employeeId: { projectId, employeeId: input.assigneeEmployeeId } } });
    if (!member) throw new AppError("Add the person to the project team first.");
  }
  const data = {
    title: input.title.trim().slice(0, 200), description: clean(input.description, 10_000), assigneeEmployeeId: input.assigneeEmployeeId || null,
    milestoneId: input.milestoneId || null, priority: input.priority, dueDate: input.dueDate ? d0(input.dueDate) : null,
    ...(input.status ? { status: input.status, doneAt: input.status === "DONE" ? new Date() : null } : {}),
  };
  if (id) await db.projectTask.update({ where: { id, projectId }, data });
  else await db.projectTask.create({ data: { ...data, projectId, createdById: actor.userId } });
}

/** Move a task. The project manager, or the person it is assigned to, may do this. */
export async function setTaskStatus(actor: Actor, taskId: string, status: TaskStatus) {
  const t = await db.projectTask.findUnique({ where: { id: taskId }, include: { project: { select: { managerEmployeeId: true, createdById: true } } } });
  if (!t) throw new NotFoundError("Task not found.");
  const assignee = !!actor.employeeId && t.assigneeEmployeeId === actor.employeeId;
  if (!assignee && !(await canManage(actor, t.project))) throw new ForbiddenError("Only the assignee or the project manager can update this task.");
  await db.projectTask.update({ where: { id: taskId }, data: { status, doneAt: status === "DONE" ? new Date() : null } });
  if (status === "DONE") await db.crmActivity.create({ data: { type: "NOTE", subject: `Task done: ${t.title}`, projectId: t.projectId, doneAt: new Date(), createdById: actor.userId } });
}

export async function deleteTask(actor: Actor, projectId: string, id: string) {
  await managed(actor, projectId);
  await db.projectTask.delete({ where: { id, projectId } });
}

// ───────────── Read ─────────────

export async function listProjects(actor: Actor, f: { status?: ProjectStatus; q?: string; view?: "active" | "all" } = {}) {
  assertPermission(actor, "project.read", "self");
  const rows = await db.project.findMany({
    where: {
      AND: [
        await visible(actor),
        f.status ? { status: f.status } : f.view === "all" ? {} : { status: { in: ["NOT_STARTED", "IN_PROGRESS", "ON_HOLD"] } },
        f.q ? { OR: [{ name: { contains: f.q } }, { code: { contains: f.q } }, { client: { name: { contains: f.q } } }] } : {},
      ],
    },
    include: {
      client: { select: { id: true, name: true } }, manager: { select: { fullName: true } }, tasks: { select: { status: true } },
      milestones: { select: { doneAt: true } }, _count: { select: { members: true } },
    },
    orderBy: [{ deadline: "asc" }, { createdAt: "desc" }],
    take: 500,
  });
  const today = toDateOnlyString(todayInPKT());
  return rows.map((p) => ({
    id: p.id, code: p.code, name: p.name, client: p.client, status: p.status as ProjectStatus, manager: p.manager?.fullName ?? null,
    deadline: isoOrNull(p.deadline), overdue: !!p.deadline && toDateOnlyString(p.deadline) < today && !["COMPLETED", "CANCELLED"].includes(p.status),
    progress: projectProgress(p.tasks, p.milestones), team: p._count.members, contractValue: p.contractValue == null ? null : num(p.contractValue), currency: p.currency,
    openTasks: p.tasks.filter((t) => t.status !== "DONE").length,
  }));
}

export async function getProject(actor: Actor, id: string) {
  assertPermission(actor, "project.read", "self");
  const p = await db.project.findFirst({
    where: { AND: [{ id }, await visible(actor)] },
    include: {
      client: true, deal: { select: { id: true, code: true, title: true } }, manager: { select: { id: true, fullName: true } },
      members: { include: { employee: { select: { id: true, fullName: true, designation: { select: { title: true } } } } }, orderBy: { employee: { fullName: "asc" } } },
      milestones: { orderBy: { position: "asc" } },
      tasks: { include: { assignee: { select: { id: true, fullName: true } }, milestone: { select: { title: true } } }, orderBy: [{ status: "asc" }, { dueDate: "asc" }, { createdAt: "asc" }] },
      invoices: { select: { id: true, number: true, status: true, total: true, amountPaid: true, currency: true, issueDate: true }, orderBy: { issueDate: "desc" } },
    },
  });
  if (!p) throw new NotFoundError("Project not found.");
  return { ...p, canManage: await canManage(actor, p), progress: projectProgress(p.tasks, p.milestones) };
}

/** Tasks assigned to the actor across projects, open first. */
export async function myTasks(actor: Actor) {
  if (!actor.employeeId) return [];
  const rows = await db.projectTask.findMany({
    where: { assigneeEmployeeId: actor.employeeId, OR: [{ status: { not: "DONE" } }, { doneAt: { gte: new Date(Date.now() - 14 * 86_400_000) } }] },
    include: { project: { select: { id: true, code: true, name: true } } },
    orderBy: [{ status: "asc" }, { dueDate: "asc" }],
    take: 200,
  });
  return rows.map((t) => ({ ...t, dueDate: isoOrNull(t.dueDate) }));
}

/** For the bell: open tasks of the actor due today or earlier, and projects they manage due within 3 days. */
export async function projectAlerts(actor: Actor) {
  if (!actor.employeeId) return { tasksDue: 0, deadlines: 0 };
  const today = toDateOnlyString(todayInPKT());
  const [tasksDue, deadlines] = await Promise.all([
    db.projectTask.count({ where: { assigneeEmployeeId: actor.employeeId, status: { not: "DONE" }, dueDate: { lte: d0(today) } } }),
    db.project.count({ where: { managerEmployeeId: actor.employeeId, status: { in: ["NOT_STARTED", "IN_PROGRESS"] }, deadline: { lte: d0(addDaysIso(today, 3)) } } }),
  ]);
  return { tasksDue, deadlines };
}

/** Everyone who can join a project team (any active employee — no separate staff list). */
export function teamCandidates() {
  return db.employee.findMany({ where: { status: "ACTIVE" }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true } });
}
