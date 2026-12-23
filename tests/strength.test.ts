import { describe, expect, it } from "vitest";
import { EXERCISES, builtInExercise } from "@/lib/strength/exercises";
import { filterExercises, makeLibrary, matchScore, substitutes, customFromRow } from "@/lib/strength/library";
import { e1rm, platesPerSide, setMetrics, updateRecords, emptyRecords, warmupSets, weightForReps, fmtWeight, setVolume } from "@/lib/strength/math";
import { loadStep, nextTarget } from "@/lib/strength/progression";
import { buildRoutines, routineMinutes } from "@/lib/strength/program";
import { scheduleStrength, type ScheduleInput } from "@/lib/strength/schedule";
import { buildWorkout, summarise, keepLogged, setRows } from "@/lib/strength/workout";
import { readModes } from "@/lib/strength/modes";
import { setsPerBodyPart, weeklyStrength, liftTrends } from "@/lib/strength/progress";
import { ACCESS_EQUIPMENT, EQUIPMENT, MUSCLES, PATTERNS, TRACKING, type LoggedSet, type ProgramConfig, type RoutineExercise } from "@/lib/strength/types";
import { bottomItems, sideItems } from "@/components/nav-items";
import { renderStrength } from "@/lib/strength/coach-format";
import { addDaysIso } from "@/lib/dates";

const set = (weightKg: number | null, reps: number | null, over: Partial<LoggedSet> = {}): LoggedSet => ({ kind: "working", weightKg, reps, durationS: null, distanceM: null, rpe: null, done: true, ...over });

describe("exercise library", () => {
  it("has a big, valid built-in library with unique ids", () => {
    expect(EXERCISES.length).toBeGreaterThan(250);
    expect(new Set(EXERCISES.map((x) => x.id)).size).toBe(EXERCISES.length);
    for (const x of EXERCISES) {
      expect(x.primary.length, x.id).toBeGreaterThan(0);
      for (const m of [...x.primary, ...x.secondary]) expect(MUSCLES, x.id).toContain(m);
      expect(EQUIPMENT).toContain(x.equipment);
      expect(PATTERNS).toContain(x.pattern);
      expect(TRACKING).toContain(x.tracking);
    }
  });

  it("covers every equipment type, kegs included", () => {
    for (const q of EQUIPMENT) expect(EXERCISES.some((x) => x.equipment === q), q).toBe(true);
    expect(EXERCISES.filter((x) => x.equipment === "keg").length).toBeGreaterThanOrEqual(4);
  });

  it("finds exercises by name, alias and muscle, best match first", () => {
    const lib = makeLibrary();
    expect(filterExercises(lib.all, { query: "rdl" })[0].id).toBe("romanian-deadlift");
    expect(filterExercises(lib.all, { query: "bench" })[0].id).toBe("barbell-bench-press");
    expect(filterExercises(lib.all, { query: "ohp" })[0].id).toBe("overhead-press");
    expect(matchScore(builtInExercise("barbell-back-squat")!, "zzz")).toBe(0);
    expect(filterExercises(lib.all, { query: "hamstrings dumbbell" }).every((x) => x.primary.includes("hamstrings") || x.secondary.includes("hamstrings") || /hamstring/i.test(x.name))).toBe(true);
  });

  it("filters by body part and equipment", () => {
    const lib = makeLibrary();
    const legsDb = filterExercises(lib.all, { bodyPart: "legs", equipment: "dumbbell" });
    expect(legsDb.length).toBeGreaterThan(5);
    expect(legsDb.every((x) => x.equipment === "dumbbell")).toBe(true);
    const keg = filterExercises(lib.all, { equipment: "keg" });
    expect(keg.map((x) => x.id)).toContain("keg-carry");
  });

  it("puts your own exercises in the library and the search", () => {
    const mine = customFromRow({ id: "7d1c5e1a-0000-4000-8000-000000000001", name: "Keg shoulder", equipment: "keg", tracking: "weight_reps", pattern: "strongman", primary_muscles: ["glutes", "upper_back"], secondary_muscles: [], unilateral: false, cue: null });
    const lib = makeLibrary([mine]);
    expect(lib.get(mine.id)?.custom).toBe(true);
    expect(filterExercises(lib.all, { query: "keg sh" })[0].id).toBe(mine.id);
    expect(mine.mechanic).toBe("compound");
  });

  it("suggests substitutes with the same pattern and gear you have", () => {
    const lib = makeLibrary();
    const subs = substitutes(lib, builtInExercise("barbell-back-squat")!, ACCESS_EQUIPMENT.dumbbells);
    expect(subs.length).toBeGreaterThan(0);
    expect(subs.every((x) => x.pattern === "squat" && ACCESS_EQUIPMENT.dumbbells.includes(x.equipment))).toBe(true);
  });
});

