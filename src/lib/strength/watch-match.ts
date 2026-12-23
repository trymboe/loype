/** Matching a watch recording to a workout logged in the app, and naming the exercises the watch counted. Pure. */
import type { RecordedSet } from "../fit/types";
import type { Library } from "./library";
import type { LoggedSet, WorkoutExercise } from "./types";

export interface Interval {
  start: number;
  end: number;
}

const MIN = 60_000;
/** Sets typed in afterwards still belong to the recording when you start logging within this time of stopping the watch. */
const LOG_AFTER_MS = 3 * 60 * MIN;

/** Share of the shorter interval that the two have in common, 0–1. */
export function overlap(a: Interval, b: Interval): number {
  const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const shorter = Math.max(MIN, Math.min(a.end - a.start, b.end - b.start));
  return Math.max(0, Math.min(1, shared / shorter));
}

/** The same workout seen by two sources: mostly the same stretch of time. */
export const sameRecording = (a: Interval, b: Interval) => overlap(a, b) >= 0.5 && Math.abs(a.start - b.start) < 10 * MIN;

/** The logged workout a recording belongs to: overlapping in time, else logged shortly after the watch was stopped. */
export function matchWorkout<T extends Interval>(watch: Interval, logged: T[]): T | null {
  const byOverlap = logged.map((l) => ({ l, o: overlap(watch, l) })).sort((a, b) => b.o - a.o)[0];
  if (byOverlap && byOverlap.o >= 0.3) return byOverlap.l;
  return logged.filter((l) => l.start >= watch.start && l.start - watch.end <= LOG_AFTER_MS).sort((a, b) => a.start - b.start)[0] ?? null;
}

