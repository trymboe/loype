/** Which kinds of training you use Løype for (athlete_profile.preferences.training). Pure. */
import type { WeightUnit } from "./math";

/** Which kind of training wins when the two compete for a day or for your legs. */
export type Focus = "running" | "balanced" | "strength";

export const FOCUS_LABEL: Record<Focus, { label: string; hint: string }> = {
  running: { label: "Running first", hint: "Training for a race: lifting fits around key runs, lighter before them, light in taper." },
  balanced: { label: "Balanced", hint: "Both count: heavy legs stay off the day before key runs, but lifting keeps its full load." },
  strength: { label: "Strength first", hint: "Lifting keeps its days and full load, and your runs move around it. Turn Running off if you stop running." },
};

export interface TrainingModes {
  running: boolean;
  strength: boolean;
  focus: Focus;
  unit: WeightUnit;
  /** default rest between sets in seconds when an exercise has none */
  restS: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Both kinds are on unless you turn one off (More → Training types); at least one always is. */
export function readModes(prefs: Record<string, any> | null | undefined): TrainingModes {
  const t = (prefs?.training ?? {}) as Record<string, any>;
  const running = t.running !== false;
  const strength = t.strength !== false || !running;
  const focus: Focus = !running ? "strength" : !strength ? "running" : t.focus === "running" || t.focus === "strength" ? t.focus : "balanced";
  return { running, strength, focus, unit: t.unit === "lb" ? "lb" : "kg", restS: Number.isFinite(t.restS) && t.restS >= 15 && t.restS <= 600 ? t.restS : 120 };
}
