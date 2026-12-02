"use server";

import { revalidatePath } from "next/cache";
import ExcelJS from "exceljs";
import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { formObject, runAction } from "@/server/action";
import {
  addActivity, convertLead, deleteActivity, deleteDeal, deleteLead, importLeads, moveDeal, saveDeal, saveLead, setActivityDone, type ImportResult,
} from "@/server/services/crm";
import { projectFromDeal } from "@/server/services/projects";
import { ACTIVITY_TYPES, DEAL_STAGES, LEAD_SOURCES, LEAD_STATUSES, parseCsv, PRIORITIES } from "@/core/crm/crm";
import { SALE_CURRENCIES } from "@/core/sales/tracking";
import { AppError, type ActionResult } from "@/server/errors";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const text = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const optDate = z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.").optional());
const money = z.preprocess(blank, z.coerce.number({ error: "Must be a number." }).min(0).max(100_000_000).optional());

function refresh(...paths: string[]) {
  for (const p of ["/crm", "/crm/leads", "/crm/pipeline", "/crm/follow-ups", ...paths]) revalidatePath(p);
}

const leadSchema = z.object({
  name: z.string().trim().min(1, "Enter the name.").max(160),
  companyName: text(200), email: z.preprocess(blank, z.email("Enter a valid email.").optional()), phone: text(40), country: text(80), city: text(80), website: text(200),
  source: z.enum(LEAD_SOURCES), service: text(200), budget: money, currency: z.enum(SALE_CURRENCIES), ownerEmployeeId: text(40),
  status: z.enum(LEAD_STATUSES), priority: z.enum(PRIORITIES), notes: text(10_000), nextFollowUpAt: optDate, lostReason: text(500),
  allowDuplicate: z.preprocess((v) => v === "on", z.boolean()),
});

export async function saveLeadAction(id: string | null, _prev: ActionResult<{ id: string }> | null, fd: FormData): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const v = leadSchema.parse({ ...formObject(fd), allowDuplicate: fd.get("allowDuplicate") });
    const lead = await saveLead(await requireActor(), id, v);
    refresh(`/crm/leads/${lead.id}`);
    return { ok: true, message: id ? "Lead saved." : `Lead ${lead.code} added.`, data: { id: lead.id } };
  });
}

export async function deleteLeadAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await deleteLead(await requireActor(), id);
    refresh();
    return { ok: true, message: "Lead deleted." };
  });
}

const convertSchema = z.object({ title: z.string().trim().min(1, "Give the deal a title.").max(200), value: z.coerce.number().min(0), currency: z.enum(SALE_CURRENCIES), expectedCloseDate: optDate, clientId: text(40) });

export async function convertLeadAction(id: string, _prev: ActionResult<{ id: string }> | null, fd: FormData): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const deal = await convertLead(await requireActor(), id, convertSchema.parse(formObject(fd)));
    refresh(`/crm/leads/${id}`, "/clients");
    return { ok: true, message: `Converted — deal ${deal.code} is on the pipeline.`, data: { id: deal.id } };
  });
}

/** Leads from a CSV or Excel file (first sheet, first row = column names). */
export async function importLeadsAction(_prev: ActionResult<ImportResult> | null, fd: FormData): Promise<ActionResult<ImportResult>> {
  return runAction(async () => {
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) throw new AppError("Choose a CSV or Excel file.");
    if (file.size > 5 * 1024 * 1024) throw new AppError("The file is larger than 5 MB.");
    const buf = Buffer.from(await file.arrayBuffer());
    let table: string[][];
    if (/\.xlsx$/i.test(file.name)) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as never);
      const ws = wb.worksheets[0];
      if (!ws) throw new AppError("The workbook has no sheets.");
      table = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals = (row.values as unknown[]).slice(1).map((c) => (c && typeof c === "object" ? ("text" in c ? String((c as { text: unknown }).text) : "result" in c ? String((c as { result: unknown }).result) : "") : c == null ? "" : String(c)));
        table.push(vals);
      });
    } else if (/\.csv$/i.test(file.name) || file.type.includes("csv") || file.type.startsWith("text/")) {
      table = parseCsv(buf.toString("utf8"));
    } else throw new AppError("Use a .csv or .xlsx file.");
    const [head, ...body] = table;
    if (!head || !body.length) throw new AppError("The file has no rows under the header.");
    const rows = body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
    const defaults = z.object({ source: z.enum(LEAD_SOURCES), ownerEmployeeId: text(40), currency: z.enum(SALE_CURRENCIES) }).parse(formObject(fd));
    const result = await importLeads(await requireActor(), rows, defaults);
    refresh();
    return { ok: true, message: `${result.created} lead${result.created === 1 ? "" : "s"} imported.`, data: result };
  });
}

