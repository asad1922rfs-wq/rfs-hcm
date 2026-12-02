import type { DisplayStatus } from "@/core/invoices/calc";
import { cn } from "@/lib/utils";

const LABEL: Record<DisplayStatus, string> = {
  DRAFT: "Draft", ISSUED: "Issued", PARTIALLY_PAID: "Part paid", PAID: "Paid", CANCELLED: "Cancelled", OVERDUE: "Overdue",
};
const TONE: Record<DisplayStatus, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  ISSUED: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  PARTIALLY_PAID: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-400",
  PAID: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  CANCELLED: "bg-zinc-500/15 text-zinc-600 line-through dark:text-zinc-400",
  OVERDUE: "bg-red-500/15 text-red-700 dark:text-red-400",
};

export function InvoiceStatusBadge({ status, sent }: { status: DisplayStatus; sent?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", TONE[status])}>{LABEL[status]}</span>
      {sent && status !== "PAID" && status !== "CANCELLED" && <span className="text-[11px] text-muted-foreground">· sent</span>}
    </span>
  );
}
