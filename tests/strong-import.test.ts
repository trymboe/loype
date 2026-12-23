import { describe, expect, it, vi } from "vitest";
import { FakeDb } from "./fake-db";
import { makeLibrary } from "@/lib/strength/library";
import { draftExercise, matchExercises, parseDuration, parseStrong, strongExercises, toWorkout, zonedToUtc, type StrongStats } from "@/lib/strength/strong-import";

vi.mock("server-only", () => ({}));

const CLASSIC = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
2024-01-08 17:30:00,"Push",1h 5m,"Bench Press (Barbell)",W,40.0,8.0,0,0.0,"2 s pause, felt ""easy""","Good day",
2024-01-08 17:30:00,"Push",1h 5m,"Bench Press (Barbell)",Rest Timer,0,0.0,0,150.0,,,
2024-01-08 17:30:00,"Push",1h 5m,"Bench Press (Barbell)",1,80.0,5.0,0,0.0,,,8
2024-01-08 17:30:00,"Push",1h 5m,"Bench Press (Barbell)",D,60.0,9.0,0,0.0,,,
2024-01-08 17:30:00,"Push",1h 5m,"Push Up",F,0.0,20.0,0,0.0,,,
2024-01-08 17:30:00,"Push",1h 5m,"Press Thing 3000",1,12.5,12.0,0,0.0,,,
2024-07-10 07:00:00,"Early",142h 26m,"Bench Press (Barbell)",1,82.5,5.0,0,0.0,,,
2024-07-10 07:00:00,"Early",142h 26m,"Plank",1,0.0,0.0,0,60.0,,,
2024-07-10 07:00:00,"Early",142h 26m,"Plank",2,0.0,0.0,0,0.0,,,
`;

const NEWER = `"Workout #";"Date";"Workout Name";"Duration (sec)";"Exercise Name";"Set Order";"Weight (lbs)";"Reps";"RPE";"Distance (meters)";"Seconds";"Notes";"Workout Notes"\r
"1";"2025-03-01 09:00:00";"Legs";"3600";"Squat (Barbell)";"1";"225";"5";"";"";"0";"";""\r
"1";"2025-03-01 09:00:00";"Legs";"3600";"Rowing (Machine)";"1";"0";"0";"";"2000";"480";"";""\r
`;

const stat = (name: string, over: Partial<StrongStats> = {}): StrongStats => ({ name, sets: 1, workouts: 1, weighted: true, reps: true, timed: false, distance: false, ...over });
const lib = makeLibrary();
const matchOf = (name: string, over: Partial<StrongStats> = {}) => matchExercises(lib, [stat(name, over)])[0].id;

describe("reading a Strong export", () => {
  it("reads the older comma format, without rest timers and empty sets", () => {
    const f = parseStrong(CLASSIC);
    expect(f.unit).toBeNull();
    expect(f.workouts).toHaveLength(2);
    const [push, early] = f.workouts;
    expect(push).toMatchObject({ start: "2024-01-08T17:30:00", name: "Push", durationS: 3900, notes: "Good day" });
    expect(push.exercises[0].sets.map((s) => s.kind)).toEqual(["warmup", "working", "drop"]);
    expect(push.exercises[0]).toMatchObject({ restS: 150, notes: '2 s pause, felt "easy"' });
    expect(push.exercises[1].sets[0]).toMatchObject({ kind: "failure", reps: 20 });
    expect(early.exercises[1].sets).toHaveLength(1);
  });

  it("reads the newer semicolon format with units in the header", () => {
    const f = parseStrong(NEWER);
    expect(f.unit).toBe("lb");
    const ids = Object.fromEntries(matchExercises(lib, strongExercises(f)).map((m) => [m.name, m.id!]));
    const w = toWorkout(lib, f.workouts[0], ids, { unit: "lb", tz: "Europe/Oslo" });
    expect(w.exercises[0]).toMatchObject({ exerciseId: "barbell-back-squat" });
    expect(w.exercises[0].sets[0].weightKg).toBeCloseTo(102.058, 2);
    expect(w.exercises[1].sets[0]).toMatchObject({ distanceM: 2000, durationS: 480 });
  });

  it("reads units given on each row and decimal commas", () => {
    const f = parseStrong('Date;Workout Name;Exercise Name;Set Order;Weight;Weight Unit;Reps\n2025-01-01 10:00:00;A;Squat (Barbell);1;"102,5";kg;5\n');
    expect(f.unit).toBe("kg");
    expect(f.workouts[0].exercises[0].sets[0].weight).toBe(102.5);
  });

  it("refuses other files", () => {
    expect(() => parseStrong("a,b\n1,2")).toThrow(/Strong/);
  });

  it("reads durations and local times", () => {
    expect([parseDuration("1h 5m"), parseDuration("49s"), parseDuration("3600"), parseDuration("")]).toEqual([3900, 49, 3600, null]);
    expect(zonedToUtc("2024-01-08T17:30:00", "Europe/Oslo").toISOString()).toBe("2024-01-08T16:30:00.000Z");
    expect(zonedToUtc("2024-07-10T07:00:00", "Europe/Oslo").toISOString()).toBe("2024-07-10T05:00:00.000Z");
    // the night the clocks go forward and back
    expect(zonedToUtc("2024-03-31T03:30:00", "Europe/Oslo").toISOString()).toBe("2024-03-31T01:30:00.000Z");
    expect(zonedToUtc("2024-10-27T12:00:00", "Europe/Oslo").toISOString()).toBe("2024-10-27T11:00:00.000Z");
  });
});

describe("matching exercises", () => {
  it("keeps equipment apart", () => {
    expect(matchOf("Bench Press (Barbell)")).toBe("barbell-bench-press");
    expect(matchOf("Bench Press (Dumbbell)")).toBe("dumbbell-bench-press");
    expect(matchOf("Bench Press (Smith Machine)")).toBe("smith-bench-press");
    expect(matchOf("Bench Press (Cable)")).toBeNull();
    expect(matchOf("Lateral Raise (Cable)")).toBe("cable-lateral-raise");
    expect(matchOf("Romanian Deadlift (Barbell)")).toBe("romanian-deadlift");
  });

  it("never picks an exercise that would lose weights or reps", () => {
    expect(matchOf("Chest Fly (Band)", { weighted: false })).toBe("band-chest-fly");
    expect(matchOf("Chest Fly (Band)")).toBeNull();
    expect(draftExercise(stat("Chest Fly (Band)"))).toMatchObject({ equipment: "band", tracking: "weight_reps", primary: ["chest"] });
  });

  it("only maps to exercises that exist", async () => {
    const src = (await import("node:fs")).readFileSync("src/lib/strength/strong-import.ts", "utf8");
    const maps = src.slice(src.indexOf("const KNOWN"), src.indexOf("const EQUIPMENT_WORDS"));
    const ids = [...maps.matchAll(/: "([a-z0-9-]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(80);
    expect(ids.filter((id) => !lib.get(id))).toEqual([]);
  });

  it("uses the match from an earlier import and marks guesses", () => {
    expect(matchExercises(lib, [stat("Chest Fly")])[0]).toMatchObject({ id: "pec-deck", sure: false });
    expect(matchExercises(lib, [stat("Chest Fly")], { "Chest Fly": "cable-fly" })[0]).toMatchObject({ id: "cable-fly", sure: true });
  });

  it("guesses muscles and tracking for the rest", () => {
    expect(draftExercise(stat("Strict Seated Hammer Curl"))).toMatchObject({ equipment: "dumbbell", pattern: "biceps", primary: ["biceps", "forearms"] });
    expect(draftExercise(stat("Slow Eccentric Chin Up", { weighted: false }))).toMatchObject({ tracking: "bodyweight", primary: ["lats"] });
    expect(draftExercise(stat("Hamstring stretch", { weighted: false, reps: false, timed: true }))).toMatchObject({ tracking: "duration", pattern: "mobility" });
    expect(draftExercise(stat("Incline Close-grip Dumbell Press"))).toMatchObject({ equipment: "dumbbell", pattern: "push_h" });
  });
});

describe("importing", () => {
  const inp = { csv: CLASSIC, unit: "kg" as const, tz: "Europe/Oslo", choices: {} };
  const load = () => import("@/lib/strength/strong-service");

  it("stores workouts as history with records in the order they happened, and only once", async () => {
    const { importStrong, removeStrongImport } = await load();
    const existing = { id: "s1", user_id: "u", date: "2024-09-01", status: "completed", source: "athlete", started_at: "2024-09-01T08:00:00.000Z", finished_at: "2024-09-01T09:00:00.000Z", exercises: [{ exerciseId: "barbell-bench-press", restS: 120, sets: [{ kind: "working", weightKg: 85, reps: 5, durationS: null, distanceM: null, rpe: null, done: true }] }] };
    const db = new FakeDb({
      strength_sessions: [existing],
      strength_sets: [{ id: "x1", user_id: "u", session_id: "s1", date: "2024-09-01", exercise_id: "barbell-bench-press", exercise_index: 0, set_index: 0, kind: "working", weight_kg: 85, reps: 5, is_pr: false }],
    });
    const r = await importStrong(db as never, "u", inp);
    expect(r).toMatchObject({ workouts: 2, sets: 7, newExercises: 1, known: 0, overlapping: 0 });
    const early = db.rows("strength_sessions").find((s) => s.title === "Early")!;
    expect(early).toMatchObject({ date: "2024-07-10", started_at: "2024-07-10T05:00:00.000Z", duration_s: null, status: "completed", source: "athlete" });
    expect(db.rows("strength_sessions").find((s) => s.title === "Push")).toMatchObject({ set_count: 4, total_volume_kg: 80 * 5 + 60 * 9 + 12.5 * 12 });
    const bench = db.rows("strength_sets").filter((s) => s.exercise_id === "barbell-bench-press");
    // first time is a baseline; July beat it, and so did the workout already logged in September
    expect(bench.filter((s) => s.is_pr).map((s) => s.weight_kg).sort()).toEqual([82.5, 85]);

    expect(await importStrong(db as never, "u", inp)).toMatchObject({ workouts: 0, known: 2 });
    expect(db.rows("strength_sessions")).toHaveLength(3);

    expect(await removeStrongImport(db as never, "u")).toBe(2);
    expect(db.rows("strength_sessions").map((s) => s.id)).toEqual(["s1"]);
    expect(db.rows("custom_exercises")).toHaveLength(0);
  });

  it("follows your choices and refuses one that would lose data", async () => {
    const { importStrong } = await load();
    const db = new FakeDb();
    await importStrong(db as never, "u", { ...inp, choices: { "Press Thing 3000": "machine-chest-press", "Push Up": null } });
    expect(db.rows("strength_sets").some((s) => s.exercise_id === "machine-chest-press" && s.weight_kg === 12.5)).toBe(true);
    expect(db.rows("custom_exercises").map((c) => c.name)).toEqual(["Push Up"]);
    await expect(importStrong(new FakeDb() as never, "u", { ...inp, choices: { "Bench Press (Barbell)": "plank" } })).rejects.toThrow(/can't hold/);
  });

  it("keeps a workout logged in the app and fills in a bare watch recording", async () => {
    const { importStrong, removeStrongImport } = await load();
    const db = new FakeDb({
      strength_sessions: [
        { id: "app", user_id: "u", date: "2024-01-08", status: "completed", started_at: "2024-01-08T16:32:00.000Z", finished_at: "2024-01-08T17:30:00.000Z", exercises: [], watch_only: false },
        { id: "watch", user_id: "u", date: "2024-07-10", status: "completed", started_at: "2024-07-10T04:58:00.000Z", finished_at: "2024-07-10T05:50:00.000Z", watch_started_at: "2024-07-10T04:58:00.000Z", watch_finished_at: "2024-07-10T05:50:00.000Z", exercises: [], watch_only: true, avg_hr: 120 },
      ],
      strength_sets: [{ id: "a1", user_id: "u", session_id: "app", exercise_id: "plank", exercise_index: 0, set_index: 0, date: "2024-01-08", is_pr: false }],
    });
    expect(await importStrong(db as never, "u", inp)).toMatchObject({ workouts: 1, overlapping: 1 });
    expect(db.rows("strength_sessions")).toHaveLength(2);
    expect(db.rows("strength_sessions").find((s) => s.id === "watch")).toMatchObject({ title: "Early", watch_only: false, avg_hr: 120, import_source: "strong" });
    await removeStrongImport(db as never, "u");
    expect(db.rows("strength_sessions").find((s) => s.id === "watch")).toMatchObject({ watch_only: true, import_key: null, exercises: [] });
  });
});
