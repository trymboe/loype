/**
 * Builds a strength program (a set of routines) from your goal, days and equipment. Pure.
 *
 * Evidence it leans on:
 * - Runners: heavy, low-rep lifting (≥80 % 1RM, 3–6 reps) and plyometrics improve running economy
 *   without adding bulk (Blagrove et al. 2018, Sports Med; Llanos-Lagos et al. 2024 meta-analysis).
 *   Single-leg, calf/soleus and hamstring (Nordic) work lower injury risk (van der Horst 2015; Lauersen 2014).
 * - Muscle: about 10–20 hard sets per muscle a week, 6–15 reps close to failure, works across rep
 *   ranges (Schoenfeld et al. 2017, 2019).
 * - Strength: lower reps at heavier loads, each lift two or three times a week (Grgic et al. 2018).
 * - Beginners progress fastest on full-body sessions 2–3 times a week.
 */
import { EXERCISES } from "./exercises";
import { ACCESS_EQUIPMENT, type Equipment, type Exercise, type ProgramConfig, type RoutineExercise, type StrengthGoal } from "./types";

export const PROGRAM_VERSION = "strength@1";

type Role = "main" | "secondary" | "accessory" | "power" | "core";

interface Slot {
  role: Role;
  /** candidate exercise ids, best first; the first one your equipment allows is used */
  pick: string[];
}

export interface RoutineDraft {
  name: string;
  focus: string;
  /** lower-body heavy: the scheduler keeps it away from the day before a key run */
  heavyLegs: boolean;
  exercises: RoutineExercise[];
}

// candidate lists, best first, from barbell to bodyweight
const C = {
  squat: ["barbell-back-squat", "safety-bar-squat", "hack-squat", "leg-press", "goblet-squat", "kettlebell-goblet-squat", "bodyweight-bulgarian-split-squat", "bodyweight-squat"],
  frontSquat: ["barbell-front-squat", "goblet-squat", "kettlebell-front-squat", "leg-press", "bodyweight-squat"],
  hinge: ["trap-bar-deadlift", "barbell-deadlift", "romanian-deadlift", "dumbbell-romanian-deadlift", "kettlebell-deadlift", "single-leg-glute-bridge"],
  rdl: ["romanian-deadlift", "dumbbell-romanian-deadlift", "kettlebell-single-leg-rdl", "single-leg-rdl", "single-leg-hip-thrust"],
  singleLeg: ["bulgarian-split-squat", "barbell-bulgarian-split-squat", "split-squat", "kettlebell-lunge", "bodyweight-bulgarian-split-squat"],
  stepUp: ["step-up", "barbell-step-up", "reverse-lunge", "kettlebell-lunge", "bodyweight-step-up"],
  slRdl: ["single-leg-rdl", "kettlebell-single-leg-rdl", "single-leg-hip-thrust"],
  hipThrust: ["barbell-hip-thrust", "dumbbell-hip-thrust", "single-leg-hip-thrust", "glute-bridge"],
  hamstring: ["nordic-curl", "lying-leg-curl", "seated-leg-curl", "slider-leg-curl"],
  calf: ["single-leg-calf-raise", "standing-calf-raise", "dumbbell-calf-raise", "bodyweight-calf-raise"],
  soleus: ["seated-calf-raise", "bent-knee-calf-raise", "single-leg-calf-raise", "bodyweight-calf-raise"],
  quadIso: ["leg-extension", "sissy-squat", "lateral-step-down"],
  adductor: ["copenhagen-plank", "hip-adduction", "lateral-lunge"],
  abductor: ["hip-abduction", "cable-hip-abduction", "banded-lateral-walk", "side-lying-hip-abduction"],
  bench: ["barbell-bench-press", "dumbbell-bench-press", "machine-chest-press", "kettlebell-floor-press", "push-up"],
  inclinePress: ["incline-dumbbell-press", "incline-bench-press", "smith-incline-press", "decline-push-up"],
  ohp: ["overhead-press", "dumbbell-shoulder-press", "machine-shoulder-press", "kettlebell-press", "pike-push-up"],
  row: ["barbell-row", "chest-supported-row", "seated-cable-row", "dumbbell-row", "kettlebell-row", "inverted-row", "band-row"],
  rowAlt: ["seated-cable-row", "dumbbell-row", "chest-supported-machine-row", "kettlebell-row", "ring-row", "band-row"],
  vpull: ["pull-up", "lat-pulldown", "machine-pulldown", "chin-up", "band-lat-pulldown", "band-assisted-pull-up"],
  vpullAlt: ["lat-pulldown", "chin-up", "neutral-grip-pull-up", "band-lat-pulldown", "inverted-row"],
  lateral: ["lateral-raise", "cable-lateral-raise", "band-lateral-raise", "y-raise"],
  rear: ["face-pull", "reverse-pec-deck", "rear-delt-fly", "band-face-pull", "band-pull-apart"],
  fly: ["cable-fly", "pec-deck", "dumbbell-fly", "band-chest-fly"],
  biceps: ["dumbbell-curl", "ez-bar-curl", "cable-curl", "kettlebell-curl", "band-curl"],
  triceps: ["triceps-pushdown", "overhead-dumbbell-extension", "skull-crusher", "band-pushdown", "diamond-push-up"],
  antiExtension: ["ab-wheel-rollout", "dead-bug", "plank"],
  antiRotation: ["pallof-press", "band-pallof-press", "side-plank"],
  flexion: ["hanging-leg-raise", "cable-crunch", "lying-leg-raise", "dead-bug"],
  carry: ["farmers-carry", "kettlebell-farmers-carry", "suitcase-carry"],
  plyo: ["pogo-hops", "box-jump", "squat-jump"],
  plyoBound: ["single-leg-hop", "bounding", "lateral-bound", "split-squat-jump"],
  power: ["kettlebell-swing", "power-clean", "medicine-ball-slam", "broad-jump"],
};

