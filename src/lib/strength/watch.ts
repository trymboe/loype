import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NormalizedActivity, RecordedSet } from "../fit/types";
import type { RawSourceRow } from "../ingest/types";
import { matchWorkout, overlap, sameRecording, workoutFromSets, type Interval } from "./watch-match";
import { finishWorkout, loadLibrary } from "./service";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A strength workout as the watch recorded it. */
export interface WatchRecording {
  rawId: string;
  name: string | null;
  date: string;
  startedAt: string;
  finishedAt: string;
  durationS: number | null;
  avgHr: number | null;
  maxHr: number | null;
  calories: number | null;
  sets: RecordedSet[];
}

export function recordingFrom(raw: Pick<RawSourceRow, "id" | "name">, a: NormalizedActivity, date: string): WatchRecording {
  const lastT = a.streams.t[a.streams.t.length - 1] ?? 0;
  const elapsed = a.totals.elapsedS ?? a.totals.timerS ?? lastT;
  const hr = a.streams.hr.filter((h): h is number => h != null);
  const round = (v: number | null) => (v == null ? null : Math.round(v));
  return {
    rawId: raw.id,
    name: raw.name,
    date,
    startedAt: a.startTime.toISOString(),
    finishedAt: new Date(a.startTime.getTime() + elapsed * 1000).toISOString(),
    durationS: round(a.totals.timerS ?? a.totals.elapsedS ?? (lastT || null)),
    avgHr: round(a.totals.avgHr ?? (hr.length ? hr.reduce((s, h) => s + h, 0) / hr.length : null)),
    maxHr: round(a.totals.maxHr ?? (hr.length ? hr.reduce((m, h) => Math.max(m, h), 0) : null)),
    calories: round(a.totals.calories),
    sets: a.sets ?? [],
  };
}

const watchColumns = (w: WatchRecording) => ({
  watch_source_id: w.rawId,
  watch_started_at: w.startedAt,
  watch_finished_at: w.finishedAt,
  watch_duration_s: w.durationS,
  avg_hr: w.avgHr,
  max_hr: w.maxHr,
  calories: w.calories,
});

const span = (from: string, to: string): Interval => ({ start: Date.parse(from), end: Date.parse(to) });

/**
 * Puts a watch recording in the strength log. The app's log has the exercises, the watch has heart
 * rate and effort, so the two become one workout whichever arrives first:
 *  1. a workout already logged at the same time gets the watch's numbers;
 *  2. otherwise the session planned that day is marked done;
 *  3. otherwise it's a new workout.
 * In 2 and 3 the sets the watch counted are used until you log your own (see finishWorkout).
 */
export async function importWatchStrength(db: SupabaseClient, userId: string, w: WatchRecording): Promise<"processed" | "duplicate"> {
  const run = async (q: PromiseLike<{ data: any; error: any }>) => {
    const { data, error } = await q;
    if (error) throw new Error(`Database error: ${error.message ?? error}`);
    return data;
  };
  const cols = watchColumns(w);
  const known = await run(db.from("strength_sessions").select("id").eq("user_id", userId).eq("watch_source_id", w.rawId).maybeSingle());
  if (known) {
    await run(db.from("strength_sessions").update(cols).eq("id", known.id).eq("user_id", userId));
    return "processed";
  }

  const day = 86400_000;
  const near = (iso: string, by: number) => new Date(Date.parse(iso) + by).toISOString().slice(0, 10);
  const rows = ((await run(
    db
      .from("strength_sessions")
      .select("id, date, title, status, source, routine_id, started_at, finished_at, watch_source_id, watch_started_at, watch_finished_at")
      .eq("user_id", userId)
      .gte("date", near(w.startedAt, -day))
      .lte("date", near(w.finishedAt, day)),
  )) ?? []) as any[];
  const mine = span(w.startedAt, w.finishedAt);

  // the same recording through another provider (Garmin and Intervals.icu, or Strava)
  if (rows.some((r) => r.watch_started_at && r.watch_finished_at && sameRecording(mine, span(r.watch_started_at, r.watch_finished_at)))) return "duplicate";

  const logged = rows.filter((r) => r.status === "completed" && !r.watch_started_at && r.finished_at).map((r) => ({ ...span(r.started_at ?? r.finished_at, r.finished_at), id: r.id as string }));
  const match = matchWorkout(mine, logged);
  if (match) {
    // sets typed in after the workout: the watch knows when it really happened
    const late = overlap(mine, match) < 0.3 ? { started_at: w.startedAt, finished_at: w.finishedAt, duration_s: w.durationS } : {};
    await run(db.from("strength_sessions").update({ ...cols, ...late }).eq("id", match.id).eq("user_id", userId));
    return "processed";
  }

  const planned = rows.filter((r) => r.date === w.date && r.status === "planned");
  const target = planned.length === 1 ? planned[0] : null;
  const { exercises } = workoutFromSets(await loadLibrary(db, userId), w.sets);
  const title = target?.title ?? (w.name?.slice(0, 80) || "Strength");
  let id: string;
  if (exercises.length) {
    id = (await finishWorkout(db, userId, { sessionId: target?.id ?? null, routineId: null, title, date: w.date, startedAt: w.startedAt, finishedAt: w.finishedAt, exercises, notes: null, rpe: null })).id;
    await run(db.from("strength_sessions").update({ ...cols, duration_s: w.durationS, watch_only: true }).eq("id", id).eq("user_id", userId));
  } else {
    const row = { ...cols, status: "completed", source: "athlete", started_at: w.startedAt, finished_at: w.finishedAt, duration_s: w.durationS, set_count: 0, total_volume_kg: 0, watch_only: true };
    if (target) await run(db.from("strength_sessions").update(row).eq("id", target.id).eq("user_id", userId));
    else await run(db.from("strength_sessions").insert({ ...row, user_id: userId, date: w.date, title }));
  }
  return "processed";
}
