/**
 * Reading a Strong export: the CSV in its known layouts, matching Strong's exercise names to the library,
 * and turning rows into workouts. Pure, so the preview in the browser and the import on the server agree.
 */
import { EXERCISES } from "./exercises";
import type { Library } from "./library";
import { fromUnit, type WeightUnit } from "./math";
import type { Equipment, Exercise, LoggedSet, Muscle, Pattern, SetKind, Tracking, WorkoutExercise } from "./types";

export interface StrongSet {
  kind: SetKind;
  /** as written in the file; see StrongFile.unit */
  weight: number;
  weightUnit: WeightUnit | null;
  reps: number;
  distance: number;
  distanceUnit: "m" | "km" | "mi" | null;
  seconds: number;
  rpe: number | null;
}

export interface StrongExercise {
  name: string;
  sets: StrongSet[];
  restS: number | null;
  notes: string | null;
}

export interface StrongWorkout {
  /** start time and name: the same workout has the same key in every export */
  key: string;
  /** local start time, YYYY-MM-DDTHH:mm:ss */
  start: string;
  name: string;
  durationS: number | null;
  notes: string | null;
  exercises: StrongExercise[];
}

export interface StrongFile {
  /** null when the file doesn't say (older exports): ask */
  unit: WeightUnit | null;
  workouts: StrongWorkout[];
  /** rows that couldn't be read */
  skippedRows: number;
}

/** Rows of a CSV with quoted fields, whichever delimiter it uses. */
function readCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((v) => v.trim()));
}

