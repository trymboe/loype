/** Exercise lookup, search and filtering over the built-in library plus your own exercises. Pure. */
import { EXERCISES, builtInExercise } from "./exercises";
import { MUSCLE_BODY_PART, type BodyPart, type Equipment, type Exercise, type Muscle, type Pattern, type Tracking } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A custom_exercises row as an Exercise. */
export function customFromRow(r: any): Exercise {
  return {
    id: r.id,
    name: r.name,
    equipment: r.equipment as Equipment,
    tracking: r.tracking as Tracking,
    pattern: r.pattern as Pattern,
    primary: (r.primary_muscles ?? []) as Muscle[],
    secondary: (r.secondary_muscles ?? []) as Muscle[],
    mechanic: ["squat", "hinge", "lunge", "push_h", "push_v", "pull_h", "pull_v", "carry", "olympic", "strongman", "plyo"].includes(r.pattern) ? "compound" : "isolation",
    unilateral: !!r.unilateral,
    cue: r.cue ?? undefined,
    custom: true,
    ...(r.archived_at ? { archived: true } : {}),
  };
}

export interface Library {
  all: Exercise[];
  get: (id: string) => Exercise | undefined;
}

export function makeLibrary(custom: Exercise[] = []): Library {
  const byId = new Map(custom.map((x) => [x.id, x]));
  return {
    // removed exercises keep their name in old workouts but leave the lists
    all: [...custom.filter((x) => !x.archived), ...EXERCISES],
    get: (id) => byId.get(id) ?? builtInExercise(id),
  };
}

/** A name for an exercise id even when it is gone (a deleted custom exercise). */
export function exerciseName(lib: Library, id: string): string {
  return lib.get(id)?.name ?? "Deleted exercise";
}

export function bodyParts(x: Exercise): BodyPart[] {
  return [...new Set(x.primary.map((m) => MUSCLE_BODY_PART[m]))];
}

export interface ExerciseFilter {
  query?: string;
  bodyPart?: BodyPart | null;
  equipment?: Equipment | null;
  /** only exercises you have logged */
  ids?: Set<string> | null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .trim();

/** How well an exercise matches the words typed; 0 means no match. Name matches beat alias and muscle matches. */
export function matchScore(x: Exercise, query: string): number {
  const q = norm(query);
  if (!q) return 1;
  const name = norm(x.name);
  const aliases = (x.aliases ?? []).map(norm);
  const extra = norm([x.equipment, ...x.primary, ...x.secondary].join(" ").replace(/_/g, " "));
  if (name === q || aliases.includes(q)) return 100;
  if (name.startsWith(q)) return 80;
  const words = q.split(/\s+/);
  let score = 0;
  for (const w of words) {
    if (new RegExp(`\\b${w}`).test(name)) score += 10;
    else if (aliases.some((a) => new RegExp(`\\b${w}`).test(a))) score += 7;
    else if (extra.includes(w)) score += 3;
    else return 0;
  }
  return score;
}

export function filterExercises(list: Exercise[], f: ExerciseFilter): Exercise[] {
  const out: { x: Exercise; s: number }[] = [];
  for (const x of list) {
    if (f.bodyPart && !bodyParts(x).includes(f.bodyPart)) continue;
    if (f.equipment && x.equipment !== f.equipment) continue;
    if (f.ids && !f.ids.has(x.id)) continue;
    const s = matchScore(x, f.query ?? "");
    if (s > 0) out.push({ x, s });
  }
  // best match first; then your own exercises, then alphabetical
  return out.sort((a, b) => b.s - a.s || Number(!!b.x.custom) - Number(!!a.x.custom) || a.x.name.localeCompare(b.x.name)).map((o) => o.x);
}

/** Exercises that train the same pattern with gear you have: for swapping an exercise. */
export function substitutes(lib: Library, x: Exercise, equipment?: Equipment[]): Exercise[] {
  return lib.all
    .filter((y) => y.id !== x.id && y.pattern === x.pattern && (!equipment || equipment.includes(y.equipment)))
    .map((y) => ({ y, overlap: y.primary.filter((m) => x.primary.includes(m)).length }))
    .filter((o) => o.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap || a.y.name.localeCompare(b.y.name))
    .map((o) => o.y);
}
