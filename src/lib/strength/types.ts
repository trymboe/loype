/** Strength training types. Weights are stored in kilograms, durations in seconds, distances in metres. */

export const MUSCLES = [
  "chest",
  "upper_back",
  "lats",
  "traps",
  "lower_back",
  "front_delts",
  "side_delts",
  "rear_delts",
  "biceps",
  "triceps",
  "forearms",
  "abs",
  "obliques",
  "quads",
  "hamstrings",
  "glutes",
  "adductors",
  "abductors",
  "calves",
  "hip_flexors",
  "neck",
  "full_body",
  "cardio",
] as const;
export type Muscle = (typeof MUSCLES)[number];

export const MUSCLE_LABEL: Record<Muscle, string> = {
  chest: "Chest",
  upper_back: "Upper back",
  lats: "Lats",
  traps: "Traps",
  lower_back: "Lower back",
  front_delts: "Front delts",
  side_delts: "Side delts",
  rear_delts: "Rear delts",
  biceps: "Biceps",
  triceps: "Triceps",
  forearms: "Forearms",
  abs: "Abs",
  obliques: "Obliques",
  quads: "Quads",
  hamstrings: "Hamstrings",
  glutes: "Glutes",
  adductors: "Adductors",
  abductors: "Abductors",
  calves: "Calves",
  hip_flexors: "Hip flexors",
  neck: "Neck",
  full_body: "Full body",
  cardio: "Cardio",
};

/** The coarse body parts used for filtering (how Hevy and Strong group their library). */
export const BODY_PARTS = ["chest", "back", "shoulders", "arms", "core", "legs", "glutes", "full_body", "cardio"] as const;
export type BodyPart = (typeof BODY_PARTS)[number];

export const BODY_PART_LABEL: Record<BodyPart, string> = {
  chest: "Chest",
  back: "Back",
  shoulders: "Shoulders",
  arms: "Arms",
  core: "Core",
  legs: "Legs",
  glutes: "Glutes",
  full_body: "Full body",
  cardio: "Cardio",
};

export const MUSCLE_BODY_PART: Record<Muscle, BodyPart> = {
  chest: "chest",
  upper_back: "back",
  lats: "back",
  traps: "back",
  lower_back: "back",
  front_delts: "shoulders",
  side_delts: "shoulders",
  rear_delts: "shoulders",
  biceps: "arms",
  triceps: "arms",
  forearms: "arms",
  abs: "core",
  obliques: "core",
  quads: "legs",
  hamstrings: "legs",
  glutes: "glutes",
  adductors: "legs",
  abductors: "glutes",
  calves: "legs",
  hip_flexors: "core",
  neck: "shoulders",
  full_body: "full_body",
  cardio: "cardio",
};

export const EQUIPMENT = [
  "barbell",
  "dumbbell",
  "kettlebell",
  "machine",
  "cable",
  "bodyweight",
  "band",
  "smith",
  "ez_bar",
  "trap_bar",
  "plate",
  "medicine_ball",
  "keg",
  "sandbag",
  "sled",
  "suspension",
  "landmine",
  "other",
] as const;
export type Equipment = (typeof EQUIPMENT)[number];

export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  barbell: "Barbell",
  dumbbell: "Dumbbell",
  kettlebell: "Kettlebell",
  machine: "Machine",
  cable: "Cable",
  bodyweight: "Bodyweight",
  band: "Band",
  smith: "Smith machine",
  ez_bar: "EZ bar",
  trap_bar: "Trap bar",
  plate: "Plate",
  medicine_ball: "Medicine ball",
  keg: "Keg",
  sandbag: "Sandbag",
  sled: "Sled",
  suspension: "Suspension (TRX)",
  landmine: "Landmine",
  other: "Other",
};

