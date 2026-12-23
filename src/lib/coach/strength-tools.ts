import "server-only";
import type OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { addDaysIso, formatDay } from "../dates";
import { updatePreferences } from "../onboarding/facts";
import { exerciseName, filterExercises, type Library } from "../strength/library";
import { fmtClock } from "../strength/math";
import { FOCUS_LABEL, type Focus } from "../strength/modes";
import { refit } from "../strength/refit";
import { activeProgram, loadLibrary, loadModes, programRoutines, sessionPlan, syncStrengthSchedule } from "../strength/service";
import { BODY_PARTS, EQUIPMENT, type ProgramConfig, type RoutineExercise, type WorkoutExercise } from "../strength/types";
import { isHard, type WorkoutType } from "../planning/types";
import type { ToolContext } from "./tools";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** How to put strength training back the way it was before one change. */
export interface StrengthUndo {
  /** planned sessions as they were */
  sessions?: any[];
  /** sessions the coach added */
  created?: string[];
  routine?: { id: string; exercises: RoutineExercise[] };
  program?: { id: string; config: ProgramConfig };
  focus?: Focus;
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");
const ID = z.string().uuid();
const EX = z.object({
  exercise_id: z.string().min(1).max(80),
  sets: z.number().int().min(1).max(12),
  rep_min: z.number().int().min(1).max(100),
  rep_max: z.number().int().min(1).max(100),
  seconds: z.number().int().min(5).max(3600).nullable(),
  weight_kg: z.number().min(0).max(1000).nullable(),
  rest_s: z.number().int().min(0).max(900).nullable(),
});

export const strengthSchemas = {
  get_strength_plan: z.object({ from: DATE, to: DATE }),
  find_exercises: z.object({ query: z.string().max(80).nullable(), body_part: z.enum(BODY_PARTS).nullable(), equipment: z.enum(EQUIPMENT).nullable() }),
  edit_strength_session: z.object({ session_id: ID, action: z.enum(["move", "skip", "restore", "lighter", "normal", "remove"]), date: DATE.nullable(), confirmed: z.boolean() }),
  add_strength_session: z.object({ date: DATE, title: z.string().min(1).max(80), routine_id: ID.nullable(), exercises: z.array(EX).min(1).max(20).nullable(), confirmed: z.boolean() }),
  set_strength_exercises: z.object({ target: z.enum(["session", "routine"]), id: ID, exercises: z.array(EX).min(1).max(20) }),
  change_strength_program: z.object({
    days: z.array(z.number().int().min(0).max(6)).nullable(),
    days_per_week: z.number().int().min(1).max(5).nullable(),
    focus: z.enum(["running", "balanced", "strength"]).nullable(),
  }),
};
export type StrengthToolName = keyof typeof strengthSchemas;
export const isStrengthTool = (n: string): n is StrengthToolName => n in strengthSchemas;

const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const str = (description: string) => ({ type: "string", description });
const fn = (name: StrengthToolName, description: string, parameters: Record<string, unknown>): OpenAI.Responses.FunctionTool => ({ type: "function", name, description, parameters, strict: true });
const exList = (nullable: boolean, description: string) => ({
  type: nullable ? ["array", "null"] : "array",
  description,
  items: obj({
    exercise_id: str("Id from get_strength_plan or find_exercises"),
    sets: { type: "integer", description: "Working sets, 1-12" },
    rep_min: { type: "integer" },
    rep_max: { type: "integer" },
    seconds: { type: ["integer", "null"], description: "Hold time for timed exercises, otherwise null" },
    weight_kg: { type: ["number", "null"], description: "Only when the athlete wants a specific weight; null lets the app set it from what they lifted last" },
    rest_s: { type: ["integer", "null"], description: "Rest between sets in seconds, or null for the default" },
  }),
});
const CONFIRMED = { type: "boolean", description: "false on the first try. true only after the app returned warnings and the athlete agreed to go ahead anyway." };

export const STRENGTH_TOOLS: OpenAI.Responses.FunctionTool[] = [
  fn("get_strength_plan", "The strength program, its routines and every strength session between two dates, with ids and exercises. Read it before changing any strength training.", obj({ from: str("First day (YYYY-MM-DD)"), to: str("Last day (YYYY-MM-DD)") })),
  fn(
    "find_exercises",
    "Search the exercise library (including the athlete's own exercises) for exercise ids, best match first.",
    obj({
      query: { type: ["string", "null"], description: "Words in the name, or null" },
      body_part: { type: ["string", "null"], enum: [...BODY_PARTS, null] },
      equipment: { type: ["string", "null"], enum: [...EQUIPMENT, null] },
    }),
  ),
  fn(
    "edit_strength_session",
    "Change one planned strength session. move: to another date (today or later). skip / restore. lighter: one set less per exercise, no weight increase; normal: full load again. remove: take a session the athlete or you added off the plan (sessions from the program can only be skipped, because the program would plan them again). Completed workouts can't be changed.",
    obj({ session_id: str("Session id"), action: { type: "string", enum: ["move", "skip", "restore", "lighter", "normal", "remove"] }, date: { type: ["string", "null"], description: "New date for move (YYYY-MM-DD), otherwise null" }, confirmed: CONFIRMED }),
  ),
  fn(
    "add_strength_session",
    "Add a strength session on a day (today or later): an existing routine (routine_id), or a new one-off session with your own exercises. Give one of the two and null for the other.",
    obj({ date: str("Day (YYYY-MM-DD)"), title: str("Short name, e.g. Upper body"), routine_id: { type: ["string", "null"], description: "Routine id, or null" }, exercises: exList(true, "Exercises in order for a one-off session, or null"), confirmed: CONFIRMED }),
  ),
  fn(
    "set_strength_exercises",
    "Replace the exercise list of one planned session (that day only) or of a routine (every coming session that uses it). Send the complete new list in order, including the exercises that stay. Use it to swap, add, drop or reorder exercises and to change sets, reps, rest or weight.",
    obj({ target: { type: "string", enum: ["session", "routine"] }, id: str("Session id or routine id"), exercises: exList(false, "The complete list, in order") }),
  ),
  fn(
    "change_strength_program",
    "Change which weekdays the strength program may use, how many sessions a week it plans, or the athlete's main focus. focus decides who gives way: running (lifting works around runs), balanced, or strength (runs move around lifting). Coming strength sessions are planned again, and runs may move to other days. Null leaves a setting unchanged.",
    obj({
      days: { type: ["array", "null"], items: { type: "integer" }, description: "Days available for lifting, 0 = Monday … 6 = Sunday, or null" },
      days_per_week: { type: ["integer", "null"], description: "1-5, or null" },
      focus: { type: ["string", "null"], enum: ["running", "balanced", "strength", null] },
    }),
  ),
];

export const STRENGTH_TOOL_STATUS: Record<StrengthToolName, string> = {
  get_strength_plan: "Reading your strength plan",
  find_exercises: "Looking through the exercises",
  edit_strength_session: "Updating your strength session",
  add_strength_session: "Adding the strength session",
  set_strength_exercises: "Updating the exercises",
  change_strength_program: "Updating your strength program",
};

const exLine = (lib: Library, e: RoutineExercise) =>
  `${exerciseName(lib, e.exerciseId)} [${e.exerciseId}] ${e.sets}×${e.durationS ? fmtClock(e.durationS) : e.repMin === e.repMax ? e.repMin : `${e.repMin}-${e.repMax}`}${e.weightKg ? ` @ ${e.weightKg} kg` : ""}, rest ${e.restS} s`;

const fromInput = (e: z.infer<typeof EX>, defaultRestS: number): RoutineExercise => ({
  exerciseId: e.exercise_id,
  sets: e.sets,
  repMin: Math.min(e.rep_min, e.rep_max),
  repMax: Math.max(e.rep_min, e.rep_max),
  durationS: e.seconds,
  weightKg: e.weight_kg,
  restS: e.rest_s ?? defaultRestS,
});

/** A session's own list, stored the way sessionPlan reads it. */
const asOwnList = (list: RoutineExercise[]): WorkoutExercise[] =>
  list.map((e) => ({
    exerciseId: e.exerciseId,
    restS: e.restS,
    target: { repMin: e.repMin, repMax: e.repMax, weightKg: e.weightKg ?? null, durationS: e.durationS ?? null },
    sets: Array.from({ length: e.sets }, () => ({ kind: "working" as const, weightKg: null, reps: null, durationS: null, distanceM: null, rpe: null, done: false })),
  }));

const unknownIds = (lib: Library, list: { exercise_id: string }[]) => list.filter((e) => !lib.get(e.exercise_id)).map((e) => e.exercise_id);

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export async function runStrengthTool(name: StrengthToolName, input: any, ctx: ToolContext): Promise<string> {
  const { db, userId, today } = ctx;
  const own = async (id: string) => (await db.from("strength_sessions").select("*").eq("id", id).eq("user_id", userId).maybeSingle()).data as any | null;
  const write = async (q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) throw new Error(error.message);
  };
  const done = (summary: string, strength: StrengthUndo) => ctx.actions.push({ kind: "strength", summary, strength });