/** "1.234,5", "1,234.5", "62,5" and "62.5" → number; empty or unreadable → 0. */
function parseNumber(v: string | undefined): number {
  let s = (v ?? "").replace(/[\s\u00a0]/g, "");
  if (!s) return 0;
  const dot = s.lastIndexOf(".");
  const comma = s.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (comma >= 0) s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** "1h 5m", "42m", "49s" or plain seconds. */
export function parseDuration(v: string | undefined): number | null {
  const s = (v ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/^\d+([.,]\d+)?$/.test(s)) return Math.round(parseNumber(s)) || null;
  let total = 0;
  for (const m of s.matchAll(/(\d+)\s*(h|m|s)/g)) total += Number(m[1]) * (m[2] === "h" ? 3600 : m[2] === "m" ? 60 : 1);
  return total || null;
}

const unitOf = (v: string): WeightUnit | null => (/\b(lbs?|pounds?)\b/i.test(v) ? "lb" : /\b(kgs?|kilos?)\b/i.test(v) ? "kg" : null);
const distanceUnitOf = (v: string): StrongSet["distanceUnit"] => (/\b(mi|miles?)\b/i.test(v) ? "mi" : /\b(km|kilomet)/i.test(v) ? "km" : /\b(m|met(er|re)s?)\b/i.test(v) ? "m" : null);

export function parseStrong(text: string): StrongFile {
  const clean = text.replace(/^\uFEFF/, "");
  const head = clean.slice(0, clean.search(/[\r\n]|$/));
  const delimiter = [";", "\t", ","].map((d) => ({ d, n: head.split(d).length })).sort((a, b) => b.n - a.n)[0].d;
  const [header = [], ...rows] = readCsv(clean, delimiter);
  const names = header.map((h) => h.trim().toLowerCase());
  const col = (test: RegExp) => names.findIndex((n) => test.test(n));
  const c = {
    date: col(/^date$/),
    name: col(/^workout name$/),
    duration: col(/^(workout )?duration/),
    exercise: col(/^exercise name$/),
    order: col(/^set order$/),
    weight: col(/^weight(?! unit)/),
    weightUnit: col(/^weight unit$/),
    reps: col(/^reps$/),
    rpe: col(/^rpe$/),
    distance: col(/^distance(?! unit)/),
    distanceUnit: col(/^distance unit$/),
    seconds: col(/^seconds/),
    notes: col(/^notes$/),
    workoutNotes: col(/^workout notes$/),
  };
  if (c.date < 0 || c.exercise < 0 || c.order < 0 || c.reps < 0) throw new Error("This doesn't look like an export from Strong. Set Strong to English and export again.");
  const headUnit = c.weight >= 0 ? unitOf(names[c.weight]) : null;
  const headDistance = c.distance >= 0 ? distanceUnitOf(names[c.distance].replace(/^distance/, "")) : null;

  const workouts = new Map<string, StrongWorkout>();
  let skippedRows = 0;
  let rowUnits = 0;
  let weighted = 0;
  for (const r of rows) {
    const at = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const when = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/.exec(at(c.date));
    const exName = at(c.exercise);
    if (!when || !exName) {
      skippedRows++;
      continue;
    }
    const start = `${when[1]}T${when[2]}:${when[3] ?? "00"}`;
    const name = at(c.name) || "Workout";
    const key = `${start}|${name}`;
    let w = workouts.get(key);
    if (!w) workouts.set(key, (w = { key, start, name, durationS: parseDuration(at(c.duration)), notes: at(c.workoutNotes) || null, exercises: [] }));
    w.notes ??= at(c.workoutNotes) || null;
    let ex = w.exercises.find((e) => e.name === exName);
    if (!ex) w.exercises.push((ex = { name: exName, sets: [], restS: null, notes: null }));
    const note = at(c.notes);
    if (note && !ex.notes?.split("\n").includes(note)) ex.notes = ex.notes ? `${ex.notes}\n${note}` : note;

    const order = at(c.order).toLowerCase();
    const seconds = Math.max(0, Math.round(parseNumber(at(c.seconds))));
    if (/^rest/.test(order)) {
      ex.restS ??= seconds || null;
      continue;
    }
    if (/^note/.test(order)) continue;
    const kind: SetKind | null = /^\d+$/.test(order) ? "working" : order === "w" ? "warmup" : order === "d" ? "drop" : order === "f" ? "failure" : null;
    const reps = Math.max(0, Math.round(parseNumber(at(c.reps))));
    const distance = Math.max(0, parseNumber(at(c.distance)));
    if (!kind) {
      skippedRows++;
      continue;
    }
    // an empty set: added in Strong but never filled in
    if (!reps && !distance && !seconds) continue;
    const weight = parseNumber(at(c.weight));
    const weightUnit = unitOf(at(c.weightUnit));
    if (weight) weighted++;
    if (weight && weightUnit) rowUnits++;
    const rpe = parseNumber(at(c.rpe));
    ex.sets.push({ kind, weight, weightUnit, reps, distance, distanceUnit: distanceUnitOf(at(c.distanceUnit)) ?? headDistance, seconds, rpe: rpe >= 1 && rpe <= 10 ? rpe : null });
  }
  const list = [...workouts.values()].map((w) => ({ ...w, exercises: w.exercises.filter((e) => e.sets.length) })).filter((w) => w.exercises.length);
  list.sort((a, b) => a.start.localeCompare(b.start));
  // units on every weighted row are as good as units in the header
  const unit = headUnit ?? (weighted && rowUnits === weighted ? (list.flatMap((w) => w.exercises.flatMap((e) => e.sets)).find((s) => s.weight && s.weightUnit)?.weightUnit ?? null) : null);
  return { unit, workouts: list, skippedRows };
}

// ── Matching exercises ───────────────────────────────────

/** What an exercise's sets contain across the file. */
export interface StrongStats {
  name: string;
  sets: number;
  workouts: number;
  weighted: boolean;
  reps: boolean;
  timed: boolean;
  distance: boolean;
}

export function strongExercises(f: StrongFile): StrongStats[] {
  const out = new Map<string, StrongStats>();
  for (const w of f.workouts)
    for (const e of w.exercises) {
      const s = out.get(e.name) ?? { name: e.name, sets: 0, workouts: 0, weighted: false, reps: false, timed: false, distance: false };
      s.workouts++;
      s.sets += e.sets.length;
      for (const x of e.sets) {
        s.weighted ||= x.weight !== 0;
        s.reps ||= x.reps > 0;
        s.timed ||= x.seconds > 0;
        s.distance ||= x.distance > 0;
      }
      out.set(e.name, s);
    }
  return [...out.values()].sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name));
}