describe("strength maths", () => {
  it("estimates 1RM with Epley and inverts it", () => {
    expect(e1rm(100, 1)).toBe(100);
    expect(e1rm(100, 5)).toBeCloseTo(116.67, 1);
    expect(e1rm(100, 0)).toBeNull();
    expect(e1rm(null, 5)).toBeNull();
    expect(weightForReps(116.67, 5)).toBeCloseTo(100, 0);
    // past 12 reps the estimate stops growing
    expect(e1rm(50, 30)).toBe(e1rm(50, 12));
  });

  it("loads plates per side and reports what can't be made", () => {
    expect(platesPerSide(100, 20)).toEqual({ plates: [25, 15], rest: 0 });
    expect(platesPerSide(61, 20).rest).toBeCloseTo(1, 5);
    expect(platesPerSide(20, 20).plates).toEqual([]);
  });

  it("ramps warm-ups below the working weight", () => {
    const w = warmupSets(100);
    expect(w[0]).toEqual({ weightKg: 20, reps: 10 });
    expect(w.map((s) => s.weightKg)).toEqual([20, 40, 60, 80]);
    expect(warmupSets(22)).toEqual([]);
  });

  it("tracks records, without counting warm-ups or ties", () => {
    const rec = emptyRecords();
    expect(updateRecords(rec, set(100, 5), "weight_reps")).toEqual([]); // first set: a baseline
    expect(updateRecords(rec, set(100, 5), "weight_reps")).toEqual([]);
    expect(updateRecords(rec, set(200, 1, { kind: "warmup" }), "weight_reps")).toEqual([]);
    expect(updateRecords(rec, set(105, 5), "weight_reps").sort()).toEqual(["bestE1rm", "bestSetVolume", "heaviest"]);
    expect(setMetrics(set(null, null, { durationS: 60 }), "duration").longestS).toBe(60);
  });

  it("counts bodyweight in volume only when it's known", () => {
    expect(setVolume(set(10, 10), "bodyweight", 80)).toBe(900);
    expect(setVolume(set(null, 10), "bodyweight", null)).toBe(0);
    expect(setVolume(set(100, 5, { kind: "warmup" }), "weight_reps")).toBe(0);
  });

  it("formats weights in kg and lb", () => {
    expect(fmtWeight(100)).toBe("100");
    expect(fmtWeight(102.5)).toBe("102.5");
    expect(fmtWeight(100, "lb")).toBe("220.46");
  });
});