const S = (role: Role, pick: string[]): Slot => ({ role, pick });

interface DayTemplate {
  name: string;
  focus: string;
  heavyLegs: boolean;
  slots: Slot[];
}

function templates(goal: StrengthGoal, days: number): DayTemplate[] {
  if (goal === "running") {
    // two complementary full-body sessions; a third alternates (A B A, B A B …)
    const a: DayTemplate = {
      name: "Runner strength A",
      focus: "Heavy squat, single leg, calves and plyometrics",
      heavyLegs: true,
      slots: [S("power", C.plyo), S("main", C.squat), S("secondary", C.singleLeg), S("accessory", C.soleus), S("accessory", C.row), S("core", C.antiRotation)],
    };
    const b: DayTemplate = {
      name: "Runner strength B",
      focus: "Hinge, hamstrings, hips, calves and plyometrics",
      heavyLegs: true,
      slots: [S("power", C.plyoBound), S("main", C.hinge), S("secondary", C.stepUp), S("accessory", C.hamstring), S("accessory", C.calf), S("accessory", C.adductor), S("core", C.antiExtension)],
    };
    return days >= 2 ? [a, b] : [{ ...a, name: "Runner strength", focus: "Full body for runners", slots: [S("power", C.plyo), S("main", C.squat), S("secondary", C.slRdl), S("accessory", C.soleus), S("accessory", C.hamstring), S("core", C.antiRotation)] }];
  }

  const fullA: DayTemplate = {
    name: "Full body A",
    focus: "Squat, press, row",
    heavyLegs: true,
    slots: [S("main", C.squat), S("main", C.bench), S("secondary", C.row), S("secondary", C.rdl), S("accessory", C.lateral), S("accessory", C.calf), S("core", C.antiExtension)],
  };
  const fullB: DayTemplate = {
    name: "Full body B",
    focus: "Hinge, overhead press, pull-ups",
    heavyLegs: true,
    slots: [S("main", C.hinge), S("main", C.ohp), S("secondary", C.vpull), S("secondary", C.singleLeg), S("accessory", C.rear), S("accessory", C.biceps), S("core", C.antiRotation)],
  };
  const fullC: DayTemplate = {
    name: "Full body C",
    focus: "Single leg, incline press, rows, arms",
    heavyLegs: false,
    slots: [S("main", C.frontSquat), S("main", C.inclinePress), S("secondary", C.rowAlt), S("secondary", C.hipThrust), S("accessory", C.triceps), S("accessory", C.hamstring), S("core", C.carry)],
  };
  const upperA: DayTemplate = {
    name: "Upper A",
    focus: "Bench, rows, shoulders, arms",
    heavyLegs: false,
    slots: [S("main", C.bench), S("main", C.row), S("secondary", C.ohp), S("secondary", C.vpullAlt), S("accessory", C.lateral), S("accessory", C.triceps), S("accessory", C.biceps)],
  };
  const upperB: DayTemplate = {
    name: "Upper B",
    focus: "Overhead press, pull-ups, chest, rear delts",
    heavyLegs: false,
    slots: [S("main", C.ohp), S("main", C.vpull), S("secondary", C.inclinePress), S("secondary", C.rowAlt), S("accessory", C.fly), S("accessory", C.rear), S("accessory", C.biceps)],
  };
  const lowerA: DayTemplate = {
    name: "Lower A",
    focus: "Squat, hamstrings, calves",
    heavyLegs: true,
    slots: [S("main", C.squat), S("secondary", C.rdl), S("secondary", C.singleLeg), S("accessory", C.hamstring), S("accessory", C.calf), S("core", C.antiExtension)],
  };
  const lowerB: DayTemplate = {
    name: "Lower B",
    focus: "Hinge, glutes, quads",
    heavyLegs: true,
    slots: [S("main", C.hinge), S("secondary", C.frontSquat), S("secondary", C.hipThrust), S("accessory", C.quadIso), S("accessory", C.soleus), S("core", C.flexion)],
  };
  const push: DayTemplate = {
    name: "Push",
    focus: "Chest, shoulders, triceps",
    heavyLegs: false,
    slots: [S("main", C.bench), S("secondary", C.ohp), S("secondary", C.inclinePress), S("accessory", C.lateral), S("accessory", C.fly), S("accessory", C.triceps)],
  };
  const pull: DayTemplate = {
    name: "Pull",
    focus: "Back, rear delts, biceps",
    heavyLegs: false,
    slots: [S("main", C.vpull), S("secondary", C.row), S("secondary", C.rowAlt), S("accessory", C.rear), S("accessory", C.biceps), S("core", C.flexion)],
  };
  const legs: DayTemplate = {
    name: "Legs",
    focus: "Squat, hinge, single leg, calves",
    heavyLegs: true,
    slots: [S("main", C.squat), S("secondary", C.rdl), S("secondary", C.singleLeg), S("accessory", C.hamstring), S("accessory", C.calf), S("core", C.antiRotation)],
  };

  if (days <= 1) return [{ ...fullA, name: "Full body", focus: "All the main patterns once a week", slots: [S("main", C.squat), S("main", C.bench), S("secondary", C.row), S("secondary", C.rdl), S("accessory", C.ohp), S("core", C.antiExtension)] }];
  if (days === 2) return [fullA, fullB];
  if (days === 3) return [fullA, fullB, fullC];
  if (days === 4) return [upperA, lowerA, upperB, lowerB];
  return [upperA, lowerA, push, pull, legs];
}

