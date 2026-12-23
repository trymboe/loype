/**
 * Next-session targets from what you actually lifted: double progression. Work inside a rep range;
 * when every working set reaches the top of the range, add the smallest sensible load and start again
 * at the bottom. Two sessions in a row short of the range at the same load: back off about 10 %.
 * This is the progression Strong/Hevy users run by hand, and the one most beginner and intermediate
 * programs use (e.g. Helms et al., The Muscle and Strength Pyramid). Pure.
 */
import { fmtWeight, roundTo, type WeightUnit, LB_PER_KG } from "./math";
import type { Exercise, LoggedSet, RoutineExercise } from "./types";

export type Modifier = "normal" | "light" | "deload";

/** One past session's sets of an exercise, newest first when passed in a list. */
export interface PastPerformance {
  date: string;
  /** light and deload sessions don't set the bar for the next normal one */
  modifier?: Modifier;
  sets: Pick<LoggedSet, "kind" | "weightKg" | "reps" | "durationS" | "distanceM">[];
}

export interface Target {
  sets: number;
  repMin: number;
  repMax: number;
  weightKg: number | null;
  durationS: number | null;
  reason: string;
}

const LOWER = new Set(["squat", "hinge", "lunge", "calf", "leg_iso", "glute_iso", "strongman", "carry"]);

/** The smallest sensible jump in load for an exercise, in kg. */
export function loadStep(x: Pick<Exercise, "equipment" | "pattern">, currentKg: number | null, unit: WeightUnit = "kg"): number {
  const lower = LOWER.has(x.pattern);
  if (unit === "lb") {
    const lb = x.equipment === "dumbbell" || x.equipment === "kettlebell" ? 5 : lower && (currentKg ?? 0) >= 60 ? 10 : 5;
    return lb / LB_PER_KG;
  }
  switch (x.equipment) {
    case "barbell":
    case "smith":
    case "trap_bar":
    case "landmine":
    case "ez_bar":
      return lower && (currentKg ?? 0) >= 60 ? 5 : 2.5;
    case "dumbbell":
      return 2;
    case "kettlebell":
      return 4;
    case "machine":
    case "cable":
    case "sled":
      return lower ? 5 : 2.5;
    case "keg":
    case "sandbag":
      return 5;
    default:
      return 2.5;
  }
}

const working = (p: PastPerformance) => p.sets.filter((s) => s.kind === "working" || s.kind === "failure");
const topWeight = (p: PastPerformance) => Math.max(0, ...working(p).map((s) => s.weightKg ?? 0));

/** Sets and reps for a planned session, after the week's modifier (light days and deload weeks). */
export function applyModifier(r: RoutineExercise, mod: Modifier): { sets: number; repMin: number; repMax: number } {
  if (mod === "deload") return { sets: Math.max(1, Math.round(r.sets * 0.6)), repMin: r.repMin, repMax: r.repMin };
  if (mod === "light") return { sets: Math.max(1, r.sets - 1), repMin: r.repMin, repMax: r.repMax };
  return { sets: r.sets, repMin: r.repMin, repMax: r.repMax };
}

/**
 * Targets for the next time you do an exercise. `past` is newest first. Timed exercises add five
 * seconds once every set reaches the target; bodyweight exercises add reps, then a little load.
 */