describe("progression", () => {
  const squat = builtInExercise("barbell-back-squat")!;
  const curl = builtInExercise("dumbbell-curl")!;
  const r: RoutineExercise = { exerciseId: squat.id, sets: 3, repMin: 5, repMax: 8, restS: 180 };
  const day = (date: string, reps: number[], w = 100) => ({ date, sets: reps.map((n) => set(w, n)) });

  it("asks for a sensible start the first time", () => {
    const t = nextTarget(squat, r, []);
    expect(t.weightKg).toBeNull();
    expect(t.reason).toMatch(/First time/);
  });

  it("adds weight once every set reaches the top of the range", () => {
    const t = nextTarget(squat, r, [day("2026-12-20", [8, 8, 8])]);
    expect(t.weightKg).toBe(105);
    expect(t.reason).toMatch(/go up 5 kg/);
    expect(loadStep(curl, 12)).toBe(2);
    expect(nextTarget(curl, { ...r, exerciseId: curl.id }, [day("2026-12-20", [8, 8, 8], 12)]).weightKg).toBe(14);
  });

  it("keeps the weight and asks for a rep more while inside the range", () => {
    const t = nextTarget(squat, r, [day("2026-12-20", [8, 7, 6])]);
    expect(t.weightKg).toBe(100);
    expect(t.reason).toMatch(/add a rep/);
  });

  it("backs off about 10 % after two sessions short of the range", () => {
    const t = nextTarget(squat, r, [day("2026-12-20", [5, 4, 4]), day("2026-12-17", [5, 4, 3])]);
    expect(t.weightKg).toBe(90);
    // one bad day is not enough
    expect(nextTarget(squat, r, [day("2026-12-20", [5, 4, 4]), day("2026-12-17", [6, 6, 5])]).weightKg).toBe(100);
  });

  it("lightens light days and deloads", () => {
    const light = nextTarget(squat, r, [day("2026-12-20", [8, 8, 8])], { modifier: "light" });
    expect(light.sets).toBe(2);
    expect(light.weightKg).toBeLessThan(100);
    const deload = nextTarget(squat, r, [day("2026-12-20", [8, 8, 8])], { modifier: "deload" });
    expect(deload.sets).toBe(2);
    expect(deload.repMax).toBe(5);
  });

  it("goes back to the last normal session after a deload, instead of ratcheting down", () => {
    const deload = { ...day("2026-12-20", [5, 5], 85), modifier: "deload" as const };
    expect(nextTarget(squat, r, [deload, day("2026-12-13", [8, 8, 8])]).weightKg).toBe(105);
  });

  it("doesn't add weight when you cut the session short", () => {
    expect(nextTarget(squat, r, [day("2026-12-20", [8])]).weightKg).toBe(100);
  });

  it("adds help, not load, on an assisted machine's deload", () => {
    const x = builtInExercise("assisted-pull-up")!;
    expect(nextTarget(x, { ...r, exerciseId: x.id }, [day("2026-12-20", [6, 6, 6], 40)], { modifier: "deload" }).weightKg).toBeGreaterThan(40);
  });

  it("adds five seconds to holds once every set reaches the target", () => {
    const plank = builtInExercise("plank")!;
    const t = nextTarget(plank, { exerciseId: "plank", sets: 3, repMin: 1, repMax: 1, durationS: 30, restS: 60 }, [{ date: "2026-12-20", sets: [30, 35, 32].map((d) => set(null, null, { durationS: d })) }]);
    expect(t.durationS).toBe(40);
  });

  it("works in pounds", () => {
    const t = nextTarget(squat, r, [day("2026-12-20", [8, 8, 8])], { unit: "lb" });
    // 100 kg = 220.5 lb, +10 lb → about 230 lb
    expect(t.weightKg! * 2.2046).toBeGreaterThan(229);
    expect(t.weightKg! * 2.2046).toBeLessThan(233);
  });
});