const HAS_WEIGHT: Tracking[] = ["weight_reps", "bodyweight", "assisted", "weight_duration", "weight_distance"];
const HAS_REPS: Tracking[] = ["weight_reps", "bodyweight", "assisted", "reps"];

/** Whether an exercise can hold everything these sets recorded: a match must never drop weights or reps. */
export function canHold(tracking: Tracking, s: Pick<StrongStats, "weighted" | "reps" | "timed" | "distance">): boolean {
  if (s.weighted && !HAS_WEIGHT.includes(tracking)) return false;
  if (s.reps) return HAS_REPS.includes(tracking);
  if (s.distance) return tracking === "distance_duration" || tracking === "weight_distance";
  return !HAS_REPS.includes(tracking);
}

/** Strong's name for an exercise → ours, where the words alone don't say it. Lower case. */
const KNOWN: Record<string, string> = {
  "squat (barbell)": "barbell-back-squat",
  "pause squat": "barbell-pause-squat",
  "pause squat (barbell)": "barbell-pause-squat",
  "box squat (barbell)": "barbell-box-squat",
  "hack squat": "hack-squat",
  "hack squat (machine)": "hack-squat",
  "pendelum squat": "pendulum-squat",
  "pistol squat": "pistol-squat",
  "leg press": "leg-press",
  "seated leg press (machine)": "seated-leg-press",
  "calf press on leg press": "leg-press-calf-raise",
  "calf press on seated leg press": "seated-leg-press-calf-raise",
  "standing calf raise (dumbbell)": "dumbbell-calf-raise",
  "standing calf raise (barbell)": "barbell-calf-raise",
  "standing calf raise (bodyweight)": "bodyweight-calf-raise",
  "standing calf raise (smith machine)": "smith-calf-raise",
  "seated calf raise (plate loaded)": "seated-calf-raise",
  "deadlift (trap bar)": "trap-bar-deadlift",
  "bulgarian split squat": "bulgarian-split-squat",
  "lunge (bodyweight)": "bodyweight-lunge",
  "walking lunge": "walking-lunge",
  "weighted step up": "step-up",
  "step up": "bodyweight-step-up",
  "nordic curl": "nordic-curl",
  "hip abductor (machine)": "hip-abduction",
  "hip adductor (machine)": "hip-adduction",
  "back extension": "back-extension",
  "incline bench press (dumbbell)": "incline-dumbbell-press",
  "decline bench press (dumbbell)": "decline-dumbbell-press",
  "incline bench press (smith machine)": "smith-incline-press",
  "bench press - close grip (barbell)": "close-grip-bench-press",
  "bench press - wide grip (barbell)": "barbell-bench-press",
  "chest press (machine)": "machine-chest-press",
  "chest dip": "chest-dip",
  "chest dip (assisted)": "",
  "triceps dip": "triceps-dip",
  "incline chest fly (dumbbell)": "incline-dumbbell-fly",
  "cable crossover": "cable-fly",
  "pec deck (machine)": "pec-deck",
  "overhead press (barbell)": "overhead-press",
  "strict military press (barbell)": "overhead-press",
  "seated overhead press (barbell)": "seated-barbell-press",
  "seated overhead press (dumbbell)": "seated-dumbbell-press",
  "seated overhead press (smith machine)": "smith-shoulder-press",
  "overhead press (smith machine)": "smith-shoulder-press",
  "overhead press (dumbbell)": "dumbbell-shoulder-press",
  "overhead press (cable)": "",
  "shoulder press (machine)": "machine-shoulder-press",
  "reverse fly (machine)": "reverse-pec-deck",
  "reverse fly (cable)": "cable-rear-delt-fly",
  "reverse fly (dumbbell)": "rear-delt-fly",
  "bent over row (barbell)": "barbell-row",
  "bent over row (dumbbell)": "dumbbell-bent-over-row",
  "bent over one arm row (dumbbell)": "dumbbell-row",
  "incline row (dumbbell)": "chest-supported-row",
  "seated row (cable)": "seated-cable-row",
  "seated row (machine)": "machine-row",
  "t bar row": "t-bar-row",
  "lat pulldown (single arm)": "single-arm-lat-pulldown",
  "lat pulldown - wide grip (cable)": "lat-pulldown",
  "lat pulldown (machine)": "machine-pulldown",
  "pulldown close grip": "close-grip-lat-pulldown",
  "pull up": "pull-up",
  "pull up (assisted)": "assisted-pull-up",
  "pull up (band)": "band-assisted-pull-up",
  "chin up": "chin-up",
  "chin up (assisted)": "",
  "straight bar lat prayer": "straight-arm-pulldown",
  "straight arm pulldown (cable)": "straight-arm-pulldown",
  "cross body lat pull-around": "cross-body-pull-around",
  "press-around": "cable-press-around",
  "cross-body cable y-raise": "cable-y-raise",
  "behind the back lateral raise": "behind-back-cable-lateral-raise",
  "bicep curl (barbell)": "barbell-curl",
  "bicep curl (dumbbell)": "dumbbell-curl",
  "bicep curl (cable)": "cable-curl",
  "bicep curl (machine)": "machine-curl",
  "ez-bar curl": "ez-bar-curl",
  "preacher curl (barbell)": "preacher-curl",
  "reverse curl (barbell)": "reverse-curl",
  "triceps pushdown (cable - straight bar)": "triceps-pushdown",
  "triceps pushdown (single arm)": "single-arm-pushdown",
  "triceps extension (cable)": "overhead-cable-extension",
  "triceps extension (dumbbell)": "overhead-dumbbell-extension",
  "seated db frech press": "overhead-dumbbell-extension",
  "cross body triceps extension": "cross-body-triceps-extension",
  "skullcrusher (barbell)": "skull-crusher",
  "skullcrusher (dumbbell)": "dumbbell-skull-crusher",
  "crunch (machine)": "machine-crunch",
  "flat leg raise": "lying-leg-raise",
  "ab wheel": "ab-wheel-rollout",
  "laying sideways legg raises": "side-lying-hip-abduction",
  hillclimber: "mountain-climber",
  "diamond pushup": "diamond-push-up",
  "decline push up": "decline-push-up",
  cycling: "stationary-bike",
  "cycling (indoor)": "stationary-bike",
  "rowing (machine)": "rowing-machine",
  "elliptical machine": "elliptical",
  "jump rope": "jump-rope",
  "farmers walk": "farmers-carry",
};

