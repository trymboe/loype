/** Strength arithmetic: estimated 1RM, volume, records, plates, warm-ups and units. Pure. Weights in kg. */
import type { Exercise, LoggedSet, SetKind, Tracking } from "./types";

export type WeightUnit = "kg" | "lb";
export const LB_PER_KG = 2.2046226218;

export const toUnit = (kg: number, unit: WeightUnit) => (unit === "lb" ? kg * LB_PER_KG : kg);
export const fromUnit = (v: number, unit: WeightUnit) => (unit === "lb" ? v / LB_PER_KG : v);

/** A weight for display: whole numbers without decimals, otherwise up to two (2.5, 1.25). */
export function fmtWeight(kg: number | null | undefined, unit: WeightUnit = "kg"): string {
  if (kg == null || !Number.isFinite(kg)) return "–";
  const v = toUnit(kg, unit);
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0$/, "");
}

/** Big numbers like weekly tonnage: 12 450 kg → "12.5 t" is less readable for most, so keep kg with thin grouping. */
export function fmtVolume(kg: number, unit: WeightUnit = "kg"): string {
  return Math.round(toUnit(kg, unit)).toLocaleString("en-GB").replace(/,/g, " ");
}

export function fmtClock(s: number | null | undefined): string {
  if (s == null || !Number.isFinite(s)) return "–";
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

/**
 * Estimated one-rep max. Epley up to 10 reps (it overestimates past that, so higher reps are capped at
 * 12 and still count, but only as a rough guide). One rep is the weight itself.
 */
export function e1rm(weightKg: number | null, reps: number | null): number | null {
  if (weightKg == null || reps == null || weightKg <= 0 || reps <= 0) return null;
  if (reps === 1) return weightKg;
  const r = Math.min(reps, 12);
  return weightKg * (1 + r / 30);
}

/** Weight you could lift for `reps` given a 1RM (inverse Epley). */
export function weightForReps(oneRm: number, reps: number): number {
  return reps <= 1 ? oneRm : oneRm / (1 + Math.min(reps, 12) / 30);
}

/** Load that counts for a set: bodyweight exercises add your bodyweight when it's known. */
export function effectiveLoad(tracking: Tracking, weightKg: number | null, bodyweightKg: number | null): number | null {
  if (tracking === "bodyweight") return bodyweightKg != null ? bodyweightKg + (weightKg ?? 0) : weightKg && weightKg > 0 ? weightKg : null;
  if (tracking === "assisted") return bodyweightKg != null ? Math.max(0, bodyweightKg - (weightKg ?? 0)) : null;
  return weightKg;
}

export const countsAsWork = (kind: SetKind) => kind !== "warmup";

/** Volume of one set (load × reps), counting warm-ups as nothing. */
export function setVolume(s: Pick<LoggedSet, "kind" | "weightKg" | "reps">, tracking: Tracking, bodyweightKg: number | null = null): number {
  if (!countsAsWork(s.kind) || !s.reps) return 0;
  if (tracking !== "weight_reps" && tracking !== "bodyweight" && tracking !== "assisted") return 0;
  const load = effectiveLoad(tracking, s.weightKg, bodyweightKg);
  return load ? load * s.reps : 0;
}

/** A set worth keeping: something was entered and it was ticked off. */
export function isLogged(s: LoggedSet, tracking: Tracking): boolean {
  if (!s.done) return false;
  switch (tracking) {
    case "weight_reps":
      return (s.reps ?? 0) > 0;
    case "bodyweight":
    case "assisted":
    case "reps":
      return (s.reps ?? 0) > 0;
    case "duration":
    case "weight_duration":
      return (s.durationS ?? 0) > 0;
    case "weight_distance":
    case "distance_duration":
      return (s.distanceM ?? 0) > 0 || (s.durationS ?? 0) > 0;
  }
}

/** Personal records for one exercise. */
export interface Records {
  bestE1rm: number | null;
  heaviest: number | null;
  mostReps: number | null;
  bestSetVolume: number | null;
  longestS: number | null;
  furthestM: number | null;
}

export const emptyRecords = (): Records => ({ bestE1rm: null, heaviest: null, mostReps: null, bestSetVolume: null, longestS: null, furthestM: null });

export type RecordKind = keyof Records;

export const RECORD_LABEL: Record<RecordKind, string> = {
  bestE1rm: "Estimated 1RM",
  heaviest: "Heaviest weight",
  mostReps: "Most reps",
  bestSetVolume: "Best set volume",
  longestS: "Longest time",
  furthestM: "Furthest distance",
};

type SetLike = Pick<LoggedSet, "kind" | "weightKg" | "reps" | "durationS" | "distanceM">;

/** What a set would be for each record (null when the record doesn't apply). */
export function setMetrics(s: SetLike, tracking: Tracking, bodyweightKg: number | null = null): Records {
  const out = emptyRecords();
  if (!countsAsWork(s.kind)) return out;
  const load = effectiveLoad(tracking, s.weightKg, bodyweightKg);
  const loaded = tracking === "weight_reps" || tracking === "weight_duration" || tracking === "weight_distance" || ((tracking === "bodyweight" || tracking === "assisted") && load != null);
  if (tracking === "weight_reps" || ((tracking === "bodyweight" || tracking === "assisted") && load != null)) {
    out.bestE1rm = e1rm(load, s.reps);
    out.bestSetVolume = load && s.reps ? load * s.reps : null;
  }
  if (loaded && s.weightKg != null && s.weightKg > 0 && tracking !== "assisted") out.heaviest = s.weightKg;
  if ((tracking === "bodyweight" || tracking === "reps" || tracking === "assisted" || tracking === "weight_reps") && s.reps) out.mostReps = s.reps;
  if ((tracking === "duration" || tracking === "weight_duration") && s.durationS) out.longestS = s.durationS;
  if ((tracking === "weight_distance" || tracking === "distance_duration") && s.distanceM) out.furthestM = s.distanceM;
  return out;
}

/** Adds a set to running records; returns which records it beat (ties don't count). */
export function updateRecords(rec: Records, s: SetLike, tracking: Tracking, bodyweightKg: number | null = null): RecordKind[] {
  const m = setMetrics(s, tracking, bodyweightKg);
  const beaten: RecordKind[] = [];
  for (const k of Object.keys(m) as RecordKind[]) {
    const v = m[k];
    if (v == null) continue;
    const prev = rec[k];
    if (prev == null || v > prev + 1e-9) {
      if (prev != null) beaten.push(k);
      rec[k] = v;
    }
  }
  return beaten;
}

/** Which records matter for an exercise, in display order. */
export function recordKinds(x: Pick<Exercise, "tracking">): RecordKind[] {
  switch (x.tracking) {
    case "weight_reps":
      return ["bestE1rm", "heaviest", "bestSetVolume", "mostReps"];
    case "bodyweight":
      return ["mostReps", "heaviest", "bestE1rm"];
    case "assisted":
    case "reps":
      return ["mostReps"];
    case "duration":
      return ["longestS"];
    case "weight_duration":
      return ["heaviest", "longestS"];
    case "weight_distance":
      return ["heaviest", "furthestM"];
    case "distance_duration":
      return ["furthestM", "longestS"];
  }
}

export const DEFAULT_PLATES_KG = [25, 20, 15, 10, 5, 2.5, 1.25];
export const DEFAULT_PLATES_LB = [45, 35, 25, 10, 5, 2.5];

/** Plates per side to load `totalKg` on a bar; `rest` is what couldn't be made up. */
export function platesPerSide(total: number, bar: number, plates: number[] = DEFAULT_PLATES_KG): { plates: number[]; rest: number } {
  let side = (total - bar) / 2;
  const out: number[] = [];
  if (side <= 0) return { plates: out, rest: Math.max(0, total - bar) };
  for (const p of [...plates].sort((a, b) => b - a)) {
    while (side >= p - 1e-9) {
      out.push(p);
      side -= p;
    }
  }
  return { plates: out, rest: Math.round(side * 2 * 1000) / 1000 };
}

/** Rounds to the nearest loadable step (2.5 kg on a barbell, 2 kg for dumbbells, …). */
export function roundTo(kg: number, step: number): number {
  return Math.round(kg / step) * step;
}

/**
 * Warm-up ramp before a working weight, for barbell-style lifts: empty bar, then about 40, 60 and 80 %.
 * Light working weights get fewer steps.
 */
export function warmupSets(workingKg: number, opts: { bar?: number; step?: number } = {}): { weightKg: number; reps: number }[] {
  const bar = opts.bar ?? 20;
  const step = opts.step ?? 2.5;
  if (workingKg <= bar * 1.25) return [];
  const ramp: [number, number][] = [
    [0.4, 5],
    [0.6, 3],
    [0.8, 2],
  ];
  const out: { weightKg: number; reps: number }[] = [{ weightKg: bar, reps: 10 }];
  for (const [pct, reps] of ramp) {
    const w = roundTo(workingKg * pct, step);
    if (w > out[out.length - 1].weightKg && w < workingKg) out.push({ weightKg: w, reps });
  }
  return out;
}
