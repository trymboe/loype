/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { Encoder, Profile } from "@garmin/fitsdk";
import { addDaysIso } from "@/lib/dates";
import { parseFitActivity } from "@/lib/fit/parse";
import { runSyncTick, startHistoricalImport, type GarminLike } from "@/lib/ingest/engine";
import { MemoryIngestRepo } from "@/lib/ingest/memory-repo";
import { strengthTrimp, trimpFromAverage } from "@/lib/analytics/fitness/scoring";
import { chooseLongRunDay, pickQualityDays, spreadDays } from "@/lib/planning/generator";
import { buildWeekRecap, snapshotFromModel, type RecapLift } from "@/lib/recap/build";
import { runTool, TOOL_STATUS, TOOLS, type ToolContext } from "@/lib/coach/tools";
import { undoStrength } from "@/lib/coach/strength-tools";
import { makeLibrary } from "@/lib/strength/library";
import { liftAround, liftPattern } from "@/lib/strength/lift-days";
import { finishWorkout, sessionPlan } from "@/lib/strength/service";
import { importWatchStrength, recordingFrom, type WatchRecording } from "@/lib/strength/watch";
import { exerciseForSet, matchWorkout, workoutFromSets } from "@/lib/strength/watch-match";
import type { LiftAround } from "@/lib/planning/types";
import { FakeDb } from "./fake-db";

const U = "00000000-0000-4000-8000-000000000001";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const gap = (a: number, b: number) => Math.min(Math.abs(a - b), 7 - Math.abs(a - b));
const ALL = [0, 1, 2, 3, 4, 5, 6];

/* ---------- runs make room for lifting ---------- */

describe("runs make room for lifting", () => {
  const firm: LiftAround = { days: [0, 2, 4], legs: 1, firm: true };

  it("spreads lifting over the week, away from the long run and the day before it", () => {
    expect(liftPattern({ days: ALL, daysPerWeek: 3 }, 6)).toHaveLength(3);
    for (const long of [5, 6]) {
      const p = liftPattern({ days: ALL, daysPerWeek: 2 }, long);
      expect(p).not.toContain(long);
      expect(p).not.toContain((long + 6) % 7);
      expect(gap(p[0], p[1])).toBeGreaterThanOrEqual(2);
    }
    expect(liftPattern({ days: [1, 4], daysPerWeek: 2 }, 6)).toEqual([1, 4]);
  });

  it("strength first: the long run and hard runs avoid the lifting days when the week has room", () => {
    const long = chooseLongRunDay(ALL, 3, 1, null, firm);
    const days = spreadDays(ALL, 3, long, firm);
    expect(firm.days).not.toContain(long);
    expect(days.filter((d) => firm.days.includes(d)).length).toBeLessThan(3);
    expect(days).toContain(long);
  });

  it("changes nothing without lifting", () => {
    for (const n of [2, 3, 4, 5]) {
      const d = chooseLongRunDay(ALL, n, 1);
      expect(chooseLongRunDay(ALL, n, 1, null, null)).toBe(d);
      expect(spreadDays(ALL, n, d, null)).toEqual(spreadDays(ALL, n, d));
      expect(pickQualityDays(spreadDays(ALL, n, d), d, 1, null)).toEqual(pickQualityDays(spreadDays(ALL, n, d), d, 1));
    }
  });

  it("never brings runs closer together, in any focus", () => {
    const minGap = (ds: number[]) => Math.min(...ds.flatMap((a, i) => ds.slice(i + 1).map((b) => gap(a, b))));
    for (const n of [2, 3, 4]) for (const long of ALL) for (const f of [true, false]) expect(minGap(spreadDays(ALL, n, long, { ...firm, firm: f }))).toBeGreaterThanOrEqual(minGap(spreadDays(ALL, n, long)));
  });

  it("is off when running comes first, when a kind of training is off, or when the program ignores runs", async () => {
    const db = (training: any, cfg: any = {}) =>
      new FakeDb({
        athlete_profile: [{ id: "p", user_id: U, preferences: { training } }],
        strength_programs: [{ id: "g", user_id: U, status: "active", config: { days: ALL, daysPerWeek: 2, ...cfg } }],
        strength_routines: [{ id: "r", user_id: U, program_id: "g", heavy_legs: true, archived_at: null }],
      }) as any;
    expect(await liftAround(db({ focus: "running" }), U, 6)).toBeNull();
    expect(await liftAround(db({ focus: "strength", running: false }), U, 6)).toBeNull();
    expect(await liftAround(db({ focus: "running", strength: false }), U, 6)).toBeNull();
    expect(await liftAround(db({ focus: "strength" }, { aroundRunning: false }), U, 6)).toBeNull();
    expect((await liftAround(db({ focus: "strength" }), U, 6))?.firm).toBe(true);
    expect((await liftAround(db({}), U, 6))?.firm).toBe(false);
  });
});