/** Names that could mean more than one thing: matched, but shown first so you can check them. */
const LIKELY: Record<string, string> = {
  "chest fly": "pec-deck",
  "chest fly upwards": "low-to-high-cable-fly",
  "chest fly downwards": "high-to-low-cable-fly",
  "cable kickback": "cable-triceps-kickback",
  "overhead triceps extention": "overhead-cable-extension",
  "overhead triceps extension": "overhead-cable-extension",
  "triceps overhead extention (straigth bar)": "overhead-cable-extension",
  "strict seated lateral raises": "seated-lateral-raise",
  "two armed cable curl": "cable-curl",
  "shoulder press (plate loaded)": "machine-shoulder-press",
};

const EQUIPMENT_WORDS: [RegExp, Equipment][] = [
  [/smith/, "smith"],
  [/\bez[- ]?bar\b/, "ez_bar"],
  [/\b(trap|hex) bar\b/, "trap_bar"],
  [/\bkettle ?bells?\b/, "kettlebell"],
  [/\b(dumb+ell?s?|db)\b/, "dumbbell"],
  [/\bbarbell\b/, "barbell"],
  [/\bplate[- ]loaded\b|\bmachine\b|\biso-lateral\b|\bpec deck\b|\bleg press\b/, "machine"],
  [/\barnold\b/, "dumbbell"],
  [/\bseated row\b|\bcables?\b|\bpushdown\b|\bpressdown\b|\bpull ?down\b|\bface pull\b/, "cable"],
  [/\bbands?\b/, "band"],
  [/\bplate\b/, "plate"],
  [/\bmedicine ball\b/, "medicine_ball"],
  [/\blandmine\b/, "landmine"],
  [/\b(trx|suspension|rings?)\b/, "suspension"],
  [/\bkeg\b/, "keg"],
  [/\bsandbag\b/, "sandbag"],
  [/\bsled\b/, "sled"],
  [/\bbodyweight\b/, "bodyweight"],
];