describe("program builder", () => {
  const base: Pick<ProgramConfig, "goal" | "daysPerWeek" | "access" | "level" | "sessionMinutes"> = { goal: "general", daysPerWeek: 3, access: "full_gym", level: "intermediate", sessionMinutes: 60 };

  it("builds a routine per training day from your equipment", () => {
    for (const goal of ["strength", "hypertrophy", "general", "running"] as const)
      for (const access of ["full_gym", "home_gym", "dumbbells", "kettlebells", "bodyweight"] as const)
        for (const days of [1, 2, 3, 4, 5]) {
          const rs = buildRoutines({ ...base, goal, access, daysPerWeek: days });
          expect(rs.length).toBeGreaterThan(0);
          const gear = ACCESS_EQUIPMENT[access];
          for (const r of rs) {
            expect(r.exercises.length, `${goal}/${access}/${days}`).toBeGreaterThanOrEqual(3);
            for (const e of r.exercises) expect(gear).toContain(builtInExercise(e.exerciseId)!.equipment);
            expect(new Set(r.exercises.map((e) => e.exerciseId)).size).toBe(r.exercises.length);
          }
        }
  });

  it("gives runners heavy, low-rep lifting, single-leg, calves and plyometrics", () => {
    const [a, b] = buildRoutines({ ...base, goal: "running", daysPerWeek: 2 });
    const main = a.exercises.find((e) => e.exerciseId === "barbell-back-squat")!;
    expect(main.repMax).toBeLessThanOrEqual(6);
    const all = [...a.exercises, ...b.exercises].map((e) => builtInExercise(e.exerciseId)!);
    expect(all.some((x) => x.pattern === "plyo")).toBe(true);
    expect(all.some((x) => x.pattern === "lunge")).toBe(true);
    expect(all.some((x) => x.pattern === "calf")).toBe(true);
    expect(a.heavyLegs && b.heavyLegs).toBe(true);
  });

  it("splits four days into upper and lower", () => {
    const rs = buildRoutines({ ...base, daysPerWeek: 4 });
    expect(rs.map((r) => r.name)).toEqual(["Upper A", "Lower A", "Upper B", "Lower B"]);
    expect(rs.filter((r) => r.heavyLegs).length).toBe(2);
  });

  it("trims a day to the time you have", () => {
    const long = buildRoutines({ ...base, sessionMinutes: 90 });
    const short = buildRoutines({ ...base, sessionMinutes: 30 });
    expect(routineMinutes(short[0].exercises)).toBeLessThan(routineMinutes(long[0].exercises));
    expect(short[0].exercises.length).toBeLessThanOrEqual(long[0].exercises.length);
  });
});