  switch (name) {
    case "get_strength_plan": {
      const [from, to] = input.from <= input.to ? [input.from, input.to] : [input.to, input.from];
      const [lib, modes, prog, { data }] = await Promise.all([
        loadLibrary(db, userId),
        loadModes(db, userId),
        activeProgram(db, userId),
        db.from("strength_sessions").select("*").eq("user_id", userId).gte("date", from).lte("date", to).order("date").limit(120),
      ]);
      const out: string[] = [`Focus: ${modes.focus}. Strength training is ${modes.strength ? "on" : "off"} in the app.`];
      if (prog) {
        const c = prog.config as ProgramConfig;
        out.push(`Program: ${c.goal}, ${c.daysPerWeek} sessions a week on ${c.days.map((d) => DAY_SHORT[d]).join(", ")}, equipment ${c.access}, ${c.level}, about ${c.sessionMinutes} min.`);
      } else out.push("No strength program. The athlete can start one under Strength.");
      const { data: free } = await db.from("strength_routines").select("*").eq("user_id", userId).is("program_id", null).is("archived_at", null).order("position");
      const routines = [...(prog ? await programRoutines(db, userId, prog.id) : []), ...((free ?? []) as any[])];
      for (const r of routines) out.push(`Routine ${r.id} "${r.name}"${r.program_id ? " (program)" : ""}${r.heavy_legs ? ", heavy legs" : ""}: ${(r.exercises as RoutineExercise[]).map((e) => exLine(lib, e)).join("; ")}`);
      const sessions = (data ?? []) as any[];
      if (!sessions.length) out.push(`No strength sessions between ${from} and ${to}.`);
      for (const s of sessions) {
        const head = `Session ${s.id} ${s.date} "${s.title}" ${s.status}${s.status === "planned" && s.date < today ? " (missed)" : ""}${s.modifier !== "normal" ? `, ${s.modifier}` : ""}${s.source === "program" ? ", from the program" : ""}`;
        if (s.status === "completed") {
          const ex = (s.exercises ?? []) as WorkoutExercise[];
          const lifted = ex.map((e) => `${exerciseName(lib, e.exerciseId)} ${e.sets.map((z) => (z.durationS ? fmtClock(z.durationS) : `${z.weightKg ?? 0}×${z.reps ?? 0}`)).join(", ")}`).join("; ");
          out.push(`${head}${s.rpe ? `, effort ${s.rpe}/10` : ""}${s.avg_hr ? `, avg HR ${Math.round(s.avg_hr)}` : ""}${lifted ? `: ${lifted}` : ""}`);
        } else if ((s.exercises ?? []).length) out.push(`${head}, own list: ${(await sessionPlan(db, userId, s)).exercises.map((e) => exLine(lib, e)).join("; ")}`);
        else out.push(`${head}${s.routine_id ? `, routine ${s.routine_id}` : ""}`);
      }
      return out.join("\n");
    }

    case "find_exercises": {
      const lib = await loadLibrary(db, userId);
      const hits = filterExercises(lib.all, { query: input.query ?? "", bodyPart: input.body_part, equipment: input.equipment });
      if (!hits.length) return "No exercise matches. Try fewer or other words.";
      return [`${hits.length} match(es)${hits.length > 25 ? ", first 25" : ""}:`, ...hits.slice(0, 25).map((x) => `${x.id}: ${x.name} (${x.equipment}, ${x.primary.join("/")}, logs ${x.tracking})`)].join("\n");
    }

    case "edit_strength_session": {
      const s = await own(input.session_id);
      if (!s) return "No such strength session.";
      if (s.status === "completed") return "That workout is already done, so it can't be changed.";
      const label = `${s.title} on ${formatDay(s.date)}`;
      const undo: StrengthUndo = { sessions: [s] };
      switch (input.action as string) {
        case "move": {
          if (!input.date) return "Give the new date.";
          if (input.date < today) return "The new date is in the past.";
          if (input.date === s.date) return "It's already on that day.";
          const warnings = await dayWarnings(ctx, input.date, s.routine_id, s.id);
          if (warnings.length && !input.confirmed) return `Not moved yet. Warnings: ${warnings.join(" ")}`;
          await write(db.from("strength_sessions").update({ date: input.date, status: "planned", source: "athlete" }).eq("id", s.id).eq("user_id", userId));
          await syncStrengthSchedule(db, userId, today);
          done(`Moved ${label} to ${formatDay(input.date)}`, undo);
          return `Moved to ${input.date}.`;
        }
        case "skip":
          if (s.status === "skipped") return "It's already skipped.";
          await write(db.from("strength_sessions").update({ status: "skipped", source: "athlete" }).eq("id", s.id).eq("user_id", userId));
          await syncStrengthSchedule(db, userId, today);
          done(`Skipped ${label}`, undo);
          return "Skipped.";
        case "restore":
          if (s.status !== "skipped") return "It isn't skipped.";
          await write(db.from("strength_sessions").update({ status: "planned" }).eq("id", s.id).eq("user_id", userId));
          done(`Put ${label} back on the plan`, undo);
          return "Back on the plan.";
        case "remove":
          if (s.source === "program") return "This session comes from the program, which would plan it again. Skip it instead.";
          await write(db.from("strength_sessions").delete().eq("id", s.id).eq("user_id", userId));
          await syncStrengthSchedule(db, userId, today);
          done(`Removed ${label}`, undo);
          return "Removed.";
        default: {
          const modifier = input.action === "lighter" ? "light" : "normal";
          if (s.modifier === modifier) return "It already is.";
          await write(db.from("strength_sessions").update({ modifier, source: "athlete" }).eq("id", s.id).eq("user_id", userId));
          done(`Made ${label} ${modifier === "light" ? "lighter" : "a normal session again"}`, undo);
          return "Done.";
        }
      }
    }

    case "add_strength_session": {
      if (input.date < today) return "That day has passed.";
      if (!!input.routine_id === !!input.exercises) return "Give either a routine_id or exercises, not both.";
      const [lib, modes] = await Promise.all([loadLibrary(db, userId), loadModes(db, userId)]);
      if (input.exercises) {
        const bad = unknownIds(lib, input.exercises);
        if (bad.length) return `Unknown exercise ids: ${bad.join(", ")}. Look them up with find_exercises.`;
      }
      if (input.routine_id) {
        const { data: r } = await db.from("strength_routines").select("id").eq("id", input.routine_id).eq("user_id", userId).is("archived_at", null).maybeSingle();
        if (!r) return "No such routine.";
      }
      const warnings = await dayWarnings(ctx, input.date, input.routine_id, null);
      if (warnings.length && !input.confirmed) return `Not added yet. Warnings: ${warnings.join(" ")}`;
      const row = {
        user_id: userId,
        date: input.date,
        title: input.title,
        status: "planned",
        source: "athlete",
        routine_id: input.routine_id,
        exercises: input.exercises ? asOwnList(input.exercises.map((e: z.infer<typeof EX>) => fromInput(e, modes.restS))) : [],
      };
      const { data, error } = await db.from("strength_sessions").insert(row).select("id").single();
      if (error || !data) throw new Error(error?.message ?? "Could not add the session");
      await syncStrengthSchedule(db, userId, today);
      done(`Added ${input.title} on ${formatDay(input.date)}`, { created: [data.id as string] });
      return `Added, session id ${data.id}.`;
    }

    case "set_strength_exercises": {
      const [lib, modes] = await Promise.all([loadLibrary(db, userId), loadModes(db, userId)]);
      const bad = unknownIds(lib, input.exercises);
      if (bad.length) return `Unknown exercise ids: ${bad.join(", ")}. Look them up with find_exercises.`;
      const list = input.exercises.map((e: z.infer<typeof EX>) => fromInput(e, modes.restS)) as RoutineExercise[];
      const names = list.map((e) => exerciseName(lib, e.exerciseId)).join(", ");
      if (input.target === "session") {
        const s = await own(input.id);
        if (!s) return "No such strength session.";
        if (s.status === "completed") return "That workout is already done, so it can't be changed.";
        await write(db.from("strength_sessions").update({ exercises: asOwnList(list), source: "athlete" }).eq("id", s.id).eq("user_id", userId));
        done(`Changed the exercises in ${s.title} on ${formatDay(s.date)}`, { sessions: [s] });
        return `Done, for that day only: ${names}.`;
      }
      const { data: r } = await db.from("strength_routines").select("id, name, exercises").eq("id", input.id).eq("user_id", userId).is("archived_at", null).maybeSingle();
      if (!r) return "No such routine.";
      // keep notes and supersets on the exercises that stay
      const old = new Map((r.exercises as RoutineExercise[]).map((e) => [e.exerciseId, e]));
      const next = list.map((e) => ({ ...e, superset: old.get(e.exerciseId)?.superset ?? null, notes: old.get(e.exerciseId)?.notes ?? null }));
      await write(db.from("strength_routines").update({ exercises: next }).eq("id", r.id).eq("user_id", userId));
      done(`Changed the exercises in ${r.name}`, { routine: { id: r.id, exercises: r.exercises as RoutineExercise[] } });
      return `Done, for every coming ${r.name}: ${names}. Weights follow what they lift once there's history.`;
    }

    case "change_strength_program": {
      const [prog, modes] = await Promise.all([activeProgram(db, userId), loadModes(db, userId)]);
      const undo: StrengthUndo = {};
      const what: string[] = [];
      if (input.days || input.days_per_week) {
        if (!prog) return "There's no strength program. The athlete can start one under Strength.";
        const c = prog.config as ProgramConfig;
        const days = input.days ? ([...new Set(input.days as number[])] as number[]).sort((a, b) => a - b) : c.days;
        const daysPerWeek = input.days_per_week ?? Math.min(c.daysPerWeek, days.length);
        if (days.length < daysPerWeek) return `${daysPerWeek} sessions a week need at least ${daysPerWeek} available days.`;
        undo.program = { id: prog.id, config: c };
        await write(db.from("strength_programs").update({ config: { ...c, days, daysPerWeek } }).eq("id", prog.id).eq("user_id", userId));
        what.push(`strength ${daysPerWeek}× a week on ${days.map((d) => DAY_SHORT[d]).join(", ")}`);
      }
      if (input.focus && input.focus !== modes.focus) {
        undo.focus = modes.focus;
        await updatePreferences(db, userId, { training: { focus: input.focus } });
        what.push(`focus: ${FOCUS_LABEL[input.focus as Focus].label.toLowerCase()}`);
      }
      if (!what.length) return "Nothing to change.";
      await refit(db, userId, today);
      done(`Changed ${what.join("; ")}`, undo);
      return `Done: ${what.join("; ")}. Coming strength sessions were planned again${modes.running ? ", and runs were fitted around them where the focus asks for it" : ""}.`;
    }
  }
}

