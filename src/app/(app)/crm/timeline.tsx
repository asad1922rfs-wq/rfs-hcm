import { CalendarClock, Mail, MessageCircle, NotebookPen, Phone, Presentation, Users } from "lucide-react";
import type { timeline } from "@/server/services/crm";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DoneToggle } from "./crm-ui";

const ICON = { CALL: Phone, EMAIL: Mail, MEETING: Users, WHATSAPP: MessageCircle, NOTE: NotebookPen, FOLLOW_UP: CalendarClock, PROPOSAL: Presentation } as const;

/** Activity history of a lead / deal / client / project, newest first. Open items can be ticked off. */
export function Timeline({ items }: { items: Awaited<ReturnType<typeof timeline>> }) {
  if (!items.length) return <p className="py-4 text-sm text-muted-foreground">Nothing logged yet.</p>;
  const now = Date.now();
  return (
    <ol className="grid gap-3">
      {items.map((a) => {
        const Icon = ICON[a.type as keyof typeof ICON] ?? NotebookPen;
        const open = !a.doneAt && (a.dueAt || a.type === "FOLLOW_UP");
        const overdue = open && a.dueAt && a.dueAt.getTime() < now;
        return (
          <li key={a.id} className="flex gap-3">
            <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted", overdue && "bg-red-500/15 text-red-600")}><Icon className="size-3.5" /></span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex items-start gap-2">
                {(open || a.dueAt) && <DoneToggle id={a.id} done={!!a.doneAt} label={a.subject} />}
                <div className="min-w-0">
                  <span className={cn("font-medium", a.doneAt && a.dueAt && "text-muted-foreground line-through")}>{a.subject}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{a.typeLabel}</span>
                </div>
              </div>
              {a.body && <p className="mt-0.5 whitespace-pre-line text-muted-foreground">{a.body}</p>}
              <p className="mt-0.5 text-xs text-muted-foreground">
                {a.dueAt ? <span className={cn(overdue && "font-medium text-red-600")}>Due {formatDateTime(a.dueAt)} · </span> : null}
                {a.assignee ? `${a.assignee} · ` : ""}{a.by ? `by ${a.by} · ` : ""}{formatDateTime(a.createdAt)}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