/** Garmin's exercise names that mean one exercise in the library. */
const BY_NAME: Record<string, string> = {
  barbellBenchPress: "barbell-bench-press",
  closeGripBarbellBenchPress: "close-grip-bench-press",
  inclineBarbellBenchPress: "incline-bench-press",
  barbellFloorPress: "floor-press",
  dumbbellBenchPress: "dumbbell-bench-press",
  inclineDumbbellBenchPress: "incline-dumbbell-press",
  declineDumbbellBenchPress: "decline-dumbbell-press",
  dumbbellFloorPress: "dumbbell-floor-press",
  smithMachineBenchPress: "smith-bench-press",
  inclineSmithMachineBenchPress: "smith-incline-press",
  kettlebellChestPress: "kettlebell-floor-press",
  barbellDeadlift: "barbell-deadlift",
  sumoDeadlift: "sumo-deadlift",
  romanianDeadlift: "romanian-deadlift",
  barbellStraightLegDeadlift: "stiff-leg-deadlift",
  straightLegDeadlift: "stiff-leg-deadlift",
  dumbbellStraightLegDeadlift: "dumbbell-romanian-deadlift",
  trapBarDeadlift: "trap-bar-deadlift",
  rackPull: "rack-pull",
  kettlebellDeadlift: "kettlebell-deadlift",
  singleLegRomanianDeadliftWithDumbbell: "single-leg-rdl",
  barbellBackSquat: "barbell-back-squat",
  backSquats: "barbell-back-squat",
  weightedBackSquats: "barbell-back-squat",
  barbellFrontSquat: "barbell-front-squat",
  barbellBoxSquat: "barbell-box-squat",
  zercherSquat: "barbell-zercher-squat",
  overheadBarbellSquat: "barbell-overhead-squat",
  barbellHackSquat: "hack-squat",
  legPress: "leg-press",
  gobletSquat: "goblet-squat",
  dumbbellSquat: "dumbbell-squat",
  dumbbellSplitSquat: "split-squat",
  airSquat: "bodyweight-squat",
  squat: "bodyweight-squat",
  pistolSquat: "pistol-squat",
  dumbbellStepUp: "step-up",
  barbellStepUp: "barbell-step-up",
  stepUp: "bodyweight-step-up",
  thrusters: "thruster",
  dumbbellThrusters: "dumbbell-thruster",
  wallBall: "wall-ball",
  barbellRow: "barbell-row",
  bentOverRowWithBarbell: "barbell-row",
  reverseGripBarbellRow: "barbell-row",
  tBarRow: "t-bar-row",
  dumbbellRow: "dumbbell-row",
  oneArmBentOverRow: "dumbbell-row",
  bentOverRowWithDumbell: "dumbbell-bent-over-row",
  chestSupportedDumbbellRow: "chest-supported-row",
  kettlebellRow: "kettlebell-row",
  seatedCableRow: "seated-cable-row",
  singleArmCableRow: "single-arm-cable-row",
  invertedRow: "inverted-row",
  ringRow: "ring-row",
  facePull: "face-pull",
  bandedFacePulls: "band-face-pull",
  pullUp: "pull-up",
  chinUp: "chin-up",
  neutralGripPullUp: "neutral-grip-pull-up",
  weightedPullUp: "weighted-pull-up",
  weightedChinUp: "weighted-chin-up",
  bandAssistedPullUp: "band-assisted-pull-up",
  bandedPullUps: "band-assisted-pull-up",
  latPulldown: "lat-pulldown",
  wideGripLatPulldown: "lat-pulldown",
  closeGripLatPulldown: "close-grip-lat-pulldown",
  straightArmPulldown: "straight-arm-pulldown",
  overheadBarbellPress: "overhead-press",
  barbellShoulderPress: "overhead-press",
  militaryPress: "overhead-press",
  strictPress: "overhead-press",
  barbellPushPress: "push-press",
  seatedBarbellShoulderPress: "seated-barbell-press",
  dumbbellShoulderPress: "dumbbell-shoulder-press",
  overheadDumbbellPress: "dumbbell-shoulder-press",
  seatedDumbbellShoulderPress: "seated-dumbbell-press",
  singleArmDumbbellShoulderPress: "single-arm-dumbbell-press-standing",
  arnoldPress: "arnold-press",
  smithMachineOverheadPress: "smith-shoulder-press",
  weightPlateFrontRaise: "plate-front-raise",
  dumbbellFrontRaise: "front-raise",
  barbellBicepsCurl: "barbell-curl",
  standingEzBarBicepsCurl: "ez-bar-curl",
  dumbbellBicepsCurl: "dumbbell-curl",
  standingDumbbellBicepsCurl: "dumbbell-curl",
  dumbbellHammerCurl: "hammer-curl",
  inclineDumbbellBicepsCurl: "incline-dumbbell-curl",
  oneArmConcentrationCurl: "concentration-curl",
  ezBarPreacherCurl: "preacher-curl",
  cableBicepsCurl: "cable-curl",
  kettlebellBicepsCurl: "kettlebell-curl",
  barbellWristCurl: "wrist-curl",
  tricepsPressdown: "triceps-pushdown",
  ropePressdown: "rope-pushdown",
  cableOverheadTricepsExtension: "overhead-cable-extension",
  lyingEzBarTricepsExtension: "skull-crusher",
  dumbbellLyingTricepsExtension: "dumbbell-skull-crusher",
  overheadDumbbellTricepsExtension: "overhead-dumbbell-extension",
  dumbbellKickback: "dumbbell-kickback",
  bodyWeightDip: "triceps-dip",
  benchDip: "bench-dip",
  weightedDip: "weighted-dip",
  dumbbellLunge: "dumbbell-lunge",
  barbellLunge: "barbell-lunge",
  walkingLunge: "walking-lunge",
  walkingDumbbellLunge: "walking-lunge",
  dumbbellReverseLunge: "reverse-lunge",
  dumbbellBulgarianSplitSquat: "bulgarian-split-squat",
  barbellBulgarianSplitSquat: "barbell-bulgarian-split-squat",
  curtsyLunge: "curtsy-lunge",
  sideLunge: "lateral-lunge",
  barbellHipThrustWithBench: "barbell-hip-thrust",
  barbellHipThrustOnFloor: "barbell-glute-bridge",
  hipRaise: "glute-bridge",
  singleLegHipRaise: "single-leg-glute-bridge",
  kettlebellSwing: "kettlebell-swing",
};