interface Dose {
  sets: number;
  repMin: number;
  repMax: number;
  restS: number;
}

function dose(goal: StrengthGoal, role: Role, level: ProgramConfig["level"]): Dose {
  const extra = level === "beginner" ? -1 : level === "advanced" ? 1 : 0;
  const sets = (n: number) => Math.max(2, n + (role === "main" || role === "secondary" ? extra : 0));
  if (role === "power") return { sets: 3, repMin: 5, repMax: 8, restS: 90 };
  if (role === "core") return { sets: 3, repMin: 8, repMax: 12, restS: 60 };
  switch (goal) {
    case "running":
      // heavy and few: strength without fatigue that spills into the running
      if (role === "main") return { sets: sets(3), repMin: 4, repMax: 6, restS: 180 };
      if (role === "secondary") return { sets: sets(3), repMin: 6, repMax: 8, restS: 120 };
      return { sets: 3, repMin: 8, repMax: 12, restS: 75 };
    case "strength":
      if (role === "main") return { sets: sets(4), repMin: 3, repMax: 5, restS: 210 };
      if (role === "secondary") return { sets: sets(3), repMin: 6, repMax: 8, restS: 150 };
      return { sets: 3, repMin: 8, repMax: 12, restS: 75 };
    case "hypertrophy":
      if (role === "main") return { sets: sets(3), repMin: 6, repMax: 10, restS: 150 };
      if (role === "secondary") return { sets: sets(3), repMin: 8, repMax: 12, restS: 120 };
      return { sets: sets(3), repMin: 10, repMax: 15, restS: 75 };
    case "general":
      if (role === "main") return { sets: sets(3), repMin: 5, repMax: 8, restS: 150 };
      if (role === "secondary") return { sets: sets(3), repMin: 8, repMax: 10, restS: 120 };
      return { sets: 2, repMin: 10, repMax: 15, restS: 60 };
  }
}