export function nextTarget(x: Exercise, r: RoutineExercise, past: PastPerformance[], opts: { modifier?: Modifier; unit?: WeightUnit } = {}): Target {
  const mod = opts.modifier ?? "normal";
  const { sets, repMin, repMax } = applyModifier(r, mod);
  const timed = x.tracking === "duration" || x.tracking === "weight_duration";
  const normal = past.filter((h) => !h.modifier || h.modifier === "normal");
  const history = normal.length ? normal : past;
  const last = history.find((h) => working(h).length > 0);

  if (timed) {
    const base = r.durationS ?? 30;
    if (!last) return { sets, repMin, repMax, weightKg: r.weightKg ?? null, durationS: base, reason: "First time: hold with good form, stop before it breaks down." };
    const ws = working(last);
    const held = Math.min(...ws.map((s) => s.durationS ?? 0));
    const best = Math.max(...ws.map((s) => s.durationS ?? 0));
    if (mod !== "normal") return { sets, repMin, repMax, weightKg: topWeight(last) || null, durationS: Math.max(10, Math.round(held * 0.8)), reason: modReason(mod) };
    const hit = held >= base;
    return {
      sets,
      repMin,
      repMax,
      weightKg: topWeight(last) || (r.weightKg ?? null),
      durationS: hit ? Math.max(base, best) + 5 : Math.max(base, held),
      reason: hit ? `You held ${held}s on every set last time: add five seconds.` : `Aim to hold ${Math.max(base, held)}s on every set.`,
    };
  }

  if (x.tracking === "reps" || x.tracking === "weight_distance" || x.tracking === "distance_duration") {
    const reason = last ? "Match or beat last time." : "First time: start comfortably.";
    return { sets, repMin, repMax, weightKg: last ? topWeight(last) || null : (r.weightKg ?? null), durationS: null, reason };
  }

  if (!last) {
    return {
      sets,
      repMin,
      repMax,
      weightKg: r.weightKg ?? null,
      durationS: null,
      reason:
        x.tracking === "bodyweight"
          ? `First time: as many good reps as you can, up to ${repMax}.`
          : `First time: pick a weight you could lift about ${repMax + 2} times, so ${repMax} feel solid with a couple left in the tank.`,
    };
  }

  const ws = working(last);
  const w = topWeight(last);
  const atTop = ws.filter((s) => (s.weightKg ?? 0) >= w - 1e-9);
  const allTop = atTop.length >= r.sets && atTop.every((s) => (s.reps ?? 0) >= repMax);
  const short = atTop.some((s) => (s.reps ?? 0) < repMin);
  const prev = history.filter((h) => working(h).length > 0)[1];
  const shortTwice = short && prev && Math.abs(topWeight(prev) - w) < 1e-9 && working(prev).some((s) => (s.reps ?? 0) < repMin);
  const step = loadStep(x, w, opts.unit);
  const fmt = (kg: number) => `${fmtWeight(opts.unit === "lb" ? Math.round(kg * LB_PER_KG) / LB_PER_KG : kg, opts.unit)} ${opts.unit ?? "kg"}`;
  const snap = (kg: number) => (opts.unit === "lb" ? roundTo(kg * LB_PER_KG, 2.5) / LB_PER_KG : roundTo(kg, x.equipment === "dumbbell" || x.equipment === "kettlebell" ? 1 : 2.5));

  if (mod !== "normal") {
    // on an assisted machine the number is help, so easier means more of it
    const easier = mod === "deload" ? 0.15 : 0.1;
    const kg = w > 0 ? snap(w * (x.tracking === "assisted" ? 1 + easier : 1 - easier)) : null;
    return { sets, repMin, repMax, weightKg: kg, durationS: null, reason: modReason(mod) };
  }

  if (x.tracking === "bodyweight" || x.tracking === "assisted") {
    const best = Math.max(...ws.map((s) => s.reps ?? 0));
    if (allTop) {
      if (x.tracking === "assisted") return { sets, repMin, repMax, weightKg: w > 0 ? Math.max(0, snap(w - step)) : null, durationS: null, reason: "All sets at the top of the range: take a little less assistance." };
      return { sets, repMin, repMax, weightKg: w > 0 ? snap(w + step) : null, durationS: null, reason: w > 0 ? `All sets at ${repMax}: add ${fmt(step)}.` : `All sets at ${repMax}: aim for ${best + 1}, or add a little weight.` };
    }
    return { sets, repMin, repMax, weightKg: w > 0 ? w : null, durationS: null, reason: `Aim for one more rep than last time on at least one set.` };
  }

  if (allTop && w > 0) return { sets, repMin, repMax, weightKg: snap(w + step), durationS: null, reason: `You hit ${repMax} reps on every set at ${fmt(w)}: go up ${fmt(step)} and build the reps again.` };
  if (shortTwice && w > 0) return { sets, repMin, repMax, weightKg: snap(w * 0.9), durationS: null, reason: `Two sessions short of ${repMin} reps at ${fmt(w)}: back off about 10 % and build up again.` };
  const lastReps = atTop.map((s) => s.reps ?? 0).join(", ");
  return {
    sets,
    repMin,
    repMax,
    weightKg: w > 0 ? w : null,
    durationS: null,
    reason: w > 0 ? `Same weight as last time (${lastReps} reps): add a rep where you can, up to ${repMax}.` : `Match last time and add a rep where you can.`,
  };
}

function modReason(mod: Modifier): string {
  return mod === "deload"
    ? "Deload week: fewer sets, about 85 % of your usual weight. You come back stronger."
    : "Lighter today to stay fresh: one set fewer and about 90 % of your usual weight.";
}