/** Reasons to think twice about lifting on a day. */
async function dayWarnings(ctx: ToolContext, date: string, routineId: string | null, excludeId: string | null): Promise<string[]> {
  const { db, userId } = ctx;
  const out: string[] = [];
  const [{ data: same }, modes, { data: routine }, { data: plan }] = await Promise.all([
    db.from("strength_sessions").select("id, title, status").eq("user_id", userId).eq("date", date),
    loadModes(db, userId),
    routineId ? db.from("strength_routines").select("heavy_legs").eq("id", routineId).eq("user_id", userId).maybeSingle() : Promise.resolve({ data: null }),
    db.from("training_plans").select("id").eq("user_id", userId).eq("status", "active").maybeSingle(),
  ]);
  const other = ((same ?? []) as any[]).find((s) => s.id !== excludeId && s.status !== "skipped");
  if (other) out.push(`There's already a strength session that day (${other.title}).`);
  if (modes.running && plan && modes.focus !== "strength") {
    const { data: runs } = await db.from("planned_workouts").select("date, type, title, key, status").eq("plan_id", plan.id).gte("date", date).lte("date", addDaysIso(date, 1));
    for (const w of ((runs ?? []) as any[]).filter((r) => r.status === "planned")) {
      if (w.type === "race") out.push(w.date === date ? "It's race day." : "The race is the day after.");
      else if (w.date > date && (routine as any)?.heavy_legs && (w.key || isHard(w.type as WorkoutType))) out.push(`It's a leg-heavy session the day before ${w.title}.`);
    }
  }
  return out;
}

