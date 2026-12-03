"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { SubmitButton } from "@/components/form";
import { cn } from "@/lib/utils";
import { saveRateBoardAction } from "../settings/invoicing/actions";

type Board = { mode: "LIVE" | "MANUAL"; manual: { GBP: number | null; EUR: number | null }; live: { GBP: number; EUR: number; provider: string; fetchedAt: string } | null };

/** USD / GBP / EUR rates at the top of the Sales page: Live or Manual. Every sale below is valued at these rates. */
export function RateBoard({ board, canEdit }: { board: Board; canEdit: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState(board.mode);
  const [state, action] = useActionState(saveRateBoardAction, null);
  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      router.refresh();
    } else if (state && !state.ok) toast.error(state.error);
  }, [state, router]);
  const shown = (c: "GBP" | "EUR") => (board.mode === "MANUAL" ? board.manual[c] : board.live?.[c]) ?? null;

  return (
    <Card className="mb-6 py-4">
      <CardContent>
        <form action={action} className="flex flex-wrap items-end gap-4">
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Exchange rates</div>
            <div className="inline-flex rounded-md border p-0.5" role="radiogroup" aria-label="Rate source">
              {(["LIVE", "MANUAL"] as const).map((m) => (
                <label key={m} className={cn("cursor-pointer rounded px-3 py-1.5 text-sm font-medium", mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground", !canEdit && "cursor-default")}>
                  <input type="radio" name="mode" value={m} checked={mode === m} disabled={!canEdit} onChange={() => setMode(m)} className="sr-only" />
                  {m === "LIVE" ? "Live" : "Manual"}
                </label>
              ))}
            </div>
          </div>
          <div className="rounded-md border px-3 py-1.5 text-sm"><span className="text-muted-foreground">USD</span> <span className="font-semibold tabular-nums">1.0000</span></div>
          {(["GBP", "EUR"] as const).map((c) => (
            <div key={c} className="grid gap-1">
              <span className="text-xs text-muted-foreground">1 {c} = USD{board.live ? <> · live {board.live[c].toFixed(4)}</> : " · live unavailable"}</span>
              {mode === "MANUAL" && canEdit ? (
                <input name={c.toLowerCase()} type="number" step="0.0001" min="0" required defaultValue={board.manual[c] ?? board.live?.[c] ?? ""} className="h-9 w-32 rounded-md border bg-transparent px-3 text-sm tabular-nums" aria-label={`${c} rate`} />
              ) : (
                <>
                  <span className="flex h-9 w-32 items-center rounded-md border bg-muted/40 px-3 text-sm font-semibold tabular-nums">{(mode === board.mode ? shown(c) : board.live?.[c])?.toFixed(4) ?? "—"}</span>
                  {canEdit && <input type="hidden" name={c.toLowerCase()} value={board.manual[c] ?? ""} />}
                </>
              )}
            </div>
          ))}
          {canEdit && <SubmitButton>Apply</SubmitButton>}
          <p className="basis-full text-xs text-muted-foreground">
            All sales and totals below (and the Excel export) are calculated at these rates. {board.live ? `Live rates from ${board.live.provider}.` : ""} Each sale still keeps the rate it was saved with.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