/**
 * What a set records.
 * - weight_reps: load × reps (most lifts)
 * - bodyweight: reps, optional added load (pull-ups, dips, push-ups)
 * - assisted: reps with assistance subtracted from bodyweight (assisted pull-up machine)
 * - reps: reps only (jumps, band work)
 * - duration: time only (plank, dead hang)
 * - weight_duration: load held for time (weighted plank, static holds)
 * - weight_distance: load moved a distance (farmer carry, sled push, keg carry)
 * - distance_duration: distance and time (rowing, ski erg, sled sprints without load)
 */
export const TRACKING = ["weight_reps", "bodyweight", "assisted", "reps", "duration", "weight_duration", "weight_distance", "distance_duration"] as const;
export type Tracking = (typeof TRACKING)[number];

export const TRACKING_LABEL: Record<Tracking, string> = {
  weight_reps: "Weight and reps",
  bodyweight: "Bodyweight reps (+ optional weight)",
  assisted: "Assisted reps",
  reps: "Reps only",
  duration: "Time",
  weight_duration: "Weight and time",
  weight_distance: "Weight and distance",
  distance_duration: "Distance and time",
};

/** Movement pattern: used to build balanced programs and pick substitutes. */
export const PATTERNS = [
  "squat",
  "hinge",
  "lunge",
  "push_h",
  "push_v",
  "pull_h",
  "pull_v",
  "core",
  "carry",
  "calf",
  "biceps",
  "triceps",
  "shoulder_iso",
  "chest_iso",
  "leg_iso",
  "glute_iso",
  "plyo",
  "olympic",
  "strongman",
  "forearm",
  "neck",
  "mobility",
  "cardio",
] as const;
export type Pattern = (typeof PATTERNS)[number];

export const PATTERN_LABEL: Record<Pattern, string> = {
  squat: "Squat",
  hinge: "Hinge",
  lunge: "Single leg",
  push_h: "Horizontal push",
  push_v: "Vertical push",
  pull_h: "Horizontal pull",
  pull_v: "Vertical pull",
  core: "Core",
  carry: "Carry",
  calf: "Calves",
  biceps: "Biceps",
  triceps: "Triceps",
  shoulder_iso: "Shoulder isolation",
  chest_iso: "Chest isolation",
  leg_iso: "Leg isolation",
  glute_iso: "Glute isolation",
  plyo: "Plyometric",
  olympic: "Olympic lift",
  strongman: "Strongman",
  forearm: "Grip and forearms",
  neck: "Neck",
  mobility: "Mobility",
  cardio: "Conditioning",
};

export interface Exercise {
  /** stable id: a slug for built-in exercises, a uuid for your own */
  id: string;
  name: string;
  primary: Muscle[];
  secondary: Muscle[];
  equipment: Equipment;
  tracking: Tracking;
  pattern: Pattern;
  mechanic: "compound" | "isolation";
  /** one-sided: logged per side */
  unilateral?: boolean;
  /** short coaching cue */
  cue?: string;
  /** other names people search for */
  aliases?: string[];
  /** your own exercise */
  custom?: boolean;
  /** removed from the library; still named in workouts logged with it */
  archived?: boolean;
}

export const SET_KINDS = ["warmup", "working", "drop", "failure"] as const;
export type SetKind = (typeof SET_KINDS)[number];

export const SET_KIND_SHORT: Record<SetKind, string> = { warmup: "W", working: "", drop: "D", failure: "F" };
export const SET_KIND_LABEL: Record<SetKind, string> = { warmup: "Warm-up", working: "Working set", drop: "Drop set", failure: "To failure" };

/** One logged (or planned) set. */
export interface LoggedSet {
  kind: SetKind;
  weightKg: number | null;
  reps: number | null;
  durationS: number | null;
  distanceM: number | null;
  rpe: number | null;
  done: boolean;
}