const equipmentIn = (name: string) => EQUIPMENT_WORDS.find(([re]) => re.test(name.toLowerCase()))?.[1] ?? null;

const EQUIPMENT_TOKENS = new Set("smith machine ez bar trap hex kettlebell dumbbell barbell cable band plate loaded bodyweight".split(" "));

/** The movement words of a name, without equipment, order or spelling variants. */
function movement(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(dumb+ell?s?|db)\b/g, "dumbbell")
    .replace(/\bpush[- ]?ups?\b/g, "pushup")
    .replace(/\bpull[- ]?ups?\b/g, "pullup")
    .replace(/\bchin[- ]?ups?\b/g, "chinup")
    .replace(/\bstep[- ]?ups?\b/g, "stepup")
    .replace(/\bsit[- ]?ups?\b/g, "situp")
    .replace(/\bone[- ]arm(ed)?\b/g, "single arm")
    .replace(/\btriceps?\b/g, "triceps")
    .replace(/\bbiceps? curl/g, "curl")
    .replace(/\bfly(e|es|s)\b/g, "fly")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .map((w) => (w.length > 3 && /[^s]s$/.test(w) && w !== "triceps" ? w.slice(0, -1) : w))
    .filter((w) => w && !EQUIPMENT_TOKENS.has(w))
    .sort()
    .join(" ");
}

const BY_MOVEMENT: Map<string, Exercise[]> = (() => {
  const m = new Map<string, Exercise[]>();
  for (const x of EXERCISES)
    for (const k of new Set([x.name, ...(x.aliases ?? [])].map(movement))) if (k) m.set(k, [...(m.get(k) ?? []), x]);
  return m;
})();

