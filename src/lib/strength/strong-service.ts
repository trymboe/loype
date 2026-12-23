import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll } from "../db/paginate";
import type { Library } from "./library";
import { emptyRecords, isLogged, updateRecords, type Records, type WeightUnit } from "./math";
import { loadBodyweight, loadLibrary } from "./service";
import { canHold, draftExercise, matchExercises, parseStrong, strongExercises, toWorkout, type ImportWorkout } from "./strong-import";
import type { WorkoutExercise } from "./types";
import { matchWorkout, overlap } from "./watch-match";
import { keepLogged, setRows, summarise, type SessionSummary } from "./workout";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const STRONG = "strong";

/** What earlier imports brought in: the workouts, and which exercise each Strong name went to. */
export async function strongImported(db: SupabaseClient, userId: string): Promise<{ keys: string[]; learned: Record<string, string> }> {
  const rows = await fetchAll<any>((a, b) => db.from("strength_sessions").select("id, date, import_key, exercises").eq("user_id", userId).eq("import_source", STRONG).order("date").order("id").range(a, b));
  const learned: Record<string, string> = {};
  for (const r of rows) for (const e of (r.exercises ?? []) as WorkoutExercise[]) if (e.importedAs) learned[e.importedAs] = e.exerciseId;
  return { keys: rows.map((r) => r.import_key), learned };
}

interface Dated {
  key: string;
  at: number;
  exercises: WorkoutExercise[];
}

/** Totals and records for every workout in the order they happened, so a record is one that stood at the time. */
function inOrder(lib: Library, workouts: Dated[], bodyweightKg: number | null): Map<string, SessionSummary> {
  const best = new Map<string, Records>();
  const out = new Map<string, SessionSummary>();
  for (const w of [...workouts].sort((a, b) => a.at - b.at)) {
    out.set(w.key, summarise(lib, w.exercises, best, bodyweightKg));
    for (const e of w.exercises) {
      const x = lib.get(e.exerciseId);
      if (!x) continue;
      const rec = { ...(best.get(e.exerciseId) ?? emptyRecords()) };
      for (const s of e.sets) if (isLogged(s, x.tracking)) updateRecords(rec, s, x.tracking, bodyweightKg);
      best.set(e.exerciseId, rec);
    }
  }
  return out;
}

async function run<T = any>(q: PromiseLike<{ data: T; error: any }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(`Database error: ${error.message ?? error}`);
  return data;
}

const chunks = <T,>(list: T[], n: number): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

const completed = (db: SupabaseClient, userId: string) =>
  fetchAll<any>((a, b) =>
    db
      .from("strength_sessions")
      .select("id, date, exercises, started_at, finished_at, watch_only, watch_started_at, watch_finished_at, import_source, import_key")
      .eq("user_id", userId)
      .eq("status", "completed")
      .order("date")
      .order("id")
      .range(a, b),
  );

const startOf = (r: any) => Date.parse(r.started_at ?? r.finished_at ?? `${r.date}T12:00:00Z`);

/** Older history changes which later sets were records: sets the marks on the workouts already here. */
async function remark(db: SupabaseClient, userId: string, sessionIds: string[], summaries: Map<string, SessionSummary>): Promise<void> {
  if (!sessionIds.length) return;
  const mine = new Set(sessionIds);
  const rows = await fetchAll<any>((a, b) => db.from("strength_sets").select("id, session_id, exercise_id, set_index, is_pr").eq("user_id", userId).order("id").range(a, b));
  const on: string[] = [];
  const off: string[] = [];
  for (const r of rows) {
    if (!mine.has(r.session_id)) continue;
    const pr = !!summaries.get(r.session_id)?.prs.some((p) => p.exerciseId === r.exercise_id && p.setIndex === r.set_index);
    if (pr !== !!r.is_pr) (pr ? on : off).push(r.id);
  }
  for (const c of chunks(on, 100)) await run(db.from("strength_sets").update({ is_pr: true }).in("id", c).eq("user_id", userId));
  for (const c of chunks(off, 100)) await run(db.from("strength_sets").update({ is_pr: false }).in("id", c).eq("user_id", userId));
}

export interface StrongImportResult {
  workouts: number;
  sets: number;
  newExercises: number;
  /** already imported before */
  known: number;
  /** at the same time as a workout you logged in the app, which is kept */
  overlapping: number;
}

