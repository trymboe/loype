"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { todayIn } from "@/lib/dates";
import { userTimezone } from "@/lib/user-tz";
import { updatePreferences } from "@/lib/onboarding/facts";
import { refit } from "@/lib/strength/refit";
import { archiveProgram, activeProgram, createProgram, finishWorkout, syncStrengthSchedule } from "@/lib/strength/service";
import { EQUIPMENT, MUSCLES, PATTERNS, SET_KINDS, TRACKING, type ProgramConfig } from "@/lib/strength/types";

async function user() {
  const u = await getSessionUser();
  if (!u) throw new Error("Not signed in");
  return u;
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const num = (min: number, max: number) => z.number().min(min).max(max).nullable();

const SetSchema = z.object({
  kind: z.enum(SET_KINDS),
  weightKg: num(-500, 2000),
  reps: z.number().int().min(0).max(1000).nullable(),
  durationS: z.number().int().min(0).max(36_000).nullable(),
  distanceM: num(0, 100_000),
  rpe: num(1, 10),
  done: z.boolean(),
});

const ExerciseSchema = z.object({
  exerciseId: z.string().min(1).max(80),
  restS: z.number().int().min(0).max(900),
  superset: z.number().int().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  target: z
    .object({ repMin: z.number(), repMax: z.number(), weightKg: z.number().nullable(), durationS: z.number().nullable().optional(), reason: z.string().max(400).nullable().optional() })
    .nullable()
    .optional(),
  sets: z.array(SetSchema).max(50),
});

const FinishSchema = z.object({
  sessionId: z.string().uuid().nullable(),
  routineId: z.string().uuid().nullable(),
  title: z.string().max(80),
  date: DATE,
  startedAt: z.string().datetime().nullable(),
  exercises: z.array(ExerciseSchema).max(40),
  notes: z.string().max(2000).nullable(),
  rpe: num(1, 10),
});

function refresh() {
  revalidatePath("/strength", "layout");
  revalidatePath("/plan");
  revalidatePath("/");
  revalidatePath("/progress");
}

export interface FinishResult {
  error?: string;
  id?: string;
}

/** Saves a finished workout. Returns the session id; the client clears its draft and opens the summary. */
export async function finishWorkoutAction(payload: unknown): Promise<FinishResult> {
  const u = await user();
  const parsed = FinishSchema.safeParse(payload);
  if (!parsed.success) return { error: "Some numbers in the workout look wrong. Check the sets and try again." };
  try {
    const db = createAdminClient();
    const { id } = await finishWorkout(db, u.id, { ...parsed.data, finishedAt: new Date().toISOString() });
    await syncStrengthSchedule(db, u.id, todayIn(await userTimezone())).catch(() => undefined);
    refresh();
    return { id };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save the workout" };
  }
}

const ProgramSchema = z.object({
  goal: z.enum(["strength", "hypertrophy", "general", "running"]),
  daysPerWeek: z.coerce.number().int().min(1).max(5),
  days: z.array(z.coerce.number().int().min(0).max(6)).min(1),
  access: z.enum(["full_gym", "home_gym", "dumbbells", "kettlebells", "bodyweight"]),
  level: z.enum(["beginner", "intermediate", "advanced"]),
  sessionMinutes: z.coerce.number().int().min(20).max(120),
  weeks: z.coerce.number().int().min(4).max(26).nullable(),
  aroundRunning: z.boolean(),
});

export interface ProgramFormState {
  error?: string;
}

export async function createProgramAction(_: ProgramFormState, form: FormData): Promise<ProgramFormState> {
  const u = await user();
  const weeksRaw = String(form.get("weeks") ?? "");
  const parsed = ProgramSchema.safeParse({
    goal: form.get("goal"),
    daysPerWeek: form.get("days_per_week"),
    days: form.getAll("days"),
    access: form.get("access"),
    level: form.get("level"),
    sessionMinutes: form.get("session_minutes"),
    weeks: weeksRaw && weeksRaw !== "auto" ? weeksRaw : null,
    aroundRunning: form.get("around_running") === "on",
  });
  if (!parsed.success) return { error: "Pick a goal, your equipment and at least one day." };
  const p = parsed.data;
  if (p.days.length < p.daysPerWeek) return { error: `Tick at least ${p.daysPerWeek} days to lift ${p.daysPerWeek} times a week.` };
  const today = todayIn(await userTimezone());
  const cfg: ProgramConfig = { ...p, days: [...new Set(p.days)].sort(), startDate: today };
  try {
    const db = createAdminClient();
    await createProgram(db, u.id, cfg, today);
    const focus = form.get("focus");
    await updatePreferences(db, u.id, { training: { strength: true, ...(focus === "running" || focus === "balanced" || focus === "strength" ? { focus } : {}) } });
    await refit(db, u.id, today);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not create the program" };
  }
  refresh();
  redirect("/strength?program=new");
}

export async function endProgramAction() {
  const u = await user();
  const db = createAdminClient();
  const prog = await activeProgram(db, u.id);
  const today = todayIn(await userTimezone());
  if (prog) {
    await archiveProgram(db, u.id, prog.id, today, true);
    await refit(db, u.id, today);
  }
  refresh();
  redirect("/strength");
}

const RoutineSchema = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(80),
  notes: z.string().max(1000).nullable(),
  exercises: z
    .array(
      z.object({
        exerciseId: z.string().min(1).max(80),
        sets: z.number().int().min(1).max(20),
        repMin: z.number().int().min(1).max(100),
        repMax: z.number().int().min(1).max(100),
        durationS: z.number().int().min(0).max(3600).nullable().optional(),
        restS: z.number().int().min(0).max(900),
        weightKg: z.number().min(0).max(2000).nullable().optional(),
        superset: z.number().int().nullable().optional(),
        notes: z.string().max(500).nullable().optional(),
      }),
    )
    .min(1)
    .max(40),
});