export interface StrongMatch extends StrongStats {
  /** an exercise in the library, or null: becomes your own exercise */
  id: string | null;
  /** false when it's a best guess worth a look */
  sure: boolean;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Finds the library exercise for each name in the file. Only the same movement with the same equipment
 * counts: a barbell and a Smith machine bench press must not share a history. What isn't in the library
 * is kept as your own exercise. `learned` holds the matches used in an earlier import.
 */
export function matchExercises(lib: Library, stats: StrongStats[], learned: Record<string, string> = {}): StrongMatch[] {
  return stats.map((s) => {
    const ok = (id: string | undefined): id is string => {
      const x = id ? lib.get(id) : undefined;
      return !!x && !x.archived && canHold(x.tracking, s);
    };
    const name = s.name.trim().toLowerCase();
    if (ok(learned[s.name])) return { ...s, id: learned[s.name], sure: true };
    const own = lib.all.find((x) => x.custom && same(x.name, s.name));
    if (own && ok(own.id)) return { ...s, id: own.id, sure: true };
    if (name in KNOWN) return { ...s, id: ok(KNOWN[name]) ? KNOWN[name] : null, sure: true };
    if (ok(LIKELY[name])) return { ...s, id: LIKELY[name], sure: false };
    const equipment = equipmentIn(name);
    const hits = (BY_MOVEMENT.get(movement(s.name)) ?? []).filter((x) => ok(x.id) && (equipment ? x.equipment === equipment : true));
    // no equipment in the name: only when there's one candidate, or a bodyweight one for sets without weight
    const hit = hits.length === 1 ? hits[0] : equipment ? undefined : s.weighted ? undefined : hits.find((x) => x.equipment === "bodyweight");
    return { ...s, id: hit?.id ?? null, sure: true };
  });
}

// ── Your own exercises, for what the library doesn't have ─

export interface NewExercise {
  name: string;
  equipment: Equipment;
  tracking: Tracking;
  pattern: Pattern;
  primary: Muscle[];
  secondary: Muscle[];
}

/** First rule that fits the name decides the movement and muscles. Specific ones come first. */
const GUESS: [RegExp, Pattern, Muscle[], Muscle[]][] = [
  [/stretch(ing)?$|yoga|mobility/, "mobility", ["full_body"], []],
  [/calf|calves/, "calf", ["calves"], []],
  [/leg curl|hamstring/, "leg_iso", ["hamstrings"], []],
  [/leg extension/, "leg_iso", ["quads"], []],
  [/adduct/, "leg_iso", ["adductors"], []],
  [/abduct/, "glute_iso", ["abductors"], ["glutes"]],
  [/rear kick|glute|hip thrust/, "glute_iso", ["glutes"], ["hamstrings"]],
  [/leg raise|knee raise/, "core", ["abs"], ["hip_flexors"]],
  [/twist|oblique|woodchop|side bend/, "core", ["obliques"], ["abs"]],
  [/crunch|sit ?up|plank|\babs?\b/, "core", ["abs"], []],
  [/split squat|bulgarian|lunge|step ?up/, "lunge", ["quads", "glutes"], ["hamstrings"]],
  [/squat|leg press/, "squat", ["quads", "glutes"], ["hamstrings"]],
  [/deadlift|\brdl\b|good morning|back extension/, "hinge", ["hamstrings", "glutes"], ["lower_back"]],
  [/wrist|gripper/, "forearm", ["forearms"], []],
  [/hammer curl/, "biceps", ["biceps", "forearms"], []],
  [/curl/, "biceps", ["biceps"], ["forearms"]],
  [/triceps?|push ?down|press ?down|skull|kickback|jm press|french press/, "triceps", ["triceps"], []],
  [/face pull|reverse fly|rear delt/, "shoulder_iso", ["rear_delts"], ["upper_back"]],
  [/lateral raise|side raise|lean in/, "shoulder_iso", ["side_delts"], []],
  [/front raise/, "shoulder_iso", ["front_delts"], []],
  [/shrug/, "shoulder_iso", ["traps"], []],
  [/pec deck|\bfly/, "chest_iso", ["chest"], ["front_delts"]],
  [/chin ?up|pull ?up/, "pull_v", ["lats"], ["biceps", "upper_back"]],
  [/pull ?over|pull ?down|\blats?\b/, "pull_v", ["lats"], ["biceps"]],
  [/\brows?\b|archer pull/, "pull_h", ["upper_back", "lats"], ["biceps", "rear_delts"]],
  [/overhead press|shoulder press|military|arnold/, "push_v", ["front_delts"], ["triceps", "side_delts"]],
  [/bench|chest|press|push ?up|\bdips?\b/, "push_h", ["chest"], ["triceps", "front_delts"]],
  [/run|cycl|bike|row(er|ing)|walk|swim|cardio|elliptical/, "cardio", ["cardio"], []],
  [/raise/, "shoulder_iso", ["side_delts"], []],
];

/** A custom exercise that can hold the file's sets, with its muscles read from the name. */
export function draftExercise(s: StrongStats): NewExercise {
  const name = s.name.toLowerCase().replace(/-/g, " ");
  const rule = GUESS.find(([re]) => re.test(name));
  const pattern = rule?.[1] ?? "core";
  const assisted = /assisted/.test(name);
  const said = equipmentIn(s.name);
  const curlish = pattern === "biceps" || pattern === "triceps" || pattern === "shoulder_iso";
  const equipment: Equipment = said ?? (!s.weighted ? "bodyweight" : curlish && /strict|slow|\bdb\b|seated|hammer/.test(name) ? "dumbbell" : "other");
  const tracking: Tracking = s.reps
    ? assisted
      ? "assisted"
      : equipment === "bodyweight"
        ? "bodyweight"
        : s.weighted
          ? "weight_reps"
          : "reps"
    : s.distance
      ? s.weighted
        ? "weight_distance"
        : "distance_duration"
      : s.weighted
        ? "weight_duration"
        : "duration";
  return { name: s.name.trim().slice(0, 80), equipment, tracking, pattern, primary: rule?.[2] ?? [], secondary: rule?.[3] ?? [] };
}

// ── Building workouts ────────────────────────────────────

/** Longer than this and the timer was left running: the length isn't used. */
const MAX_WORKOUT_S = 6 * 3600;

/** A local time in a time zone as an instant. */
export function zonedToUtc(local: string, tz: string): Date {
  const guess = Date.parse(`${local}Z`);
  const shown = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value]),
    );
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
  };
  const first = guess - (shown(guess) - guess);
  // once more: the offset can differ on the other side of a clock change
  return new Date(guess - (shown(first) - first));
}

