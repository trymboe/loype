import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysIso, daysBetween, weekStart } from "../dates";
import { fetchAll } from "../db/paginate";
import { loadPreferences } from "../onboarding/facts";
import { customFromRow, makeLibrary, type Library } from "./library";
import { emptyRecords, updateRecords, type Records } from "./math";
import { readModes, type TrainingModes } from "./modes";
import { buildRoutines, PROGRAM_VERSION } from "./program";
import type { Modifier, PastPerformance } from "./progression";
import { liftPattern } from "./lift-days";
import { matchWorkout, overlap } from "./watch-match";
import { scheduleStrength } from "./schedule";
import type { LoggedSet, ProgramConfig, RoutineExercise, WorkoutExercise } from "./types";
import { keepLogged, setRows, summarise, type SessionSummary } from "./workout";

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function loadModes(db: SupabaseClient, userId: string): Promise<TrainingModes> {
  return readModes(await loadPreferences(db, userId));
}

export async function loadLibrary(db: SupabaseClient, userId: string): Promise<Library> {
  const { data } = await db.from("custom_exercises").select("*").eq("user_id", userId).order("name");
  return makeLibrary((data ?? []).map(customFromRow));
}

export async function loadBodyweight(db: SupabaseClient, userId: string): Promise<number | null> {
  const { data } = await db.from("athlete_profile").select("weight_kg").eq("user_id", userId).maybeSingle();
  return data?.weight_kg != null ? Number(data.weight_kg) : null;
}

const setFromRow = (r: any): LoggedSet => ({ kind: r.kind, weightKg: r.weight_kg, reps: r.reps, durationS: r.duration_s, distanceM: r.distance_m, rpe: r.rpe, done: true });

/** Past sessions of each exercise, newest first (at most `perExercise` each), before a date when given. */
export async function exerciseHistory(db: SupabaseClient, userId: string, ids: string[], opts: { before?: string; excludeSession?: string; perExercise?: number } = {}): Promise<Map<string, PastPerformance[]>> {
  const out = new Map<string, PastPerformance[]>();
  if (!ids.length) return out;
  const per = opts.perExercise ?? 6;
  // one query per exercise: with years of history, a shared limit would leave out the ones you do less often
  const data = (
    await Promise.all(
      [...new Set(ids)].map(async (id) => {
        let q = db
          .from("strength_sets")
          .select("session_id, date, exercise_id, set_index, kind, weight_kg, reps, duration_s, distance_m, rpe, session:strength_sessions(modifier)")
          .eq("user_id", userId)
          .eq("exercise_id", id)
          .order("date", { ascending: false })
          .order("set_index")
          .limit(per * 25);
        if (opts.before) q = q.lte("date", opts.before);
        if (opts.excludeSession) q = q.neq("session_id", opts.excludeSession);
        return (await q).data ?? [];
      }),
    )
  ).flat();
  const bySession = new Map<string, { ex: string; date: string; modifier: Modifier; sets: LoggedSet[] }>();
  const order: string[] = [];
  for (const r of data as any[]) {
    const k = `${r.exercise_id}:${r.session_id}`;
    if (!bySession.has(k)) {
      bySession.set(k, { ex: r.exercise_id, date: r.date, modifier: r.session?.modifier ?? "normal", sets: [] });
      order.push(k);
    }
    bySession.get(k)!.sets.push(setFromRow(r));
  }
  for (const k of order) {
    const s = bySession.get(k)!;
    const list = out.get(s.ex) ?? [];
    if (list.length < per) list.push({ date: s.date, modifier: s.modifier, sets: s.sets });
    out.set(s.ex, list);
  }
  return out;
}

/** All-time records per exercise from logged sets (before a date when given). */
export async function exerciseRecords(db: SupabaseClient, lib: Library, userId: string, ids: string[], bodyweightKg: number | null, opts: { before?: string; excludeSession?: string } = {}): Promise<Map<string, Records>> {
  const out = new Map<string, Records>();
  if (!ids.length) return out;
  const rows = await fetchAll<any>((a, b) => {
    let q = db.from("strength_sets").select("id, session_id, date, exercise_id, kind, weight_kg, reps, duration_s, distance_m").eq("user_id", userId).in("exercise_id", ids).order("id").range(a, b);
    if (opts.before) q = q.lte("date", opts.before);
    if (opts.excludeSession) q = q.neq("session_id", opts.excludeSession);
    return q;
  });
  for (const r of rows) {
    const x = lib.get(r.exercise_id);
    if (!x) continue;
    const rec = out.get(r.exercise_id) ?? emptyRecords();
    updateRecords(rec, setFromRow(r), x.tracking, bodyweightKg);
    out.set(r.exercise_id, rec);
  }
  return out;
}

