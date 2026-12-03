"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SubmitButton } from "@/components/form";
import { cn } from "@/lib/utils";
import { saveRateBoardAction } from "../settings/invoicing/actions";

type Board = { mode: "LIVE" | "MANUAL"; manual: { GBP: number | null; EUR: number | null }; live: { GBP: number; EUR: number; provider: string; fetchedAt: string } | null };

const ROWS = [
  { c: "GBP", sym: "£", name: "British pound" },
  { c: "EUR", sym: "€", name: "Euro" },
] as const;

/** The rates every sale on this page is valued at: Live (fetched) or Manual (typed), set by an admin. */
export function RateBoard({ board, canEdit, className }: { board: Board; canEdit: boolean; className?: string }) {
  const router = useRouter();
  const [mode, setMode] = useState(board.mode);
  const [state, action] = useActionState(saveRateBoardAction, null);
  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      router.refresh();
    } else if (state && !state.ok) toast.error(state.error);
  }, [state, router]);
  const inUse = (c: "GBP" | "EUR") => (mode === "MANUAL" ? board.manual[c] ?? board.live?.[c] : board.live?.[c] ?? board.manual[c]) ?? null;
  const changed = mode !== board.mode;

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><ArrowLeftRight className="size-4" /> Exchange rates</CardTitle>
        <CardDescription>Every sale on this page is converted to USD at these rates.</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="grid gap-4">
          <div className="grid grid-cols-2 rounded-lg bg-muted p-1" role="radiogroup" aria-label="Rate source">
            {(["LIVE", "MANUAL"] as const).map((m) => (
              <label key={m} className={cn("rounded-md py-1.5 text-center text-sm font-medium transition-colors", mode === m ? "bg-background shadow-sm" : "text-muted-foreground", canEdit ? "cursor-pointer" : "cursor-default")}>
                <input type="radio" name="mode" value={m} checked={mode === m} disabled={!canEdit} onChange={() => setMode(m)} className="sr-only" />
                {m === "LIVE" ? "Live" : "Manual"}
              </label>
            ))}
          </div>

          <div className="grid gap-2">
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <span className="text-sm"><span className="font-semibold">$ USD</span> <span className="text-muted-foreground">base</span></span>
              <span className="font-semibold tabular-nums">1.0000</span>
            </div>
            {ROWS.map(({ c, sym, name }) => (
              <div key={c} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                <div className="min-w-0">
                  <div className="text-sm"><span className="font-semibold">{sym} {c}</span> <span className="text-muted-foreground">{name}</span></div>
                  <div className="text-[11px] text-muted-foreground">{board.live ? `Live ${board.live[c].toFixed(4)}` : "Live rate unavailable"}</div>
                </div>
                {mode === "MANUAL" && canEdit ? (
                  <input name={c.toLowerCase()} type="number" step="0.0001" min="0" required defaultValue={board.manual[c] ?? board.live?.[c] ?? ""}
                    className="h-9 w-28 rounded-md border bg-transparent px-2 text-right text-base font-semibold tabular-nums" aria-label={`1 ${c} in USD`} />
                ) : (
                  <>
                    <span className="text-base font-semibold tabular-nums">{inUse(c)?.toFixed(4) ?? "—"}</span>
                    {canEdit && <input type="hidden" name={c.toLowerCase()} value={board.manual[c] ?? ""} />}
                  </>
                )}
              </div>
            ))}
          </div>

          {canEdit && <SubmitButton className="w-full">{changed ? `Use ${mode === "LIVE" ? "live" : "manual"} rates` : "Apply"}</SubmitButton>}
          <p className="text-[11px] text-muted-foreground">
            Now using: <span className="font-medium text-foreground">{board.mode === "LIVE" ? "live rates" : "manual rates"}</span>
            {board.live ? ` · live source ${board.live.provider}` : ""}. Each sale also keeps the rate it was saved with.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