export async function saveRoutineAction(payload: unknown): Promise<{ error?: string; id?: string }> {
  const u = await user();
  const parsed = RoutineSchema.safeParse(payload);
  if (!parsed.success) return { error: "Give the routine a name and at least one exercise." };
  const r = parsed.data;
  const exercises = r.exercises.map((e) => ({ ...e, repMax: Math.max(e.repMin, e.repMax) }));
  const db = createAdminClient();
  if (r.id) {
    const { error } = await db.from("strength_routines").update({ name: r.name, notes: r.notes, exercises }).eq("id", r.id).eq("user_id", u.id);
    if (error) return { error: error.message };
    refresh();
    return { id: r.id };
  }
  const { count } = await db.from("strength_routines").select("id", { count: "exact", head: true }).eq("user_id", u.id).is("program_id", null);
  const { data, error } = await db
    .from("strength_routines")
    .insert({ user_id: u.id, name: r.name, notes: r.notes, exercises, position: 100 + (count ?? 0) })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "Could not save the routine" };
  refresh();
  return { id: data.id };
}

export async function deleteRoutineAction(form: FormData) {
  const u = await user();
  const id = z.string().uuid().parse(form.get("id"));
  await createAdminClient().from("strength_routines").update({ archived_at: new Date().toISOString() }).eq("id", id).eq("user_id", u.id).is("program_id", null);
  refresh();
  redirect("/strength");
}

/** Saves a logged workout's exercises as a new routine. */
export async function saveAsRoutineAction(form: FormData) {
  const u = await user();
  const id = z.string().uuid().parse(form.get("id"));
  const db = createAdminClient();
  const { data: s } = await db.from("strength_sessions").select("title, exercises").eq("id", id).eq("user_id", u.id).maybeSingle();
  if (!s) throw new Error("Workout not found");
  const exercises = (s.exercises as { exerciseId: string; restS: number; sets: { kind: string; reps: number | null; durationS: number | null }[] }[]).map((e) => {
    const work = e.sets.filter((x) => x.kind !== "warmup");
    const reps = work.map((x) => x.reps ?? 0).filter((n) => n > 0);
    return {
      exerciseId: e.exerciseId,
      sets: Math.max(1, work.length),
      repMin: reps.length ? Math.min(...reps) : 8,
      repMax: reps.length ? Math.max(...reps) : 12,
      durationS: work.find((x) => x.durationS)?.durationS ?? null,
      restS: e.restS,
    };
  });
  const { data } = await db.from("strength_routines").insert({ user_id: u.id, name: s.title, exercises, position: 200 }).select("id").single();
  refresh();
  redirect(data ? `/strength/routines/${data.id}` : "/strength");
}

const CustomSchema = z.object({
  name: z.string().trim().min(1).max(80),
  equipment: z.enum(EQUIPMENT),
  tracking: z.enum(TRACKING),
  pattern: z.enum(PATTERNS),
  primary: z.array(z.enum(MUSCLES)).min(1),
  secondary: z.array(z.enum(MUSCLES)),
  unilateral: z.boolean(),
  cue: z.string().max(300).nullable(),
});