/* ---------- watch ---------- */

const START = "2026-12-21T17:00:00.000Z";
const at = (min: number) => new Date(Date.parse(START) + min * 60_000).toISOString();

function strengthFit(start = new Date(START)): Uint8Array {
  const enc = new Encoder();
  const put = (num: number, m: Record<string, unknown>) => enc.onMesg(num as any, m as any);
  const ts = (s: number) => new Date(start.getTime() + s * 1000);
  put(Profile.MesgNum.FILE_ID, { manufacturer: "development", product: 0, type: "activity", timeCreated: start, serialNumber: 1 });
  for (let t = 0; t <= 3000; t += 60) put(Profile.MesgNum.RECORD, { timestamp: ts(t), heartRate: 110 + (t % 120 ? 10 : 0) });
  put(Profile.MesgNum.SET, { timestamp: ts(60), startTime: ts(20), duration: 40, setType: "active", repetitions: 8, weight: 60, category: [0], categorySubtype: [1], messageIndex: 0 });
  put(Profile.MesgNum.SET, { timestamp: ts(180), startTime: ts(60), duration: 120, setType: "rest", messageIndex: 1 });
  put(Profile.MesgNum.SET, { timestamp: ts(220), startTime: ts(180), duration: 40, setType: "active", repetitions: 10, category: [65534], messageIndex: 2 });
  put(Profile.MesgNum.SESSION, { timestamp: ts(3000), startTime: start, sport: "training", subSport: "strengthTraining", totalElapsedTime: 3000, totalTimerTime: 2900, avgHeartRate: 115, maxHeartRate: 150, totalCalories: 320, event: "session", eventType: "stop" });
  put(Profile.MesgNum.ACTIVITY, { timestamp: ts(3000), numSessions: 1, type: "manual", event: "activity", eventType: "stop", totalTimerTime: 2900 });
  return enc.close();
}

const rec = (over: Partial<WatchRecording> = {}): WatchRecording => ({ rawId: uuid(900), name: "Strength", date: "2026-12-21", startedAt: START, finishedAt: at(50), durationS: 2900, avgHr: 115, maxHr: 150, calories: 320, sets: [], ...over });
const bench = (n = 3) => [{ exerciseId: "barbell-bench-press", restS: 120, sets: Array.from({ length: n }, () => ({ kind: "working" as const, weightKg: 80, reps: 5, durationS: null, distanceM: null, rpe: null, done: true })) }];
const finish = (over: any = {}) => ({ sessionId: null, routineId: null, title: "Push", date: "2026-12-21", startedAt: at(1), finishedAt: at(52), exercises: bench(), notes: null, rpe: 7, ...over });
const sessions = (db: FakeDb) => db.rows("strength_sessions");

