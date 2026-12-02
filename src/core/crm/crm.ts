// CRM vocabulary and pure calculations: lead / deal / project / task states, weighted pipeline, conversion,
// receivable ageing and a small CSV reader for lead imports.

export const LEAD_SOURCES = ["Website", "LinkedIn", "Facebook", "Instagram", "Referral", "Cold Email", "Direct Contact", "Upwork", "Fiverr", "Freelancer", "Other"] as const;

export const LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = { NEW: "New", CONTACTED: "Contacted", QUALIFIED: "Qualified", CONVERTED: "Converted", LOST: "Lost" };

export const PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High" };

/** Deal stages on the board. Lead statuses (New / Contacted / Qualified) are separate on purpose. */
export const DEAL_STAGES = ["DISCOVERY", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as const;
export type DealStage = (typeof DEAL_STAGES)[number];
export const OPEN_STAGES: readonly DealStage[] = ["DISCOVERY", "PROPOSAL", "NEGOTIATION"];
export const DEAL_STAGE_LABEL: Record<DealStage, string> = { DISCOVERY: "Discovery meeting", PROPOSAL: "Proposal sent", NEGOTIATION: "Negotiation", WON: "Won", LOST: "Lost" };
/** Default win probability when a deal enters a stage (the owner can change it). */
export const STAGE_PROBABILITY: Record<DealStage, number> = { DISCOVERY: 20, PROPOSAL: 50, NEGOTIATION: 75, WON: 100, LOST: 0 };

export const ACTIVITY_TYPES = ["CALL", "EMAIL", "MEETING", "WHATSAPP", "NOTE", "FOLLOW_UP", "PROPOSAL"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const ACTIVITY_LABEL: Record<ActivityType, string> = { CALL: "Call", EMAIL: "Email", MEETING: "Meeting", WHATSAPP: "WhatsApp", NOTE: "Note", FOLLOW_UP: "Follow-up", PROPOSAL: "Proposal" };

export const PROJECT_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = { NOT_STARTED: "Not started", IN_PROGRESS: "In progress", ON_HOLD: "On hold", COMPLETED: "Completed", CANCELLED: "Cancelled" };

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "DONE"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { TODO: "To do", IN_PROGRESS: "In progress", DONE: "Done" };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** value × probability, the expected amount of an open deal. */
export const weighted = (value: number, probability: number) => round2((value * Math.max(0, Math.min(100, probability))) / 100);

/** Progress of a project: share of done tasks (or done milestones when there are no tasks), 0–100. */
export function projectProgress(tasks: { status: string }[], milestones: { doneAt: Date | null }[]): number {
  if (tasks.length) return Math.round((tasks.filter((t) => t.status === "DONE").length / tasks.length) * 100);
  if (milestones.length) return Math.round((milestones.filter((m) => m.doneAt).length / milestones.length) * 100);
  return 0;
}

/** Win rate of closed deals and lead → deal conversion, as whole percentages (null when nothing to measure). */
export function conversion(input: { leads: number; convertedLeads: number; won: number; lost: number }) {
  return {
    leadToDeal: input.leads ? Math.round((input.convertedLeads / input.leads) * 100) : null,
    winRate: input.won + input.lost ? Math.round((input.won / (input.won + input.lost)) * 100) : null,
  };
}

export const AGE_BUCKETS = ["Not due", "1–30 days", "31–60 days", "61–90 days", "90+ days"] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

/** Ageing bucket of an unpaid invoice by days past its due date. */
export function ageBucket(dueDate: string, today: string): AgeBucket {
  const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return "Not due";
  if (days <= 30) return "1–30 days";
  if (days <= 60) return "31–60 days";
  if (days <= 90) return "61–90 days";
  return "90+ days";
}

/** Minimal CSV reader: commas or semicolons, quoted fields with "" escapes, CRLF/LF. First row = headers. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

/** Normalised key for duplicate checks: lower-case email, digits-only phone (last 10 digits). */
export const emailKey = (e: string | null | undefined) => (e?.trim().toLowerCase() || null);
export const phoneKey = (p: string | null | undefined) => {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 7 ? d.slice(-10) : null;
};