describe("strength scheduling around the running plan", () => {
  const monday = "2027-01-04";
  const d = (i: number) => addDaysIso(monday, i);
  const runs = [
    { date: d(1), type: "vo2max", key: true }, // Tue intervals
    { date: d(3), type: "easy", key: false }, // Thu easy
    { date: d(5), type: "long", key: true }, // Sat long
  ];
  const inp = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
    weeks: [monday],
    days: [0, 1, 2, 3, 4, 5, 6],
    perWeek: 2,
    routines: [{ heavyLegs: true }, { heavyLegs: true }],
    nextRoutine: 0,
    runs,
    phases: { [monday]: "build" },
    raceDate: null,
    taken: [],
    today: monday,
    priority: "running",
    ...over,
  });

  it("keeps heavy legs off the day before key runs and spaces sessions out", () => {
    const out = scheduleStrength(inp());
    expect(out).toHaveLength(2);
    const dates = out.map((s) => s.date);
    expect(dates).not.toContain(d(0)); // day before intervals
    expect(dates).not.toContain(d(4)); // day before the long run
    expect(dates).not.toContain(d(5)); // long-run day
    expect(Math.abs(Number(dates[1].slice(-2)) - Number(dates[0].slice(-2)))).toBeGreaterThan(1);
    // stacks on the hard day
    expect(dates).toContain(d(1));
    expect(out.every((s) => s.modifier === "normal")).toBe(true);
    expect(out.map((s) => s.routine)).toEqual([0, 1]);
  });

  it("goes light in taper and skips the days before a race", () => {
    const race = d(6);
    const taper = scheduleStrength(inp({ phases: { [monday]: "taper" } }));
    expect(taper).toHaveLength(1);
    expect(taper[0].modifier).toBe("light");
    const raceWeek = scheduleStrength(inp({ raceDate: race, runs: [...runs.slice(0, 2), { date: race, type: "race", key: true }] }));
    expect(raceWeek.length).toBeLessThanOrEqual(1);
    for (const s of raceWeek) expect(s.date <= addDaysIso(race, -4)).toBe(true);
  });

  it("deloads with the running plan's recovery week", () => {
    expect(scheduleStrength(inp({ phases: { [monday]: "recovery" } })).every((s) => s.modifier === "deload")).toBe(true);
  });

  it("counts sessions you placed yourself, never doubles a day, and skips the past", () => {
    const out = scheduleStrength(inp({ taken: [d(2)] }));
    expect(out).toHaveLength(1);
    expect(out[0].date).not.toBe(d(2));
    const later = scheduleStrength(inp({ today: d(4) }));
    expect(later.every((s) => s.date >= d(4))).toBe(true);
  });

  it("balanced: same days as running first, but lifting keeps its full load", () => {
    const out = scheduleStrength(inp({ priority: "balanced", perWeek: 3, days: [0, 4, 6] }));
    // Mon and Fri are the days before key runs: chosen only because nothing else is ticked, still normal
    expect(out.every((s) => s.modifier === "normal")).toBe(true);
    const taper = scheduleStrength(inp({ priority: "balanced", phases: { [monday]: "taper" } }));
    expect(taper).toHaveLength(1);
    expect(taper[0].modifier).toBe("normal");
  });

  it("strength first: lifting keeps its days, full load and own deloads, but never the race or the day before", () => {
    const out = scheduleStrength(inp({ priority: "strength", days: [0, 4] }));
    expect(out.map((s) => s.date)).toEqual([d(0), d(4)]);
    expect(out.every((s) => s.modifier === "normal")).toBe(true);
    expect(scheduleStrength(inp({ priority: "strength", phases: { [monday]: "taper" } }))).toHaveLength(2);
    const race = d(6);
    const rw = scheduleStrength(inp({ priority: "strength", raceDate: race, days: [3, 5, 6] }));
    expect(rw.map((s) => s.date)).toEqual([d(3)]);
  });

  it("without a running plan, uses your days and deloads every fourth week", () => {
    const weeks = Array.from({ length: 8 }, (_, i) => addDaysIso(monday, i * 7));
    const out = scheduleStrength(inp({ weeks, runs: [], phases: {}, priority: null, days: [0, 2, 4], perWeek: 3, routines: [{ heavyLegs: true }, { heavyLegs: false }, { heavyLegs: true }] }));
    expect(out).toHaveLength(24);
    expect(out.filter((s) => s.date >= weeks[3] && s.date < weeks[4]).every((s) => s.modifier === "deload")).toBe(true);
    expect(out.slice(0, 4).map((s) => s.routine)).toEqual([0, 1, 2, 0]);
    // the rhythm is tied to the program's start: a week later the same calendar week is still the deload
    const later = scheduleStrength(inp({ weeks: weeks.slice(1), weekOffset: 1, today: weeks[1], runs: [], phases: {}, priority: null }));
    expect([...new Set(later.filter((s) => s.modifier === "deload").map((s) => s.date >= weeks[3] && s.date < weeks[4]))]).toContain(true);
    expect(later.filter((s) => s.date < weeks[3]).every((s) => s.modifier === "normal")).toBe(true);
  });
});

describe("logging a workout", () => {
  const lib = makeLibrary();
  it("pre-fills a routine from your history", () => {
    const w = buildWorkout(lib, [{ exerciseId: "barbell-back-squat", sets: 3, repMin: 5, repMax: 5, restS: 180 }], new Map([["barbell-back-squat", [{ date: "2026-12-20", sets: [set(100, 5), set(100, 5), set(100, 5)] }]]]));
    expect(w[0].sets).toHaveLength(3);
    expect(w[0].sets[0]).toMatchObject({ weightKg: 105, reps: 5, done: false });
  });

  it("totals the workout and marks records against your history", () => {
    const ex = [
      { exerciseId: "barbell-back-squat", restS: 180, sets: [set(60, 5, { kind: "warmup" }), set(105, 5), set(105, 5), set(100, 5, { done: false })] },
      { exerciseId: "plank", restS: 60, sets: [set(null, null, { durationS: 45 })] },
    ];
    const before = new Map([["barbell-back-squat", { ...emptyRecords(), bestE1rm: e1rm(100, 5), heaviest: 100, bestSetVolume: 500, mostReps: 8 }]]);
    const s = summarise(lib, ex, before, null);
    expect(s.sets).toBe(3);
    expect(s.volumeKg).toBe(1050);
    expect(s.prs).toEqual([{ exerciseId: "barbell-back-squat", kinds: expect.arrayContaining(["bestE1rm", "heaviest", "bestSetVolume"]), setIndex: 1 }]);
    const kept = keepLogged(lib, ex);
    expect(kept[0].sets).toHaveLength(3);
    const rows = setRows(lib, kept, summarise(lib, kept, before, null), null);
    expect(rows.filter((r) => r.is_pr)).toHaveLength(1);
    expect(rows.find((r) => r.kind === "warmup")?.e1rm_kg).toBeNull();
  });
});