export interface FinishInput {
  sessionId: string | null;
  routineId: string | null;
  title: string;
  date: string;
  startedAt: string | null;
  finishedAt: string;
  exercises: WorkoutExercise[];
  notes: string | null;
  rpe: number | null;
}

/**
 * The watch recording can arrive before you finish logging. When it did, the log goes into the same
 * workout: straight into the watch's row, or, for a planned session, the watch's numbers move over to it.
 */
async function joinWatch(db: SupabaseClient, userId: string, inp: FinishInput): Promise<FinishInput> {
  const COLS = ["watch_source_id", "watch_started_at", "watch_finished_at", "watch_duration_s", "avg_hr", "max_hr", "calories"];
  const { data } = await db
    .from("strength_sessions")
    .select(["id", ...COLS].join(", "))
    .eq("user_id", userId)
    .eq("watch_only", true)
    .gte("date", addDaysIso(inp.date, -1))
    .lte("date", addDaysIso(inp.date, 1));
  const rows = ((data ?? []) as any[]).filter((r) => r.watch_started_at && r.watch_finished_at);
  if (!rows.length || rows.some((r) => r.id === inp.sessionId)) return inp;
  const log = { start: Date.parse(inp.startedAt ?? inp.finishedAt), end: Date.parse(inp.finishedAt) };
  const hit = rows.find((r) => matchWorkout({ start: Date.parse(r.watch_started_at), end: Date.parse(r.watch_finished_at) }, [log]));
  if (!hit) return inp;
  if (!inp.sessionId) return { ...inp, sessionId: hit.id };
  const { data: own } = await db.from("strength_sessions").select("id").eq("id", inp.sessionId).eq("user_id", userId).maybeSingle();
  if (!own) return inp;
  // the recording belongs to one workout only, so its own row goes before the numbers move
  await db.from("strength_sessions").delete().eq("id", hit.id).eq("user_id", userId);
  await db.from("strength_sessions").update(Object.fromEntries(COLS.map((c) => [c, hit[c]]))).eq("id", inp.sessionId).eq("user_id", userId);
  return inp;
}

/** Saves a finished workout (a planned session becomes completed) and its sets, with records marked. */
export async function finishWorkout(db: SupabaseClient, userId: string, inp: FinishInput): Promise<{ id: string; summary: SessionSummary }> {
  const lib = await loadLibrary(db, userId);
  const bw = await loadBodyweight(db, userId);
  const exercises = keepLogged(lib, inp.exercises);
  if (!exercises.length) throw new Error("Tick off at least one set before finishing.");
  inp = await joinWatch(db, userId, inp);
  const ids = [...new Set(exercises.map((e) => e.exerciseId))];
  const before = await exerciseRecords(db, lib, userId, ids, bw, { before: inp.date, excludeSession: inp.sessionId ?? undefined });
  const summary = summarise(lib, exercises, before, bw);
  const durationS = inp.startedAt ? Math.max(0, Math.round((Date.parse(inp.finishedAt) - Date.parse(inp.startedAt)) / 1000)) : null;
  const row = {
    user_id: userId,
    date: inp.date,
    title: inp.title.slice(0, 80) || "Workout",
    status: "completed",
    exercises,
    started_at: inp.startedAt,
    finished_at: inp.finishedAt,
    duration_s: durationS != null && durationS < 6 * 3600 ? durationS : null,
    total_volume_kg: Math.round(summary.volumeKg),
    set_count: summary.sets,
    rpe: inp.rpe,
    notes: inp.notes,
    watch_only: false,
  };
  let id = inp.sessionId;
  if (id) {
    const { data: existing } = await db.from("strength_sessions").select("id, watch_started_at, watch_finished_at, watch_duration_s").eq("id", id).eq("user_id", userId).maybeSingle();
    if (!existing) throw new Error("That session no longer exists.");
    // sets typed in after the workout: the watch knows when it really happened
    if (existing.watch_started_at && existing.watch_finished_at) {
      const watch = { start: Date.parse(existing.watch_started_at), end: Date.parse(existing.watch_finished_at) };
      if (overlap(watch, { start: Date.parse(inp.startedAt ?? inp.finishedAt), end: Date.parse(inp.finishedAt) }) < 0.3)
        Object.assign(row, { started_at: existing.watch_started_at, finished_at: existing.watch_finished_at, duration_s: existing.watch_duration_s });
    }
    // a logged program session is yours now: the scheduler won't move it
    const { error } = await db.from("strength_sessions").update({ ...row, source: "athlete", ...(inp.routineId ? { routine_id: inp.routineId } : {}) }).eq("id", id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    await db.from("strength_sets").delete().eq("session_id", id).eq("user_id", userId);
  } else {
    const { data: own } = inp.routineId ? await db.from("strength_routines").select("id").eq("id", inp.routineId).eq("user_id", userId).maybeSingle() : { data: null };
    const { data, error } = await db
      .from("strength_sessions")
      .insert({ ...row, routine_id: own?.id ?? null, source: "athlete" })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message ?? "Could not save the workout");
    id = data.id as string;
  }
  const sets = setRows(lib, exercises, summary, bw).map((s) => ({ ...s, user_id: userId, session_id: id, date: inp.date }));
  if (sets.length) {
    const { error } = await db.from("strength_sets").insert(sets);
    if (error) {
      // don't leave an empty workout behind: a retry would log it twice
      if (!inp.sessionId) await db.from("strength_sessions").delete().eq("id", id).eq("user_id", userId);
      throw new Error("Could not save the sets. Your workout is still here, so try again.");
    }
  }
  return { id: id!, summary };
}