export interface ImportWorkout {
  key: string;
  date: string;
  title: string;
  startedAt: string;
  finishedAt: string;
  durationS: number | null;
  notes: string | null;
  exercises: WorkoutExercise[];
}

const MILE_M = 1609.344;

export function toWorkout(lib: Library, w: StrongWorkout, ids: Record<string, string>, opts: { unit: WeightUnit; tz: string }): ImportWorkout {
  const exercises: WorkoutExercise[] = [];
  for (const e of w.exercises) {
    const id = ids[e.name];
    const x = id ? lib.get(id) : undefined;
    if (!x) throw new Error(`No exercise chosen for ${e.name}`);
    const byReps = HAS_REPS.includes(x.tracking);
    const sets: LoggedSet[] = e.sets.map((s) => {
      const unit = s.weightUnit ?? opts.unit;
      const metres = s.distance * (s.distanceUnit === "m" ? 1 : s.distanceUnit === "mi" || (s.distanceUnit == null && opts.unit === "lb") ? MILE_M : 1000);
      return {
        kind: s.kind,
        weightKg: s.weight ? Math.round(fromUnit(Math.abs(s.weight), unit) * 1000) / 1000 : null,
        reps: byReps && s.reps ? s.reps : null,
        durationS: s.seconds || null,
        distanceM: s.distance ? Math.round(metres * 10) / 10 : null,
        rpe: s.rpe,
        done: true,
      };
    });
    const prev = exercises.find((o) => o.exerciseId === id);
    // two names matched to one exercise in the same workout: one entry, or records would count twice
    if (prev) {
      prev.sets.push(...sets);
      prev.notes = [prev.notes, e.notes].filter(Boolean).join("\n").slice(0, 500) || null;
    } else exercises.push({ exerciseId: id, restS: Math.min(900, e.restS ?? 120), notes: e.notes?.slice(0, 500) ?? null, importedAs: e.name, sets });
  }
  const start = zonedToUtc(w.start, opts.tz);
  const durationS = w.durationS != null && w.durationS <= MAX_WORKOUT_S ? w.durationS : null;
  // without a usable length, about three minutes a set gives it a place in the day
  const lengthS = durationS ?? Math.min(2 * 3600, 180 * exercises.reduce((n, e) => n + e.sets.length, 0));
  return {
    key: w.key,
    date: w.start.slice(0, 10),
    title: w.name.trim().slice(0, 80) || "Workout",
    startedAt: start.toISOString(),
    finishedAt: new Date(start.getTime() + lengthS * 1000).toISOString(),
    durationS,
    notes: w.notes?.slice(0, 2000) ?? null,
    exercises,
  };
}
