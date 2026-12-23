/** Strength progress aggregates: weekly totals, sets per muscle, best lifts and their trend. Pure. */
import { addDaysIso, weekStart } from "../dates";
import type { Library } from "./library";
import { MUSCLE_BODY_PART, type BodyPart, type Muscle } from "./types";

export interface StrengthWeek {
  weekStart: string;
  sessions: number;
  sets: number;
  volumeKg: number;
  minutes: number;
}

export function weeklyStrength(sessions: { date: string; set_count: number | null; total_volume_kg: number | null; duration_s: number | null }[], from: string, today: string): StrengthWeek[] {
  const out: StrengthWeek[] = [];
  for (let w = weekStart(from); w <= today; w = addDaysIso(w, 7)) out.push({ weekStart: w, sessions: 0, sets: 0, volumeKg: 0, minutes: 0 });
  const idx = new Map(out.map((w, i) => [w.weekStart, i]));
  for (const s of sessions) {
    const i = idx.get(weekStart(s.date));
    if (i == null) continue;
    out[i].sessions++;
    out[i].sets += s.set_count ?? 0;
    out[i].volumeKg += s.total_volume_kg ?? 0;
    out[i].minutes += Math.round((s.duration_s ?? 0) / 60);
  }
  return out;
}

/**
 * Hard sets per muscle group: a set counts fully for its main muscles and half for the others
 * (the usual way to count weekly volume, e.g. in Schoenfeld's dose-response work). Warm-ups don't count.
 */
export function setsPerBodyPart(lib: Library, sets: { exercise_id: string; kind: string }[]): Record<BodyPart, number> {
  const out = { chest: 0, back: 0, shoulders: 0, arms: 0, core: 0, legs: 0, glutes: 0, full_body: 0, cardio: 0 } as Record<BodyPart, number>;
  for (const s of sets) {
    if (s.kind === "warmup") continue;
    const x = lib.get(s.exercise_id);
    if (!x || x.pattern === "cardio" || x.pattern === "mobility") continue;
    const parts = new Map<BodyPart, number>();
    const add = (m: Muscle, v: number) => {
      const p = MUSCLE_BODY_PART[m];
      parts.set(p, Math.max(parts.get(p) ?? 0, v));
    };
    for (const m of x.secondary) add(m, 0.5);
    for (const m of x.primary) add(m, 1);
    for (const [p, v] of parts) out[p] += v;
  }
  return out;
}

export interface LiftTrend {
  exerciseId: string;
  best: number;
  bestDate: string;
  /** best in the 8 weeks before the last 4, for comparison */
  before: number | null;
  sessions: number;
}

/** Your best estimated 1RM per exercise, and how it compares with a month or two ago. */
export function liftTrends(sets: { exercise_id: string; session_id: string; date: string; e1rm_kg: number | null }[], today: string): LiftTrend[] {
  const recentFrom = addDaysIso(today, -28);
  const beforeFrom = addDaysIso(today, -84);
  const by = new Map<string, LiftTrend & { ids: Set<string> }>();
  for (const s of sets) {
    if (s.e1rm_kg == null) continue;
    const t = by.get(s.exercise_id) ?? { exerciseId: s.exercise_id, best: 0, bestDate: s.date, before: null, sessions: 0, ids: new Set<string>() };
    t.ids.add(s.session_id);
    if (s.e1rm_kg > t.best) {
      t.best = s.e1rm_kg;
      t.bestDate = s.date;
    }
    if (s.date >= beforeFrom && s.date < recentFrom) t.before = Math.max(t.before ?? 0, s.e1rm_kg);
    by.set(s.exercise_id, t);
  }
  return [...by.values()].map(({ ids, ...t }) => ({ ...t, sessions: ids.size })).sort((a, b) => b.sessions - a.sessions || b.best - a.best);
}