const byId = new Map(EXERCISES.map((x) => [x.id, x]));

function choose(slot: Slot, gear: Set<Equipment>, used: Set<string>): Exercise | null {
  for (const id of slot.pick) {
    const x = byId.get(id);
    if (x && gear.has(x.equipment) && !used.has(id)) return x;
  }
  return null;
}

/** Rough minutes for an exercise: each set's work plus the rest after it, and a minute to set up. */
export function exerciseMinutes(r: Pick<RoutineExercise, "sets" | "restS" | "durationS" | "repMax">): number {
  const work = r.durationS ? r.durationS : r.repMax * 4;
  return 1 + (r.sets * (work + r.restS)) / 60;
}

export function routineMinutes(ex: RoutineExercise[]): number {
  return Math.round(ex.reduce((s, r) => s + exerciseMinutes(r), 0) + 5); // + warm-up
}

/** Routines for a program. Accessories are dropped from the end of a day until it fits the time you have. */
export function buildRoutines(cfg: Pick<ProgramConfig, "goal" | "daysPerWeek" | "access" | "level" | "sessionMinutes">): RoutineDraft[] {
  const gear = new Set(ACCESS_EQUIPMENT[cfg.access]);
  return templates(cfg.goal, cfg.daysPerWeek).map((t) => {
    const used = new Set<string>();
    const ex: RoutineExercise[] = [];
    for (const slot of t.slots) {
      const x = choose(slot, gear, used);
      if (!x) continue;
      used.add(x.id);
      const d = dose(cfg.goal, slot.role, cfg.level);
      const timed = x.tracking === "duration" || x.tracking === "weight_duration";
      const carry = x.tracking === "weight_distance";
      ex.push({
        exerciseId: x.id,
        sets: d.sets,
        repMin: timed || carry ? 1 : x.pattern === "plyo" ? 5 : d.repMin,
        repMax: timed || carry ? 1 : x.pattern === "plyo" ? 8 : d.repMax,
        durationS: timed ? (x.id === "copenhagen-plank" ? 20 : 30) : null,
        restS: d.restS,
        notes: x.id === "nordic-curl" ? "Lower as slowly as you can; use your hands to come back up." : x.pattern === "plyo" ? "Quality over quantity: stop when contacts get slow." : null,
      });
    }
    // fit the time: drop accessories, then trim a set from secondaries
    const isAccessory = (r: RoutineExercise) => {
      const x = byId.get(r.exerciseId);
      return !!x && x.mechanic === "isolation";
    };
    while (routineMinutes(ex) > cfg.sessionMinutes && ex.filter(isAccessory).length > 1) {
      const i = ex.map(isAccessory).lastIndexOf(true);
      ex.splice(i, 1);
    }
    for (const r of [...ex].reverse()) {
      if (routineMinutes(ex) <= cfg.sessionMinutes) break;
      if (r.sets > 2) r.sets -= 1;
    }
    return { name: t.name, focus: t.focus, heavyLegs: t.heavyLegs, exercises: ex };
  });
}