/** Reverts strength changes, newest first. Workouts done since then are left alone. */
export async function undoStrength(db: SupabaseClient, userId: string, changes: StrengthUndo[], today: string): Promise<void> {
  const write = async (q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) throw new Error(error.message);
  };
  let program = false;
  for (const u of [...changes].reverse()) {
    if (u.created?.length) await write(db.from("strength_sessions").delete().in("id", u.created).eq("user_id", userId).neq("status", "completed"));
    for (const s of u.sessions ?? []) {
      const { data: now } = await db.from("strength_sessions").select("id, status").eq("id", s.id).eq("user_id", userId).maybeSingle();
      if (now?.status === "completed") continue;
      // the program may have put another session on the day this one goes back to
      if (s.source === "program" && s.status === "planned") await write(db.from("strength_sessions").delete().eq("user_id", userId).eq("program_id", s.program_id).eq("date", s.date).eq("source", "program").eq("status", "planned").neq("id", s.id));
      if (now) await write(db.from("strength_sessions").update(s).eq("id", s.id).eq("user_id", userId));
      else await write(db.from("strength_sessions").insert({ ...s, user_id: userId }));
    }
    if (u.routine) await write(db.from("strength_routines").update({ exercises: u.routine.exercises }).eq("id", u.routine.id).eq("user_id", userId));
    if (u.program) {
      await write(db.from("strength_programs").update({ config: u.program.config }).eq("id", u.program.id).eq("user_id", userId));
      program = true;
    }
    if (u.focus) {
      await updatePreferences(db, userId, { training: { focus: u.focus } });
      program = true;
    }
  }
  if (program) await refit(db, userId, today);
  else await syncStrengthSchedule(db, userId, today);
}
