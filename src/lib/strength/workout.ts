/** Turning routines into a workout to log, and summarising a logged one. Pure. */
import { setVolume, isLogged, updateRecords, emptyRecords, type Records, type RecordKind, e1rm, effectiveLoad } from "./math";
import { nextTarget, type Modifier, type PastPerformance } from "./progression";
import type { Library } from "./library";
import type { LoggedSet, RoutineExercise, WorkoutExercise } from "./types";
import type { WeightUnit } from "./math";

export const emptySet = (over: Partial<LoggedSet> = {}): LoggedSet => ({ kind: "working", weightKg: null, reps: null, durationS: null, distanceM: null, rpe: null, done: false, ...over });

/** The workout to log for a routine: targets from your history, sets pre-filled with them. */
export function buildWorkout(lib: Library, routine: RoutineExercise[], history: Map<string, PastPerformance[]>, opts: { modifier?: Modifier; unit?: WeightUnit } = {}): WorkoutExercise[] {
  const out: WorkoutExercise[] = [];
  for (const r of routine) {
    const x = lib.get(r.exerciseId);
    if (!x) continue;
    const next = nextTarget(x, r, history.get(r.exerciseId) ?? [], opts);
    const t = r.pinWeight && r.weightKg != null ? { ...next, weightKg: r.weightKg, reason: "Weight set for this session." } : next;
    out.push({
      exerciseId: r.exerciseId,
      restS: r.restS,
      superset: r.superset ?? null,
      notes: r.notes ?? null,
      target: { repMin: t.repMin, repMax: t.repMax, weightKg: t.weightKg, durationS: t.durationS, reason: t.reason },
      sets: Array.from({ length: t.sets }, () =>
        emptySet({
          weightKg: t.weightKg,
          reps: x.tracking === "duration" || x.tracking === "weight_duration" || x.tracking === "weight_distance" || x.tracking === "distance_duration" ? null : t.repMax === t.repMin ? t.repMin : null,
          durationS: t.durationS,
        }),
      ),
    });
  }
  return out;
}

export interface SessionSummary {
  volumeKg: number;
  sets: number;
  exercises: number;
  /** records beaten, by exercise */
  prs: { exerciseId: string; kinds: RecordKind[]; setIndex: number }[];
}

/**
 * Totals for a logged workout and the records it set, given your best before it.
 * The first time you do an exercise sets a baseline, not a record.
 */
export function summarise(lib: Library, exercises: WorkoutExercise[], before: Map<string, Records>, bodyweightKg: number | null): SessionSummary {
  let volumeKg = 0;
  let sets = 0;
  let count = 0;
  const prs: SessionSummary["prs"] = [];
  for (const ex of exercises) {
    const x = lib.get(ex.exerciseId);
    if (!x) continue;
    const logged = ex.sets.filter((s) => isLogged(s, x.tracking));
    if (!logged.length) continue;
    count++;
    const prior = before.get(ex.exerciseId);
    const rec: Records = prior ? { ...prior } : emptyRecords();
    ex.sets.forEach((s, i) => {
      if (!isLogged(s, x.tracking)) return;
      if (s.kind !== "warmup") sets++;
      volumeKg += setVolume(s, x.tracking, bodyweightKg);
      const beaten = updateRecords(rec, s, x.tracking, bodyweightKg);
      if (prior && beaten.length) prs.push({ exerciseId: ex.exerciseId, kinds: beaten, setIndex: i });
    });
  }
  // one line per exercise: the last set that beat something carries all the kinds beaten
  const merged = new Map<string, SessionSummary["prs"][number]>();
  for (const p of prs) {
    const m = merged.get(p.exerciseId);
    merged.set(p.exerciseId, m ? { exerciseId: p.exerciseId, kinds: [...new Set([...m.kinds, ...p.kinds])], setIndex: p.setIndex } : p);
  }
  return { volumeKg, sets, exercises: count, prs: [...merged.values()] };
}

/** Rows for strength_sets from a logged workout. */
export function setRows(lib: Library, exercises: WorkoutExercise[], summary: SessionSummary, bodyweightKg: number | null) {
  const prSets = new Set(summary.prs.map((p) => `${p.exerciseId}:${p.setIndex}`));
  const rows: {
    exercise_id: string;
    exercise_index: number;
    set_index: number;
    kind: string;
    weight_kg: number | null;
    reps: number | null;
    duration_s: number | null;
    distance_m: number | null;
    rpe: number | null;
    e1rm_kg: number | null;
    is_pr: boolean;
  }[] = [];
  exercises.forEach((ex, ei) => {
    const x = lib.get(ex.exerciseId);
    if (!x) return;
    ex.sets.forEach((s, si) => {
      if (!isLogged(s, x.tracking)) return;
      const load = effectiveLoad(x.tracking, s.weightKg, bodyweightKg);
      rows.push({
        exercise_id: ex.exerciseId,
        exercise_index: ei,
        set_index: si,
        kind: s.kind,
        weight_kg: s.weightKg,
        reps: s.reps,
        duration_s: s.durationS,
        distance_m: s.distanceM,
        rpe: s.rpe,
        e1rm_kg: s.kind === "warmup" || (x.tracking !== "weight_reps" && x.tracking !== "bodyweight" && x.tracking !== "assisted") ? null : e1rm(load, s.reps),
        is_pr: prSets.has(`${ex.exerciseId}:${si}`),
      });
    });
  });
  return rows;
}

/** Only the sets you ticked off, for storing a finished workout. */
export function keepLogged(lib: Library, exercises: WorkoutExercise[]): WorkoutExercise[] {
  return exercises
    .map((ex) => {
      const x = lib.get(ex.exerciseId);
      return x ? { ...ex, sets: ex.sets.filter((s) => isLogged(s, x.tracking)) } : null;
    })
    .filter((ex): ex is WorkoutExercise => !!ex && ex.sets.length > 0);
}