// ── Programs and scheduling ─────────────────────────────

export async function activeProgram(db: SupabaseClient, userId: string) {
  const { data } = await db.from("strength_programs").select("*").eq("user_id", userId).eq("status", "active").maybeSingle();
  return data as any | null;
}

export async function programRoutines(db: SupabaseClient, userId: string, programId: string) {
  const { data } = await db.from("strength_routines").select("*").eq("user_id", userId).eq("program_id", programId).is("archived_at", null).order("position");
  return (data ?? []) as any[];
}

/** Starts a program: archives the old one (its future planned sessions go), creates routines, schedules them. */
export async function createProgram(db: SupabaseClient, userId: string, cfg: ProgramConfig, today: string): Promise<string> {
  const old = await activeProgram(db, userId);
  if (old) await archiveProgram(db, userId, old.id, today);
  const { data: prog, error } = await db.from("strength_programs").insert({ user_id: userId, program_version: PROGRAM_VERSION, config: cfg }).select("id").single();
  if (error || !prog) throw new Error(error?.message ?? "Could not create the program");
  const drafts = buildRoutines(cfg);
  const { error: rErr } = await db.from("strength_routines").insert(
    drafts.map((d, i) => ({ user_id: userId, program_id: prog.id, name: d.name, focus: d.focus, exercises: d.exercises, position: i, heavy_legs: d.heavyLegs })),
  );
  if (rErr) throw new Error(rErr.message);
  await syncStrengthSchedule(db, userId, today);
  return prog.id;
}

export async function archiveProgram(db: SupabaseClient, userId: string, programId: string, today: string, keepRoutines = false) {
  await db.from("strength_sessions").delete().eq("user_id", userId).eq("program_id", programId).eq("status", "planned").gte("date", today);
  // ended without a successor: the routines become your own
  await db.from("strength_routines").update(keepRoutines ? { program_id: null } : { archived_at: new Date().toISOString() }).eq("user_id", userId).eq("program_id", programId);
  await db.from("strength_programs").update({ status: "archived" }).eq("id", programId).eq("user_id", userId);
}

/**
 * Keeps the program's future sessions in step with the running plan. Sessions you moved or logged
 * stay put; the program's own planned sessions from today on are re-placed, reusing rows where the
 * day doesn't change so links keep working. Cheap when nothing changed.
 */
