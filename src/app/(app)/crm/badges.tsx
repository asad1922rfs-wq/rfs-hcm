import {
  DEAL_STAGE_LABEL, LEAD_STATUS_LABEL, PRIORITY_LABEL, PROJECT_STATUS_LABEL, TASK_STATUS_LABEL,
  type DealStage, type LeadStatus, type Priority, type ProjectStatus, type TaskStatus,
} from "@/core/crm/crm";
import { cn } from "@/lib/utils";

const pill = "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium";

const LEAD_TONE: Record<LeadStatus, string> = {
  NEW: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  CONTACTED: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-400",
  QUALIFIED: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  CONVERTED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  LOST: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400",
};
export const LeadStatusBadge = ({ s }: { s: LeadStatus }) => <span className={cn(pill, LEAD_TONE[s])}>{LEAD_STATUS_LABEL[s]}</span>;

export const STAGE_TONE: Record<DealStage, string> = {
  DISCOVERY: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  PROPOSAL: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-400",
  NEGOTIATION: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  WON: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  LOST: "bg-red-500/15 text-red-700 dark:text-red-400",
};
export const StageBadge = ({ s }: { s: DealStage }) => <span className={cn(pill, STAGE_TONE[s])}>{DEAL_STAGE_LABEL[s]}</span>;

const PRIORITY_TONE: Record<Priority, string> = { LOW: "text-muted-foreground", MEDIUM: "text-amber-600 dark:text-amber-400", HIGH: "text-red-600 dark:text-red-400" };
export const PriorityText = ({ p }: { p: Priority }) => <span className={cn("text-xs font-medium", PRIORITY_TONE[p])}>{PRIORITY_LABEL[p]}</span>;

const PROJECT_TONE: Record<ProjectStatus, string> = {
  NOT_STARTED: "bg-muted text-muted-foreground",
  IN_PROGRESS: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  ON_HOLD: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  COMPLETED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  CANCELLED: "bg-zinc-500/15 text-zinc-600 line-through dark:text-zinc-400",
};
export const ProjectStatusBadge = ({ s }: { s: ProjectStatus }) => <span className={cn(pill, PROJECT_TONE[s])}>{PROJECT_STATUS_LABEL[s]}</span>;

const TASK_TONE: Record<TaskStatus, string> = {
  TODO: "bg-muted text-muted-foreground",
  IN_PROGRESS: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  DONE: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
};
export const TaskStatusBadge = ({ s }: { s: TaskStatus }) => <span className={cn(pill, TASK_TONE[s])}>{TASK_STATUS_LABEL[s]}</span>;

export function Progress({ value }: { value: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full", value >= 100 ? "bg-emerald-500" : "bg-primary")} style={{ width: `${Math.min(100, value)}%` }} />
      </div>
      <span className="text-xs tabular-nums text-muted-foreground">{value}%</span>
    </div>
  );
}
