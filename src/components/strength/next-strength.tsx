import Link from "@/components/link";
import { ChevronRight, Dumbbell, Play } from "lucide-react";
import { Badge } from "@/components/ui";
import { createUserClient } from "@/lib/db/server";
import { addDaysIso, daysBetween, formatDay } from "@/lib/dates";
import type { RoutineExercise } from "@/lib/strength/types";
import { routineMinutes } from "@/lib/strength/program";

/** Today's strength session (or the next within a few days), on the Today page next to the run. */
export async function NextStrength({ today }: { today: string }) {
  const db = await createUserClient();
  const { data: s } = await db
    .from("strength_sessions")
    .select("id, date, title, modifier, note, routine:strength_routines(exercises, focus)")
    .eq("status", "planned")
    .gte("date", today)
    .lte("date", addDaysIso(today, 3))
    .order("date")
    .limit(1)
    .maybeSingle();
  if (!s) return null;
  const routine = (Array.isArray(s.routine) ? s.routine[0] : s.routine) as { exercises: RoutineExercise[]; focus: string | null } | null;
  const isToday = s.date === today;
  const days = daysBetween(today, s.date);
  return (
    <div className="card relative overflow-hidden p-5">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-strength" />
      <Link href={`/strength/sessions/${s.id}`} className="block">
        <div className="flex items-center justify-between gap-3">
          <p className="eyebrow inline-flex items-center gap-1.5">
            <Dumbbell size={13} className="text-strength" />
            {isToday ? "Today's strength" : `Strength · ${formatDay(s.date)}`}
          </p>
          <ChevronRight size={18} className="shrink-0 text-subtle" />
        </div>
        <p className="mt-1 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{s.title}</p>
        <p className="mt-0.5 text-[0.8125rem] text-muted">
          {!isToday && (days === 1 ? "Tomorrow · " : `In ${days} days · `)}
          {routine ? `${routine.exercises.length} ${routine.exercises.length === 1 ? "exercise" : "exercises"} · about ${routineMinutes(routine.exercises)} min` : "Strength session"}
          {s.modifier !== "normal" && (
            <span className="ml-2 align-middle">
              <Badge tone="warn">{s.modifier === "deload" ? "Deload" : "Lighter"}</Badge>
            </span>
          )}
        </p>
        {isToday && s.note && <p className="mt-2 text-xs leading-snug text-fg-2">{s.note}</p>}
      </Link>
      {isToday && (
        <Link href={`/strength/workout?session=${s.id}`} className="btn btn-accent btn-sm mt-4">
          <Play size={14} /> Start workout
        </Link>
      )}
    </div>
  );
}