export async function syncStrengthSchedule(db: SupabaseClient, userId: string, today: string): Promise<void> {
  const prog = await activeProgram(db, userId);
  if (!prog) return;
  const cfg = prog.config as ProgramConfig;
  const routines = await programRoutines(db, userId, prog.id);
  if (!routines.length) return;
  const monday = weekStart(today);

  const { data: plan } = await db.from("training_plans").select("id, weeks, config, goal:goals(race_date)").eq("user_id", userId).eq("status", "active").maybeSingle();
  // your focus decides who gives way; a program that opted out ignores the running plan
  const modes = await loadModes(db, userId);
  const focus = modes.focus;
  const useRuns = modes.running && cfg.aroundRunning !== false && !!plan;
  const planWeeks = (useRuns ? ((plan as any).weeks as { start: string; phase: string }[]) : []) ?? [];
  const start = weekStart(cfg.startDate > today ? cfg.startDate : today);
  const programStart = weekStart(cfg.startDate);
  // no set length: always 12 weeks ahead, so lifting carries on after a race
  const lastMonday = cfg.weeks ? addDaysIso(programStart, 7 * (cfg.weeks - 1)) : addDaysIso(start, 7 * 11);
  const weeks: string[] = [];
  for (let w = start; w <= lastMonday && weeks.length < 26; w = addDaysIso(w, 7)) weeks.push(w);

  const runs = useRuns
    ? ((
        await db
          .from("planned_workouts")
          .select("date, type, key")
          .eq("plan_id", (plan as any).id)
          .gte("date", addDaysIso(monday, -1))
          .neq("status", "skipped")
      ).data ?? [])
    : [];
  const phases: Record<string, string> = {};
  for (const w of planWeeks) phases[w.start] = w.phase;

  const { data: existingRows } = await db.from("strength_sessions").select("id, date, status, source, routine_id, modifier, note, program_id").eq("user_id", userId).gte("date", monday);
  const existing = (existingRows ?? []) as any[];
  const replaceable = existing.filter((s) => s.source === "program" && s.status === "planned" && s.date >= today && s.program_id === prog.id);
  const taken = existing.filter((s) => !replaceable.includes(s)).map((s) => s.date as string);

  // rotation continues after the last session you did from this program
  const { data: lastDone } = await db.from("strength_sessions").select("routine_id").eq("user_id", userId).eq("program_id", prog.id).eq("status", "completed").order("date", { ascending: false }).limit(1).maybeSingle();
  const lastIdx = lastDone ? routines.findIndex((r) => r.id === lastDone.routine_id) : -1;
  const pastPlanned = existing.filter((s) => s.program_id === prog.id && s.date < today && s.date >= monday).length;

  const slots = weeks.length
    ? scheduleStrength({
        weeks,
        weekOffset: Math.round(daysBetween(programStart, start) / 7),
        days: cfg.days,
        perWeek: cfg.daysPerWeek,
        routines: routines.map((r) => ({ heavyLegs: !!r.heavy_legs })),
        nextRoutine: lastIdx >= 0 ? (lastIdx + 1) % routines.length : pastPlanned % routines.length,
        runs: runs as any,
        phases,
        raceDate: useRuns ? ((plan as any).goal?.race_date ?? null) : null,
        taken,
        today,
        anchorDays: liftPattern(cfg, (plan as any)?.config?.longRunDay ?? null),
        priority: useRuns ? focus : null,
      })
    : [];

  const want = slots.map((s) => ({ date: s.date, routine_id: routines[s.routine].id, title: routines[s.routine].name, modifier: s.modifier, note: s.note }));
  const pool = [...replaceable];
  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  const inserts: typeof want = [];
  for (const w of want) {
    const i = pool.findIndex((p) => p.date === w.date);
    if (i >= 0) {
      const p = pool.splice(i, 1)[0];
      if (p.routine_id !== w.routine_id || p.modifier !== w.modifier || p.note !== w.note) updates.push({ id: p.id, patch: { routine_id: w.routine_id, title: w.title, modifier: w.modifier, note: w.note } });
    } else inserts.push(w);
  }
  // reuse leftover rows for new days (keeps their ids), delete the rest
  while (inserts.length && pool.length) {
    const w = inserts.shift()!;
    const p = pool.shift()!;
    updates.push({ id: p.id, patch: { date: w.date, routine_id: w.routine_id, title: w.title, modifier: w.modifier, note: w.note } });
  }
  for (const u of updates) await db.from("strength_sessions").update(u.patch).eq("id", u.id).eq("user_id", userId);
  if (pool.length) await db.from("strength_sessions").delete().in("id", pool.map((p) => p.id)).eq("user_id", userId);
  if (inserts.length) await db.from("strength_sessions").insert(inserts.map((w) => ({ ...w, user_id: userId, program_id: prog.id, source: "program", status: "planned" })));
}

/** The routine exercises for a planned session (the routine as it is now). */
export async function sessionPlan(db: SupabaseClient, userId: string, session: any): Promise<{ exercises: RoutineExercise[]; modifier: Modifier }> {
  // a planned session with its own list (changed for that day only) doesn't follow the routine
  const own = session.status !== "completed" && ((session.exercises ?? []) as unknown[]).length > 0;
  if (session.routine_id && !own) {
    const { data } = await db.from("strength_routines").select("exercises").eq("id", session.routine_id).eq("user_id", userId).maybeSingle();
    if (data) return { exercises: data.exercises as RoutineExercise[], modifier: session.modifier as Modifier };
  }
  // a session without a routine keeps its own list
  const ex = (session.exercises ?? []) as WorkoutExercise[];
  return {
    exercises: ex.map((e) => ({ exerciseId: e.exerciseId, sets: Math.max(1, e.sets.length), repMin: e.target?.repMin ?? 8, repMax: e.target?.repMax ?? 12, restS: e.restS, durationS: e.target?.durationS ?? null, weightKg: e.target?.weightKg ?? null, pinWeight: e.target?.weightKg != null, superset: e.superset ?? null, notes: e.notes ?? null })),
    modifier: session.modifier as Modifier,
  };
}

/** Strength sessions between two dates, for the plan and calendar. */
export async function sessionsBetween(db: SupabaseClient, userId: string, from: string, to: string) {
  const { data } = await db
    .from("strength_sessions")
    .select("id, date, title, status, source, modifier, note, duration_s, set_count, total_volume_kg, routine_id")
    .eq("user_id", userId)
    .gte("date", from)
    .lte("date", to)
    .order("date");
  return (data ?? []) as any[];
}