export interface CustomFormState {
  error?: string;
}

export async function createCustomExerciseAction(_: CustomFormState, form: FormData): Promise<CustomFormState> {
  const u = await user();
  const parsed = CustomSchema.safeParse({
    name: form.get("name"),
    equipment: form.get("equipment"),
    tracking: form.get("tracking"),
    pattern: form.get("pattern"),
    primary: form.getAll("primary"),
    secondary: form.getAll("secondary").filter((m) => !form.getAll("primary").includes(m)),
    unilateral: form.get("unilateral") === "on",
    cue: String(form.get("cue") ?? "").trim() || null,
  });
  if (!parsed.success) return { error: "Give it a name and at least one main muscle." };
  const p = parsed.data;
  const { data, error } = await createAdminClient()
    .from("custom_exercises")
    .insert({
      user_id: u.id,
      name: p.name,
      equipment: p.equipment,
      tracking: p.tracking,
      pattern: p.pattern,
      primary_muscles: p.primary,
      secondary_muscles: p.secondary,
      unilateral: p.unilateral,
      cue: p.cue,
    })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "Could not save the exercise" };
  revalidatePath("/strength", "layout");
  redirect(`/strength/exercises/${data.id}`);
}

export async function archiveCustomExerciseAction(form: FormData) {
  const u = await user();
  const id = z.string().uuid().parse(form.get("id"));
  await createAdminClient().from("custom_exercises").update({ archived_at: new Date().toISOString() }).eq("id", id).eq("user_id", u.id);
  revalidatePath("/strength", "layout");
  redirect("/strength/exercises");
}

/** Move, skip, unskip or delete a strength session. Moving or skipping makes it yours: the scheduler leaves it alone. */
export async function editSessionAction(form: FormData) {
  const u = await user();
  const id = z.string().uuid().parse(form.get("id"));
  const op = z.enum(["move", "skip", "unskip", "delete"]).parse(form.get("op"));
  const db = createAdminClient();
  if (op === "delete") {
    await db.from("strength_sessions").delete().eq("id", id).eq("user_id", u.id);
    refresh();
    redirect("/strength");
  }
  const patch: Record<string, unknown> =
    op === "move" ? { date: DATE.parse(form.get("date")), source: "athlete" } : op === "skip" ? { status: "skipped", source: "athlete" } : { status: "planned" };
  await db.from("strength_sessions").update(patch).eq("id", id).eq("user_id", u.id).neq("status", "completed");
  if (op === "skip") await syncStrengthSchedule(db, u.id, todayIn(await userTimezone())).catch(() => undefined);
  refresh();
}

/** Puts a routine (or an empty workout) on a day of the plan. */
export async function planRoutineAction(form: FormData) {
  const u = await user();
  const routineId = z.string().uuid().parse(form.get("routine"));
  const date = DATE.parse(form.get("date"));
  const db = createAdminClient();
  const { data: r } = await db.from("strength_routines").select("name").eq("id", routineId).eq("user_id", u.id).maybeSingle();
  if (!r) throw new Error("Routine not found");
  await db.from("strength_sessions").insert({ user_id: u.id, routine_id: routineId, date, title: r.name, status: "planned", source: "athlete" });
  refresh();
  redirect("/plan");
}

const ModesSchema = z.object({ running: z.boolean(), strength: z.boolean(), focus: z.enum(["running", "balanced", "strength"]), unit: z.enum(["kg", "lb"]), restS: z.coerce.number().int().min(15).max(600) });

export interface ModesState {
  error?: string;
  saved?: boolean;
}

export async function saveModesAction(_: ModesState, form: FormData): Promise<ModesState> {
  const u = await user();
  const parsed = ModesSchema.safeParse({ running: form.get("running") === "on", strength: form.get("strength") === "on", focus: form.get("focus") ?? "balanced", unit: form.get("unit"), restS: form.get("rest_s") });
  if (!parsed.success) return { error: "Check the rest time (15–600 seconds)." };
  if (!parsed.data.running && !parsed.data.strength) return { error: "Keep at least one kind of training on." };
  const db = createAdminClient();
  await updatePreferences(db, u.id, { training: parsed.data });
  // a new focus changes who gives way
  await refit(db, u.id, todayIn(await userTimezone()));
  revalidatePath("/", "layout");
  return { saved: true };
}