/**
 * Imports a Strong export as finished workouts. `choices` maps a name in the file to a library id, or to
 * null to keep it as your own exercise; names left out use the automatic match. Importing again only
 * adds workouts that are new.
 */
export async function importStrong(db: SupabaseClient, userId: string, inp: { csv: string; unit: WeightUnit; tz: string; choices: Record<string, string | null> }): Promise<StrongImportResult> {
  const file = parseStrong(inp.csv);
  if (!file.workouts.length) throw new Error("There are no workouts with sets in this file.");
  let lib = await loadLibrary(db, userId);
  const bw = await loadBodyweight(db, userId);

  // a run that stopped halfway can leave a workout without its sets: start those over
  const already = await completed(db, userId);
  const withSets = new Set((await fetchAll<any>((a, b) => db.from("strength_sets").select("id, session_id").eq("user_id", userId).order("id").range(a, b))).map((r) => r.session_id));
  const broken = already.filter((r) => r.import_source === STRONG && !withSets.has(r.id));
  await discard(db, userId, broken);
  const existing = broken.length ? await completed(db, userId) : already;
  const known = new Set(existing.filter((r) => r.import_source === STRONG).map((r) => r.import_key as string));
  const fresh = file.workouts.filter((w) => !known.has(w.key));
  const result: StrongImportResult = { workouts: 0, sets: 0, newExercises: 0, known: file.workouts.length - fresh.length, overlapping: 0 };
  if (!fresh.length) return result;

  // every name gets an exercise: the one chosen, the match, or a new one of your own
  const { learned } = await strongImported(db, userId);
  const stats = strongExercises({ ...file, workouts: fresh });
  const ids: Record<string, string> = {};
  const create: typeof stats = [];
  for (const m of matchExercises(lib, stats, learned)) {
    const chosen = m.name in inp.choices ? inp.choices[m.name] : m.id;
    const x = chosen ? lib.get(chosen) : undefined;
    if (chosen && !x) throw new Error(`The exercise chosen for ${m.name} no longer exists.`);
    if (x && !canHold(x.tracking, m)) throw new Error(`${x.name} can't hold the sets logged as ${m.name}. Pick another exercise or keep it as your own.`);
    if (x) ids[m.name] = x.id;
    else create.push(m);
  }
  if (create.length) {
    const rows = create.map((s) => {
      const d = draftExercise(s);
      ids[s.name] = randomUUID();
      return { id: ids[s.name], user_id: userId, name: d.name, equipment: d.equipment, tracking: d.tracking, pattern: d.pattern, primary_muscles: d.primary, secondary_muscles: d.secondary, import_source: STRONG };
    });
    await run(db.from("custom_exercises").insert(rows));
    lib = await loadLibrary(db, userId);
    result.newExercises = create.length;
  }

  // workouts already here at the same time: a bare watch recording gets the sets, a logged one is kept as it is
  const others = existing.filter((r) => r.import_source !== STRONG);
  const logged = others.filter((r) => !r.watch_only && r.finished_at).map((r) => ({ start: startOf(r), end: Date.parse(r.finished_at) }));
  const recordings = others.filter((r) => r.watch_only && r.watch_started_at && r.watch_finished_at).map((r) => ({ id: r.id as string, start: Date.parse(r.watch_started_at), end: Date.parse(r.watch_finished_at) }));
  const taken = new Map<string, string>();
  const add: (ImportWorkout & { at: number })[] = [];
  for (const w of fresh) {
    const built = toWorkout(lib, w, ids, { unit: inp.unit, tz: inp.tz });
    built.exercises = keepLogged(lib, built.exercises);
    if (!built.exercises.length) continue;
    const span = { start: Date.parse(built.startedAt), end: Date.parse(built.finishedAt) };
    if (logged.some((l) => overlap(l, span) >= 0.5)) {
      result.overlapping++;
      continue;
    }
    const rec = recordings.find((r) => ![...taken.values()].includes(r.id) && matchWorkout(r, [span]));
    if (rec) taken.set(built.key, rec.id);
    add.push({ ...built, at: span.start });
  }

  const joined = new Set(taken.values());
  const stay = existing.filter((r) => !joined.has(r.id));
  const summaries = inOrder(lib, [...stay.map((r) => ({ key: r.id as string, at: startOf(r), exercises: (r.exercises ?? []) as WorkoutExercise[] })), ...add], bw);

  const row = (w: ImportWorkout) => {
    const s = summaries.get(w.key)!;
    return {
      user_id: userId,
      date: w.date,
      title: w.title,
      status: "completed",
      source: "athlete",
      exercises: w.exercises,
      started_at: w.startedAt,
      finished_at: w.finishedAt,
      duration_s: w.durationS,
      total_volume_kg: Math.round(s.volumeKg),
      set_count: s.sets,
      notes: w.notes,
      watch_only: false,
      import_source: STRONG,
      import_key: w.key,
    };
  };
  const saveSets = async (list: (ImportWorkout & { id: string })[]) => {
    const rows = list.flatMap((w) => setRows(lib, w.exercises, summaries.get(w.key)!, bw).map((s) => ({ ...s, user_id: userId, session_id: w.id, date: w.date })));
    for (const c of chunks(rows, 500)) await run(db.from("strength_sets").insert(c));
    result.sets += rows.length;
    result.workouts += list.length;
  };

  for (const part of chunks(add.filter((w) => !taken.has(w.key)), 50)) {
    const rows = part.map((w) => ({ ...w, id: randomUUID() }));
    await run(db.from("strength_sessions").insert(rows.map((w) => ({ id: w.id, ...row(w) }))));
    try {
      await saveSets(rows);
    } catch (e) {
      await db.from("strength_sessions").delete().in("id", rows.map((w) => w.id)).eq("user_id", userId);
      throw e;
    }
  }
  for (const w of add) {
    const id = taken.get(w.key);
    if (!id) continue;
    await run(db.from("strength_sets").delete().eq("session_id", id).eq("user_id", userId));
    await run(db.from("strength_sessions").update(row(w)).eq("id", id).eq("user_id", userId));
    await saveSets([{ ...w, id }]);
  }
  await remark(db, userId, stay.map((r) => r.id), summaries);
  return result;
}

