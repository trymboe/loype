import { describe, expect, it } from "vitest";
import { trainingPaces } from "@/lib/analytics/fitness/vdot";
import { derivePhysiology, hrZones } from "@/lib/analytics/fitness/physiology";
import { retargetHr } from "@/lib/planning/adapt";
import { buildWorkout, type TargetContext } from "@/lib/planning/workouts";
import type { Baseline, Step } from "@/lib/planning/types";

type Leaf = Exclude<Step, { kind: "repeat" }>;

const zonesFor = (max: number) => hrZones(derivePhysiology("2026-12-28", { max_hr: max, max_hr_source: "manual", resting_hr: null, resting_hr_source: null, birth_year: null, sex: null }, [], []))!;
const ctxFor = (max: number): TargetContext => ({ baseline: { vdot: 42, paceZones: trainingPaces(42), hrZones: zonesFor(max) } as unknown as Baseline, racePace: null, raceLabel: null });

describe("HR targets follow new zones", () => {
  it("re-expresses HR targets in the new zones and keeps paces", () => {
    const w = buildWorkout({ type: "threshold", minutes: 50 }, ctxFor(190));
    const steps = retargetHr(w.steps, ctxFor(200));
    const flat = (ss: Step[]): Leaf[] => ss.flatMap((s) => (s.kind === "repeat" ? flat(s.steps) : [s]));
    const before = flat(w.steps);
    const after = flat(steps);
    const thr = after.find((s) => s.target.zone === "threshold")!;
    expect([thr.target.hrMin, thr.target.hrMax]).toEqual([174, 183]); // I-4 at max HR 200
    expect(thr.target.label).toContain("HR 174–183");
    after.forEach((s, i) => {
      expect(s.target.paceFast).toBe(before[i].target.paceFast);
      expect(s.target.paceSlow).toBe(before[i].target.paceSlow);
      expect(s.target.label.match(/HR /g)?.length ?? 0).toBeLessThanOrEqual(1);
    });
  });

  it("changes nothing when the zones are the same", () => {
    const w = buildWorkout({ type: "easy", minutes: 40 }, ctxFor(195));
    expect(retargetHr(w.steps, ctxFor(195))).toEqual(w.steps);
  });
});