/** An exercise as it appears in a routine or a planned session. */
export interface RoutineExercise {
  exerciseId: string;
  sets: number;
  repMin: number;
  repMax: number;
  /** for timed exercises */
  durationS?: number | null;
  restS: number;
  /** a planned load, when the plan has one (otherwise it comes from your history) */
  weightKg?: number | null;
  /** weightKg was chosen for this session: use it instead of the one from your history */
  pinWeight?: boolean;
  /** exercises sharing a group number are done back to back */
  superset?: number | null;
  notes?: string | null;
}

/** An exercise in a workout being logged or already logged. */
export interface WorkoutExercise {
  exerciseId: string;
  restS: number;
  superset?: number | null;
  notes?: string | null;
  /** the targets from the plan or routine, shown as hints */
  target?: { repMin: number; repMax: number; weightKg: number | null; durationS?: number | null; reason?: string | null } | null;
  /** its name in the app it was imported from, so a later import uses the same match */
  importedAs?: string;
  sets: LoggedSet[];
}

export type StrengthGoal = "strength" | "hypertrophy" | "general" | "running";

export const STRENGTH_GOAL_LABEL: Record<StrengthGoal, { label: string; hint: string }> = {
  running: { label: "Support my running", hint: "Heavy, low-volume lifting and single-leg work for running economy and fewer injuries" },
  general: { label: "General strength and health", hint: "Full-body training, moderate reps, all major movement patterns" },
  strength: { label: "Get stronger", hint: "Heavier loads, lower reps, focus on the main lifts" },
  hypertrophy: { label: "Build muscle", hint: "More sets per muscle, moderate reps close to failure" },
};

export type EquipmentAccess = "full_gym" | "home_gym" | "dumbbells" | "kettlebells" | "bodyweight";

export const ACCESS_LABEL: Record<EquipmentAccess, { label: string; hint: string }> = {
  full_gym: { label: "Full gym", hint: "Barbells, racks, machines, cables" },
  home_gym: { label: "Home gym", hint: "Barbell, rack, bench, dumbbells" },
  dumbbells: { label: "Dumbbells", hint: "A pair of dumbbells and a bench" },
  kettlebells: { label: "Kettlebells", hint: "One or two kettlebells" },
  bodyweight: { label: "Bodyweight", hint: "No equipment, maybe a pull-up bar and bands" },
};

export const ACCESS_EQUIPMENT: Record<EquipmentAccess, Equipment[]> = {
  full_gym: ["barbell", "dumbbell", "kettlebell", "machine", "cable", "bodyweight", "band", "smith", "ez_bar", "trap_bar", "plate", "medicine_ball", "landmine", "sled", "suspension"],
  home_gym: ["barbell", "dumbbell", "bodyweight", "band", "plate", "ez_bar", "kettlebell"],
  dumbbells: ["dumbbell", "bodyweight", "band"],
  kettlebells: ["kettlebell", "bodyweight", "band"],
  bodyweight: ["bodyweight", "band", "suspension"],
};

export type StrengthLevel = "beginner" | "intermediate" | "advanced";

export const LEVEL_LABEL: Record<StrengthLevel, { label: string; hint: string }> = {
  beginner: { label: "New to lifting", hint: "Less than 6 months of regular training" },
  intermediate: { label: "Some experience", hint: "Lifted regularly for 6 months to a few years" },
  advanced: { label: "Experienced", hint: "Years of structured training" },
};

/** strength_programs.config */
export interface ProgramConfig {
  goal: StrengthGoal;
  daysPerWeek: number;
  /** days you could lift, 0 = Monday … 6 = Sunday */
  days: number[];
  access: EquipmentAccess;
  level: StrengthLevel;
  /** minutes per session */
  sessionMinutes: number;
  /** weeks to schedule; null keeps going, planned 12 weeks ahead */
  weeks: number | null;
  startDate: string;
  /** fit around the running plan: keep heavy legs away from key runs and lighten up in taper */
  aroundRunning: boolean;
}

export type SessionStatus = "planned" | "completed" | "skipped";