describe("strength workouts from the watch", () => {
  it("reads heart rate, calories and sets from the file", () => {
    const a = parseFitActivity(strengthFit());
    expect(a.sport).toBe("training");
    expect(a.subSport).toBe("strengthTraining");
    expect(a.sets).toEqual([
      { category: "benchPress", name: "barbellBenchPress", reps: 8, weightKg: 60, durationS: 40 },
      { category: null, name: null, reps: 10, weightKg: null, durationS: 40 },
    ]);
    const w = recordingFrom({ id: "r", name: "Gym" }, a, "2026-12-21");
    expect(w).toMatchObject({ durationS: 2900, avgHr: 115, maxHr: 150, calories: 320, finishedAt: at(50) });
  });

  it("names exercises only when it's clear, and every mapped id exists", () => {
    const lib = makeLibrary();
    expect(exerciseForSet({ category: "squat", name: null, weightKg: 100 })).toBe("barbell-back-squat");
    expect(exerciseForSet({ category: "squat", name: null, weightKg: null })).toBe("bodyweight-squat");
    expect(exerciseForSet({ category: "squat", name: "sumoSquatSlideIn", weightKg: null })).toBeNull();
    expect(exerciseForSet({ category: null, name: null, weightKg: 20 })).toBeNull();
    const types = Profile.types as any;
    for (const c of Object.values(types.exerciseCategory) as string[])
      for (const name of [null, ...Object.values((types[`${c}ExerciseName`] ?? {}) as Record<string, string>)])
        for (const weightKg of [null, 20]) {
          const id = exerciseForSet({ category: c, name, weightKg });
          if (id) expect(lib.get(id), id).toBeTruthy();
        }
    const set = { category: "curl", name: null, reps: 10, weightKg: 12, durationS: 30 };
    expect(workoutFromSets(lib, [set, set, { ...set, category: null }])).toMatchObject({ unnamed: 1, exercises: [{ exerciseId: "dumbbell-curl", sets: [{ reps: 10 }, { reps: 10 }] }] });
  });

  it("matches by time: overlapping, or logged soon after", () => {
    const iv = (a: number, b: number) => ({ start: Date.parse(at(a)), end: Date.parse(at(b)) });
    expect(matchWorkout(iv(0, 50), [iv(3, 55)])).toBeTruthy();
    expect(matchWorkout(iv(0, 50), [iv(70, 75)])).toBeTruthy();
    expect(matchWorkout(iv(0, 50), [iv(300, 340)])).toBeNull();
    expect(matchWorkout(iv(0, 50), [iv(-90, -40)])).toBeNull();
  });

  it("log first, watch second: one workout with both", async () => {
    const db = new FakeDb();
    await finishWorkout(db as any, U, finish());
    expect(await importWatchStrength(db as any, U, rec())).toBe("processed");
    expect(sessions(db)).toHaveLength(1);
    expect(sessions(db)[0]).toMatchObject({ title: "Push", set_count: 3, avg_hr: 115, calories: 320, watch_only: false, rpe: 7 });
    expect(db.rows("strength_sets")).toHaveLength(3);
  });

  it("watch first, log second: one workout with both, and the log's sets win", async () => {
    const db = new FakeDb();
    await importWatchStrength(db as any, U, rec({ sets: [{ category: "squat", name: null, reps: 8, weightKg: 60, durationS: 30 }] }));
    expect(sessions(db)[0]).toMatchObject({ watch_only: true, set_count: 1 });
    await finishWorkout(db as any, U, finish());
    expect(sessions(db)).toHaveLength(1);
    expect(sessions(db)[0]).toMatchObject({ title: "Push", set_count: 3, avg_hr: 115, watch_only: false });
    expect(db.rows("strength_sets").every((s) => s.exercise_id === "barbell-bench-press")).toBe(true);
  });

  it("a planned session done with only the watch is completed, and its sets can be added later", async () => {
    const planned = { id: uuid(1), user_id: U, date: "2026-12-21", title: "Lower body", status: "planned", source: "program", program_id: "g", routine_id: "r", exercises: [] };
    const db = new FakeDb({ strength_sessions: [planned], strength_routines: [{ id: "r", user_id: U, exercises: [{ exerciseId: "barbell-back-squat", sets: 3, repMin: 5, repMax: 8, restS: 120 }] }] });
    await importWatchStrength(db as any, U, rec());
    expect(sessions(db)).toHaveLength(1);
    expect(sessions(db)[0]).toMatchObject({ status: "completed", source: "athlete", title: "Lower body", watch_only: true, set_count: 0, duration_s: 2900 });
    expect((await sessionPlan(db as any, U, sessions(db)[0])).exercises[0].exerciseId).toBe("barbell-back-squat");
    // the evening after
    await finishWorkout(db as any, U, finish({ sessionId: uuid(1), title: "Lower body", startedAt: at(200), finishedAt: at(203) }));
    expect(sessions(db)[0]).toMatchObject({ set_count: 3, watch_only: false, started_at: START, duration_s: 2900, avg_hr: 115 });
  });

  it("a planned session from another day logged while the watch ran takes over the recording", async () => {
    const db = new FakeDb({ strength_sessions: [{ id: uuid(1), user_id: U, date: "2026-12-23", title: "Upper", status: "planned", source: "program", program_id: "g", exercises: [] }] });
    await importWatchStrength(db as any, U, rec());
    expect(sessions(db)).toHaveLength(2);
    await finishWorkout(db as any, U, finish({ sessionId: uuid(1), title: "Upper" }));
    expect(sessions(db)).toHaveLength(1);
    expect(sessions(db)[0]).toMatchObject({ id: uuid(1), avg_hr: 115, watch_source_id: uuid(900), date: "2026-12-21" });
  });

  it("the same recording from a second provider is not imported twice, and importing again changes nothing", async () => {
    const db = new FakeDb();
    await importWatchStrength(db as any, U, rec());
    expect(await importWatchStrength(db as any, U, rec({ rawId: uuid(901), startedAt: at(0.5) }))).toBe("duplicate");
    expect(await importWatchStrength(db as any, U, rec())).toBe("processed");
    expect(sessions(db)).toHaveLength(1);
  });

  it("the sync sends strength to the strength log, runs to the runs, and picks up earlier skipped ones", async () => {
    const start = new Date(START);
    const g: GarminLike = {
      listActivities: async ({ start: s }) => (s ? [] : [{ activityId: 1, activityName: "Strength", startTimeGMT: START.slice(0, 19).replace("T", " "), activityType: { typeKey: "strength_training" } }]) as any,
      downloadOriginalFit: async () => ({ bytes: strengthFit(start), filename: "1.fit" }),
    };
    const repo = new MemoryIngestRepo();
    repo.raws.push({ id: "old", externalId: "1", activityType: "strength_training", startTime: start, name: "Strength", status: "skipped_type", attempts: 0, filePath: null, syncJobId: null, nextAttemptAt: new Date(0), raw: {} });
    await startHistoricalImport(repo, "2026-12-01", new Date("2026-12-22T00:00:00Z"));
    const out = await runSyncTick({ repo, garmin: g, now: () => new Date("2026-12-22T00:00:00Z"), deadline: Date.now() + 10_000 });
    expect(out.done).toBe(true);
    expect(repo.activities).toHaveLength(0);
    expect(repo.strength).toHaveLength(1);
    expect(repo.raws[0].status).toBe("processed");
  });

  it("load uses heart rate or how hard it felt, whichever is higher", () => {
    const p = { maxHr: { value: 190 }, restHr: { value: 50 }, trimpK: { a: 0.64, b: 1.92 } } as any;
    const hr = trimpFromAverage(3600, 110, p)!;
    expect(strengthTrimp({ durationS: 3600, avgHr: 110 }, p)).toBe(hr);
    expect(strengthTrimp({ durationS: 3600, avgHr: 110, rpe: 9 }, p)!).toBeGreaterThan(hr);
    expect(strengthTrimp({ durationS: 3600, avgHr: 170, rpe: 2 }, p)!).toBe(trimpFromAverage(3600, 170, p));
    expect(strengthTrimp({ durationS: 3600, avgHr: null }, p)).toBeNull();
  });
});

