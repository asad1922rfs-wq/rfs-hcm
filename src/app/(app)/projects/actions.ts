"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { formObject, runAction } from "@/server/action";
import {
  deleteMilestone, deleteTask, invoiceMilestone, saveMilestone, saveProject, saveTask, setMembers, setMilestoneDone, setTaskStatus,
} from "@/server/services/projects";
import { PRIORITIES, PROJECT_STATUSES, TASK_STATUSES } from "@/core/crm/crm";
import { SALE_CURRENCIES } from "@/core/sales/tracking";
import type { ActionResult } from "@/server/errors";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const text = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const optDate = z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.").optional());
const money = z.preprocess(blank, z.coerce.number({ error: "Must be a number." }).min(0).max(100_000_000).optional());

function refresh(projectId?: string) {
  revalidatePath("/projects");
  if (projectId) revalidatePath(`/projects/${projectId}`);
}

const projectSchema = z.object({
  name: z.string().trim().min(1, "Name the project.").max(200), clientId: z.string().min(1, "Choose the client."), dealId: text(40), description: text(10_000),
  contractValue: money, currency: z.enum(SALE_CURRENCIES), managerEmployeeId: text(40), status: z.enum(PROJECT_STATUSES), startDate: optDate, deadline: optDate, paymentTerms: text(300),
});

export async function saveProjectAction(id: string | null, _prev: ActionResult<{ id: string }> | null, fd: FormData): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const p = await saveProject(await requireActor(), id, projectSchema.parse(formObject(fd)));
    refresh(p.id);
    return { ok: true, message: id ? "Project saved." : `Project ${p.code} created.`, data: { id: p.id } };
  });
}

export async function setMembersAction(projectId: string, members: { employeeId: string; role?: string | null }[]): Promise<ActionResult> {
  return runAction(async () => {
    await setMembers(await requireActor(), projectId, z.array(z.object({ employeeId: z.string().max(40), role: z.string().max(80).nullable().optional() })).max(100).parse(members));
    refresh(projectId);
    return { ok: true, message: "Team updated." };
  });
}

const milestoneSchema = z.object({ title: z.string().trim().min(1, "Name the milestone.").max(200), dueDate: optDate, amount: money });

export async function saveMilestoneAction(projectId: string, id: string | null, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    await saveMilestone(await requireActor(), projectId, id, milestoneSchema.parse(formObject(fd)));
    refresh(projectId);
    return { ok: true, message: "Milestone saved." };
  });
}

export async function milestoneDoneAction(projectId: string, id: string, done: boolean): Promise<ActionResult> {
  return runAction(async () => {
    await setMilestoneDone(await requireActor(), projectId, id, done);
    refresh(projectId);
    return { ok: true, message: done ? "Milestone reached." : "Milestone reopened." };
  });
}

export async function deleteMilestoneAction(projectId: string, id: string): Promise<ActionResult> {
  return runAction(async () => {
    await deleteMilestone(await requireActor(), projectId, id);
    refresh(projectId);
    return { ok: true, message: "Milestone deleted." };
  });
}

export async function invoiceMilestoneAction(projectId: string, id: string): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const inv = await invoiceMilestone(await requireActor(), projectId, id);
    refresh(projectId);
    revalidatePath("/invoices");
    return { ok: true, message: "Draft invoice created — check it and issue it.", data: { id: inv.id } };
  });
}

const taskSchema = z.object({
  title: z.string().trim().min(1, "Name the task.").max(200), description: text(10_000), assigneeEmployeeId: text(40), milestoneId: text(40),
  priority: z.enum(PRIORITIES), dueDate: optDate, status: z.preprocess(blank, z.enum(TASK_STATUSES).optional()),
});

export async function saveTaskAction(projectId: string, id: string | null, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    await saveTask(await requireActor(), projectId, id, taskSchema.parse(formObject(fd)));
    refresh(projectId);
    return { ok: true, message: "Task saved." };
  });
}

export async function taskStatusAction(taskId: string, projectId: string, status: string): Promise<ActionResult> {
  return runAction(async () => {
    await setTaskStatus(await requireActor(), taskId, z.enum(TASK_STATUSES).parse(status));
    refresh(projectId);
    revalidatePath("/", "layout");
    return { ok: true, message: "Task updated." };
  });
}

export async function deleteTaskAction(projectId: string, id: string): Promise<ActionResult> {
  return runAction(async () => {
    await deleteTask(await requireActor(), projectId, id);
    refresh(projectId);
    return { ok: true, message: "Task deleted." };
  });
}