describe("modes, navigation and progress", () => {
  it("turns both kinds of training on by default and never both off", () => {
    expect(readModes({})).toMatchObject({ running: true, strength: true, unit: "kg", focus: "balanced" });
    expect(readModes({ training: { focus: "strength" } }).focus).toBe("strength");
    expect(readModes({ training: { running: false, focus: "running" } }).focus).toBe("strength");
    expect(readModes({ training: { strength: false } }).strength).toBe(false);
    expect(readModes({ training: { running: false, strength: false } }).strength).toBe(true);
    expect(readModes({ training: { unit: "lb", restS: 90 } })).toMatchObject({ unit: "lb", restS: 90 });
  });

  it("keeps every running tab: Routes moves to More on phones and stays in the side bar", () => {
    expect(bottomItems(false).map((i) => i.href)).toEqual(["/", "/plan", "/progress", "/activities", "/routes", "/more"]);
    expect(bottomItems(true).map((i) => i.href)).toEqual(["/", "/plan", "/strength", "/progress", "/activities", "/more"]);
    expect(sideItems(true, true).map((i) => i.href)).toEqual(["/", "/plan", "/strength", "/progress", "/activities", "/routes", "/coach", "/more"]);
    expect(sideItems(false, true).map((i) => i.href)).not.toContain("/strength");
  });

  it("counts sets per muscle group, half for helpers", () => {
    const lib = makeLibrary();
    const out = setsPerBodyPart(lib, [
      { exercise_id: "barbell-back-squat", kind: "working" },
      { exercise_id: "barbell-back-squat", kind: "warmup" },
      { exercise_id: "barbell-bench-press", kind: "working" },
    ]);
    expect(out.legs).toBe(1);
    expect(out.glutes).toBe(1);
    expect(out.chest).toBe(1);
    expect(out.arms).toBe(0.5);
    expect(out.back).toBe(0.5);
  });

  it("totals weeks and lift trends", () => {
    const w = weeklyStrength([{ date: "2027-01-05", set_count: 15, total_volume_kg: 5000, duration_s: 3600 }], "2027-01-04", "2027-01-17");
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ sessions: 1, sets: 15, minutes: 60 });
    const t = liftTrends(
      [
        { exercise_id: "a", session_id: "1", date: "2026-11-20", e1rm_kg: 100 },
        { exercise_id: "a", session_id: "2", date: "2027-01-10", e1rm_kg: 110 },
      ],
      "2027-01-17",
    );
    expect(t[0]).toMatchObject({ exerciseId: "a", best: 110, before: 100, sessions: 2 });
  });

  it("tells the coach about the program, sessions and best lifts", () => {
    const text = renderStrength(
      makeLibrary(),
      { goal: "running", daysPerWeek: 2, days: [1, 3], access: "full_gym", level: "beginner", sessionMinutes: 45, weeks: null, startDate: "2027-01-01", aroundRunning: true },
      [
        { date: "2027-01-05", title: "Runner strength A", status: "completed", modifier: "normal", set_count: 15, total_volume_kg: 4000 },
        { date: "2027-01-08", title: "Runner strength B", status: "planned", modifier: "light" },
      ],
      [{ exercise_id: "barbell-back-squat", e1rm_kg: 116.7, weight_kg: 100, reps: 5, date: "2027-01-05" }],
      "2027-01-06",
    );
    expect(text).toMatch(/Support my running/);
    expect(text).toMatch(/Back squat 100×5/);
    expect(text).toMatch(/2027-01-08 Runner strength B \(light\)/);
  });
});
