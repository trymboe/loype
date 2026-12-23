import Link from "@/components/link";
import clsx from "clsx";
import { Check, ChevronRight, Dumbbell, Minus, X } from "lucide-react";
import { formatDay } from "@/lib/dates";

export interface StrengthRowData {
  id: string;
  date: string;
  title: string;
  status: string;
  modifier: string;
  set_count?: number | null;
  duration_s?: number | null;
}

/** A strength session in a plan week: same row shape as a run, in the strength colour, with a dumbbell. */
export function StrengthPlanRow({ s, today, big }: { s: StrengthRowData; today: string; big?: boolean }) {
  const past = s.date < today;
  const missed = past && s.status === "planned";
  return (
    <Link href={`/strength/sessions/${s.id}`} className={clsx("-mx-1 flex items-center gap-3 rounded-xl px-1 transition-colors hover:bg-surface-2/50", big ? "py-3" : "py-2.5")}>
      <div className={clsx("w-9 shrink-0 text-xs", s.date === today ? "font-semibold text-accent" : "text-muted")}>{formatDay(s.date, { weekday: "short" })}</div>
      <div className="flex w-5 justify-center">
        {s.status === "completed" ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-strength text-bg">
            <Check size={12} strokeWidth={3} />
          </span>
        ) : s.status === "skipped" ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-surface-2 text-muted">
            <Minus size={12} strokeWidth={3} />
          </span>
        ) : missed ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-danger/15 text-danger">
            <X size={12} strokeWidth={3} />
          </span>
        ) : (
          <span className="flex size-5 items-center justify-center rounded-full border-2 border-strength/60 text-strength">
            <Dumbbell size={9} strokeWidth={2.5} />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className={clsx("truncate", big ? "text-lg font-semibold tracking-[-0.01em]" : "text-sm font-medium", s.status === "skipped" && "text-muted line-through")}>
          {s.title}
          {s.modifier !== "normal" && <span className="ml-1.5 text-xs font-normal text-warn">{s.modifier === "deload" ? "deload" : "lighter"}</span>}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="size-1.5 rounded-full bg-strength" title="Strength" />
        <span className="tabular text-xs text-muted">{s.status === "completed" ? `${s.set_count ?? 0} ${s.set_count === 1 ? "set" : "sets"}` : "Strength"}</span>
        <ChevronRight size={14} className="text-subtle" />
      </div>
    </Link>
  );
}