const dealSchema = z.object({
  title: z.string().trim().min(1, "Give the deal a title.").max(200), clientId: z.string().min(1, "Choose the client."), value: z.coerce.number().min(0).max(100_000_000),
  currency: z.enum(SALE_CURRENCIES), probability: z.coerce.number().int().min(0).max(100), expectedCloseDate: optDate, ownerEmployeeId: text(40), services: text(300), description: text(10_000),
});

export async function saveDealAction(id: string | null, _prev: ActionResult<{ id: string }> | null, fd: FormData): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const deal = await saveDeal(await requireActor(), id, dealSchema.parse(formObject(fd)));
    refresh(`/crm/deals/${deal.id}`);
    return { ok: true, message: id ? "Deal saved." : `Deal ${deal.code} added.`, data: { id: deal.id } };
  });
}

export async function moveDealAction(id: string, stage: string, lostReason?: string): Promise<ActionResult> {
  return runAction(async () => {
    const s = z.enum(DEAL_STAGES).parse(stage);
    await moveDeal(await requireActor(), id, s, lostReason ?? null);
    refresh(`/crm/deals/${id}`);
    return { ok: true, message: s === "WON" ? "Deal won 🎉" : s === "LOST" ? "Deal marked lost." : "Deal moved." };
  });
}

export async function deleteDealAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await deleteDeal(await requireActor(), id);
    refresh();
    return { ok: true, message: "Deal deleted." };
  });
}

export async function projectFromDealAction(dealId: string): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const p = await projectFromDeal(await requireActor(), dealId);
    refresh(`/crm/deals/${dealId}`, "/projects");
    return { ok: true, message: `Project ${p.code} created.`, data: { id: p.id } };
  });
}

const activitySchema = z.object({
  type: z.enum(ACTIVITY_TYPES), subject: z.string().trim().min(1, "Write a subject.").max(200), body: text(10_000),
  dueAt: z.preprocess(blank, z.string().max(30).optional()), assigneeEmployeeId: text(40),
  leadId: text(40), dealId: text(40), clientId: text(40), projectId: text(40), done: z.preprocess((v) => v === "on", z.boolean()),
});

export async function addActivityAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const v = activitySchema.parse({ ...formObject(fd), done: fd.get("done") });
    await addActivity(await requireActor(), v);
    refresh(v.leadId ? `/crm/leads/${v.leadId}` : "", v.dealId ? `/crm/deals/${v.dealId}` : "", v.projectId ? `/projects/${v.projectId}` : "", v.clientId ? `/clients/${v.clientId}` : "");
    return { ok: true, message: v.dueAt && !v.done ? "Follow-up scheduled." : "Activity logged." };
  });
}

export async function activityDoneAction(id: string, done: boolean): Promise<ActionResult> {
  return runAction(async () => {
    await setActivityDone(await requireActor(), id, done);
    refresh();
    revalidatePath("/", "layout");
    return { ok: true, message: done ? "Marked done." : "Reopened." };
  });
}

export async function deleteActivityAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await deleteActivity(await requireActor(), id);
    refresh();
    return { ok: true, message: "Deleted." };
  });
}