/* ---------- recap ---------- */

describe("weekly recap with strength", () => {
  const W = "2026-12-14";
  const lift = (n: number, status = "completed", over: Partial<RecapLift> = {}): RecapLift => ({ date: addDaysIso(W, n), title: `Lift ${n}`, status, planned: true, sets: status === "completed" ? 15 : 0, volumeKg: 5000, minutes: 50, ...over });
  const run = (n: number, status = "completed") => ({ date: addDaysIso(W, n), type: "easy", title: "Easy run", status, key: false, durationS: 2400, actualS: 2400 });
  const base = { weekStart: W, planWeeks: null, current: snapshotFromModel(null, null, null), previous: null, comparedWith: null };
  const both = { running: true, strength: true };

  it("counts both kinds in one headline", () => {
    const r = buildWeekRecap({ ...base, runs: [{ date: W, movingS: 2400, distanceM: 7000 }], workouts: [run(0), run(2, "missed")], lifts: [lift(1), lift(3), lift(-7)], records: ["Back squat", "Back squat"], modes: both });
    expect(r.headline).toBe("3 of 4 planned sessions done");
    expect(r.points).toEqual(["1 of 2 runs", "2 of 2 strength sessions"]);
    expect(r.strength).toMatchObject({ sessions: 2, sets: 30, records: ["Back squat"], typical: { sessions: 0.3 } });
  });

  it("works with lifting only, and a week of lifting is not a week off", () => {
    const only = { running: false, strength: true };
    expect(buildWeekRecap({ ...base, runs: [], workouts: [], lifts: [lift(1), lift(3)], modes: only }).headline).toBe("All 2 planned strength sessions done");
    expect(buildWeekRecap({ ...base, runs: [], workouts: [], lifts: [lift(1, "completed", { planned: false })], modes: only }).headline).toBe("1 strength session");
    expect(buildWeekRecap({ ...base, runs: [], workouts: [], lifts: [lift(-7)], modes: both }).headline).toBe("A week off");
  });

  it("is unchanged for running only", () => {
    const r = buildWeekRecap({ ...base, runs: [{ date: W, movingS: 2400, distanceM: 7000 }], workouts: [run(0)] });
    expect(r.headline).toBe("The planned run is done");
    expect(r.strength).toBeNull();
  });
});