/** Takes imported workouts out again; one that was joined with a watch recording goes back to just the recording. */
async function discard(db: SupabaseClient, userId: string, rows: any[]): Promise<void> {
  const recorded = rows.filter((r) => r.watch_started_at).map((r) => r.id as string);
  const plain = rows.filter((r) => !r.watch_started_at).map((r) => r.id as string);
  for (const c of chunks([...plain, ...recorded], 100)) await run(db.from("strength_sets").delete().in("session_id", c).eq("user_id", userId));
  for (const c of chunks(plain, 100)) await run(db.from("strength_sessions").delete().in("id", c).eq("user_id", userId));
  for (const c of chunks(recorded, 100))
    await run(db.from("strength_sessions").update({ exercises: [], set_count: 0, total_volume_kg: 0, notes: null, watch_only: true, import_source: null, import_key: null }).in("id", c).eq("user_id", userId));
}

/** Removes everything a Strong import added, including its exercises that nothing else uses. */
export async function removeStrongImport(db: SupabaseClient, userId: string): Promise<number> {
  const all = await completed(db, userId);
  const rows = all.filter((r) => r.import_source === STRONG);
  await discard(db, userId, rows);
  const { data: made } = await db.from("custom_exercises").select("id").eq("user_id", userId).eq("import_source", STRONG);
  if (made?.length) {
    const [sets, routines, sessions] = await Promise.all([
      fetchAll<any>((a, b) => db.from("strength_sets").select("id, exercise_id").eq("user_id", userId).order("id").range(a, b)),
      run<any[] | null>(db.from("strength_routines").select("exercises").eq("user_id", userId)),
      fetchAll<any>((a, b) => db.from("strength_sessions").select("id, exercises").eq("user_id", userId).order("id").range(a, b)),
    ]);
    const used = new Set<string>(sets.map((s) => s.exercise_id));
    for (const r of [...(routines ?? []), ...sessions]) for (const e of (r.exercises ?? []) as { exerciseId: string }[]) used.add(e.exerciseId);
    for (const c of chunks(made.map((m) => m.id as string).filter((id) => !used.has(id)), 100)) await run(db.from("custom_exercises").delete().in("id", c).eq("user_id", userId));
  }
  const left = await completed(db, userId);
  const summaries = inOrder(await loadLibrary(db, userId), left.map((r) => ({ key: r.id as string, at: startOf(r), exercises: (r.exercises ?? []) as WorkoutExercise[] })), await loadBodyweight(db, userId));
  await remark(db, userId, left.map((r) => r.id), summaries);
  return rows.length;
}