/** When the watch only knows the kind of movement: the usual exercise with and without weight. */
const BY_CATEGORY: Record<string, { loaded: string; free: string }> = {
  benchPress: { loaded: "barbell-bench-press", free: "barbell-bench-press" },
  squat: { loaded: "barbell-back-squat", free: "bodyweight-squat" },
  deadlift: { loaded: "barbell-deadlift", free: "barbell-deadlift" },
  row: { loaded: "dumbbell-row", free: "inverted-row" },
  shoulderPress: { loaded: "dumbbell-shoulder-press", free: "dumbbell-shoulder-press" },
  pullUp: { loaded: "weighted-pull-up", free: "pull-up" },
  pushUp: { loaded: "weighted-push-up", free: "push-up" },
  curl: { loaded: "dumbbell-curl", free: "dumbbell-curl" },
  tricepsExtension: { loaded: "triceps-pushdown", free: "triceps-pushdown" },
  lateralRaise: { loaded: "lateral-raise", free: "lateral-raise" },
  lunge: { loaded: "dumbbell-lunge", free: "bodyweight-lunge" },
  hipRaise: { loaded: "barbell-hip-thrust", free: "glute-bridge" },
  hipSwing: { loaded: "kettlebell-swing", free: "kettlebell-swing" },
  calfRaise: { loaded: "dumbbell-calf-raise", free: "bodyweight-calf-raise" },
  legCurl: { loaded: "lying-leg-curl", free: "lying-leg-curl" },
  legRaise: { loaded: "hanging-leg-raise", free: "hanging-leg-raise" },
  flye: { loaded: "dumbbell-fly", free: "dumbbell-fly" },
  shrug: { loaded: "dumbbell-shrug", free: "dumbbell-shrug" },
  crunch: { loaded: "crunch", free: "crunch" },
  sitUp: { loaded: "sit-up", free: "sit-up" },
  hyperextension: { loaded: "weighted-back-extension", free: "back-extension" },
  plank: { loaded: "weighted-plank", free: "plank" },
};

/** A library exercise for a set the watch recorded, or null when it isn't clear enough. */
export function exerciseForSet(s: Pick<RecordedSet, "category" | "name" | "weightKg">): string | null {
  if (s.name && BY_NAME[s.name]) return BY_NAME[s.name];
  // a named exercise that isn't in the library must not be logged as something else
  if (s.name || !s.category) return null;
  const c = BY_CATEGORY[s.category];
  return c ? (s.weightKg ? c.loaded : c.free) : null;
}

/** The watch's sets as a logged workout. Sets it couldn't name are counted, not guessed. */
export function workoutFromSets(lib: Library, sets: RecordedSet[], defaultRestS = 120): { exercises: WorkoutExercise[]; unnamed: number } {
  const exercises: WorkoutExercise[] = [];
  let unnamed = 0;
  for (const s of sets) {
    const id = exerciseForSet(s);
    const x = id ? lib.get(id) : undefined;
    if (!id || !x) {
      unnamed++;
      continue;
    }
    const timed = x.tracking === "duration" || x.tracking === "weight_duration";
    const set: LoggedSet = { kind: "working", weightKg: s.weightKg, reps: timed ? null : s.reps, durationS: timed && s.durationS ? Math.round(s.durationS) : null, distanceM: null, rpe: null, done: true };
    if (!timed && !s.reps) {
      unnamed++;
      continue;
    }
    const last = exercises[exercises.length - 1];
    if (last?.exerciseId === id) last.sets.push(set);
    else exercises.push({ exerciseId: id, restS: defaultRestS, sets: [set] });
  }
  return { exercises, unnamed };
}