/* ---------- coach ---------- */

describe("coach changes strength training", () => {
  const today = "2026-12-21";
  const squat = { exerciseId: "barbell-back-squat", sets: 3, repMin: 5, repMax: 8, restS: 120 };
  const input = (id: string, over: any = {}) => ({ exercise_id: id, sets: 3, rep_min: 8, rep_max: 10, seconds: null, weight_kg: null, rest_s: null, ...over });
  const seed = () =>
    new FakeDb({
      athlete_profile: [{ user_id: U, preferences: {} }],
      strength_routines: [{ id: uuid(20), user_id: U, program_id: null, name: "Legs", exercises: [squat], heavy_legs: true, archived_at: null, position: 0 }],
      strength_sessions: [
        { id: uuid(1), user_id: U, program_id: null, date: "2026-12-22", title: "Legs", status: "planned", source: "athlete", modifier: "normal", routine_id: uuid(20), exercises: [], note: null },
        { id: uuid(2), user_id: U, program_id: null, date: "2026-12-20", title: "Legs", status: "completed", source: "athlete", modifier: "normal", routine_id: uuid(20), exercises: [], note: null },
      ],
      training_plans: [{ id: "plan", user_id: U, status: "active", config: {} }],
      planned_workouts: [{ id: uuid(50), plan_id: "plan", date: "2026-12-24", type: "threshold", title: "Threshold", key: true, status: "planned" }],
    });
  const setup = () => {
    const db = seed();
    const before = structuredClone(db.tables);
    const ctx: ToolContext = { db: db as any, userId: U, today, actions: [] };
    const call = (name: string, i: any) => runTool(name, i, ctx);
    const undo = () => undoStrength(db as any, U, ctx.actions.map((a) => a.strength!), today);
    const s1 = () => db.rows("strength_sessions").find((s) => s.id === uuid(1));
    return { db, before, ctx, call, undo, s1 };
  };

  it("has a status line for every tool", () => {
    for (const t of TOOLS) expect(TOOL_STATUS[t.name as keyof typeof TOOL_STATUS]).toBeTruthy();
  });

  it("shows sessions, routines and exercises with ids", async () => {
    const { call } = setup();
    const out = await call("get_strength_plan", { from: "2026-12-20", to: "2026-12-30" });
    for (const x of [uuid(1), uuid(20), "barbell-back-squat", "Focus: balanced"]) expect(out).toContain(x);
    expect(await call("find_exercises", { query: "keg", body_part: null, equipment: "keg" })).toContain("keg-carry");
  });

  it("warns before a leg day in front of a hard run, moves when confirmed, and undoes it", async () => {
    const { call, undo, s1, ctx } = setup();
    const move = { session_id: uuid(1), action: "move", date: "2026-12-23", confirmed: false };
    expect(await call("edit_strength_session", move)).toMatch(/leg-heavy session the day before Threshold/);
    expect(s1()!.date).toBe("2026-12-22");
    await call("edit_strength_session", { ...move, confirmed: true });
    expect(s1()!.date).toBe("2026-12-23");
    expect(ctx.actions[0].kind).toBe("strength");
    await undo();
    expect(s1()!.date).toBe("2026-12-22");
  });

  it("swaps exercises for one day without touching the routine, with a chosen weight", async () => {
    const { call, undo, s1, db } = setup();
    await call("set_strength_exercises", { target: "session", id: uuid(1), exercises: [input("leg-press", { weight_kg: 120 })] });
    const plan = await sessionPlan(db as any, U, s1());
    expect(plan.exercises).toMatchObject([{ exerciseId: "leg-press", weightKg: 120, pinWeight: true, sets: 3 }]);
    expect(db.rows("strength_routines")[0].exercises).toEqual([squat]);
    await undo();
    expect((await sessionPlan(db as any, U, s1())).exercises).toEqual([squat]);
  });

  it("changes a routine, adds and removes sessions, changes focus, and one undo restores it all", async () => {
    const { call, undo, db, before, ctx } = setup();
    await call("set_strength_exercises", { target: "routine", id: uuid(20), exercises: [input("goblet-squat")] });
    await call("add_strength_session", { date: "2026-12-26", title: "Arms", routine_id: null, exercises: [input("barbell-curl")], confirmed: false });
    await call("edit_strength_session", { session_id: uuid(1), action: "remove", date: null, confirmed: false });
    await call("change_strength_program", { days: null, days_per_week: null, focus: "strength" });
    expect(ctx.actions).toHaveLength(4);
    expect(db.rows("athlete_profile")[0].preferences.training.focus).toBe("strength");
    await undo();
    expect(db.rows("strength_routines")).toEqual(before.strength_routines);
    expect([...db.rows("strength_sessions")].sort((a, b) => a.id.localeCompare(b.id))).toMatchObject(before.strength_sessions);
    expect(db.rows("athlete_profile")[0].preferences.training.focus).toBe("balanced");
  });

  it("refuses finished workouts, unknown exercises, other people's sessions and past days", async () => {
    const { call, ctx, db } = setup();
    expect(await call("edit_strength_session", { session_id: uuid(2), action: "skip", date: null, confirmed: true })).toMatch(/already done/);
    expect(await call("set_strength_exercises", { target: "session", id: uuid(1), exercises: [input("made-up")] })).toMatch(/Unknown exercise/);
    expect(await call("add_strength_session", { date: "2026-12-01", title: "X", routine_id: uuid(20), exercises: null, confirmed: true })).toMatch(/passed/);
    db.rows("strength_sessions")[0].user_id = uuid(99);
    expect(await call("edit_strength_session", { session_id: uuid(1), action: "skip", date: null, confirmed: true })).toMatch(/No such/);
    expect(ctx.actions).toHaveLength(0);
  });
});
