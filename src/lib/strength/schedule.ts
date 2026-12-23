/**
 * Places strength sessions in the weeks, around the running plan when there is one. Pure.
 *
 * Who gives way depends on your focus (More → Training types):
 * - running first (training for a race; concurrent-training practice, e.g. Doma et al. 2017 on
 *   next-day running after heavy lower-body work, and "hard days hard"): leg-heavy sessions stay off
 *   the day before a long run or quality session, and are lighter if no other day works; stack on
 *   quality-run days, avoid long-run days; taper: one light session; race week: at most one light
 *   session, 4+ days out; running recovery week: strength deloads too
 * - balanced: the same day choices, but lifting keeps its full load; taper drops one session
 * - strength first: lifting keeps full load, its own fixed days and a deload every 4th week; the
 *   running plan is built around those days (lift-days.ts, planning/generator.ts)
 * Always: never on race day or the day before, at least a day between sessions, and without a
 * running plan every 4th week is a deload.
 */
import { addDaysIso, daysBetween } from "../dates";
import type { Modifier } from "./progression";
import type { Focus } from "./modes";

export interface RunDay {
  date: string;
  type: string;
  key: boolean;
}

export interface ScheduleInput {
  /** Mondays of the weeks to fill */
  weeks: string[];
  /** weeks since the program started, for weeks[0]: keeps the deload rhythm fixed as time passes */
  weekOffset?: number;
  /** days you could lift, 0 = Monday */
  days: number[];
  perWeek: number;
  routines: { heavyLegs: boolean }[];
  /** index of the routine that comes next in the rotation */
  nextRoutine: number;
  runs: RunDay[];
  /** running-plan phase by week start, when there is a plan */
  phases: Record<string, string>;
  raceDate: string | null;
  /** dates that already have a strength session you placed or logged or skipped (counted, and not doubled up) */
  taken: string[];
  today: string;
  /** weekdays lifting holds on to when strength comes first; the running plan is built around them */
  anchorDays?: number[];
  /** null: no running plan to fit around */
  priority: Focus | null;
}

export interface PlannedSlot {
  date: string;
  routine: number;
  modifier: Modifier;
  note: string;
}

const HARD = new Set(["threshold", "tempo", "vo2max", "repetitions", "hills", "race_pace", "time_trial", "progressive_long"]);
const isLong = (t: string) => t === "long" || t === "progressive_long";
const isHardRun = (r: RunDay) => HARD.has(r.type) || r.key;
const DAY = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function combos(n: number, k: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, acc: number[]) => {
    if (acc.length === k) return void out.push([...acc]);
    for (let i = start; i < n; i++) rec(i + 1, [...acc, i]);
  };
  if (k > 0 && k <= n) rec(0, []);
  return out;
}

interface DayInfo {
  date: string;
  dow: number;
  run: RunDay | undefined;
  next: RunDay | undefined;
  prev: RunDay | undefined;
}

function scoreDay(d: DayInfo, heavyLegs: boolean, priority: Focus | null): { score: number; note: string; light: boolean } {
  if (!priority) return { score: 0, note: "", light: false };
  if (priority === "strength") {
    // spacing decides; between equally good days, take the one that also suits the runs
    return { score: scoreDay(d, heavyLegs, "balanced").score * 0.05, note: "", light: false };
  }
  let score = 0;
  let note = "";
  let light = false;
  const name = DAY[d.dow];
  if (d.next && (isLong(d.next.type) || isHardRun(d.next))) {
    const what = isLong(d.next.type) ? "long run" : "quality run";
    if (heavyLegs) {
      score -= 6;
      light = priority === "running";
      note = priority === "running" ? `The day before your ${what}, so this one is lighter.` : `The day before your ${what}: no other day worked this week, so go by feel.`;
    } else score -= 1;
  }
  if (d.run && isLong(d.run.type)) {
    score -= 4;
    note ||= `Same day as your long run: lift after it, keep it short.`;
  } else if (d.run && isHardRun(d.run)) {
    score += 1.5;
    note ||= `After ${name}'s quality run: hard days hard, so your easy days stay easy. Lift after the run, ideally a few hours later.`;
  } else if (d.run) {
    score += 0.5;
    note ||= `On an easy-run day: run first, lift later.`;
  } else {
    note ||= `A non-running day.`;
  }
  if (d.prev && (isLong(d.prev.type) || isHardRun(d.prev)) && heavyLegs) score -= 1;
  return { score, note, light };
}

export function scheduleStrength(inp: ScheduleInput): PlannedSlot[] {
  const runsBy = new Map<string, RunDay>();
  for (const r of inp.runs) if (r.type !== "rest") runsBy.set(r.date, r);
  const taken = new Set(inp.taken);
  const out: PlannedSlot[] = [];
  let rot = inp.nextRoutine;
  let lastDate: string | null = null;
  const nR = Math.max(1, inp.routines.length);

  inp.weeks.forEach((monday, wi) => {
    const phase = inp.phases[monday];
    let perWeek = inp.perWeek;
    let modifier: Modifier = "normal";
    let weekNote = "";
    const raceThisWeek = inp.raceDate && inp.raceDate >= monday && inp.raceDate <= addDaysIso(monday, 6) ? inp.raceDate : null;
    const p = inp.priority;
    const fitsRuns = p === "running" || p === "balanced";
    if ((raceThisWeek || phase === "race") && fitsRuns) {
      perWeek = Math.min(perWeek, 1);
      modifier = "light";
      weekNote = "Race week: one short, light session early in the week, or skip it.";
    } else if (phase === "taper" && p === "running") {
      perWeek = Math.min(perWeek, 1);
      modifier = "light";
      weekNote = "Taper: one lighter session keeps the strength without the fatigue.";
    } else if (phase === "taper" && p === "balanced") {
      perWeek = Math.max(1, perWeek - 1);
      weekNote = "Taper: one session fewer so you're fresh for the race.";
    } else if (phase === "recovery" && fitsRuns) {
      modifier = "deload";
      weekNote = "Recovery week in your running plan, so strength deloads too.";
    } else if ((!phase || p === "strength") && ((inp.weekOffset ?? 0) + wi) % 4 === 3) {
      modifier = "deload";
      weekNote = "Deload week: fewer sets and lighter loads every fourth week.";
    }

    const weekTaken = [0, 1, 2, 3, 4, 5, 6].map((i) => addDaysIso(monday, i)).filter((d) => taken.has(d));
    perWeek = Math.max(0, perWeek - weekTaken.length);
    if (!perWeek) {
      if (weekTaken.length) lastDate = weekTaken[weekTaken.length - 1];
      return;
    }

    const candidates: DayInfo[] = inp.days
      .slice()
      .sort((a, b) => a - b)
      .map((dow) => {
        const date = addDaysIso(monday, dow);
        return { date, dow, run: runsBy.get(date), next: runsBy.get(addDaysIso(date, 1)), prev: runsBy.get(addDaysIso(date, -1)) };
      })
      .filter((d) => d.date >= inp.today && !taken.has(d.date))
      .filter((d) => !inp.raceDate || (d.date !== inp.raceDate && d.date !== addDaysIso(inp.raceDate, -1)))
      .filter((d) => !raceThisWeek || !fitsRuns || daysBetween(d.date, raceThisWeek) >= 4)
      .filter((d) => !(d.run && d.run.type === "race"));

    const k = Math.min(perWeek, candidates.length);
    let best: { picks: number[]; score: number } | null = null;
    for (const c of combos(candidates.length, k)) {
      let score = 0;
      c.forEach((ci, j) => {
        const heavy = inp.routines[(rot + j) % nR]?.heavyLegs ?? true;
        score += scoreDay(candidates[ci], heavy, inp.priority).score;
        if (inp.priority === "strength" && inp.anchorDays?.includes(candidates[ci].dow)) score += 1;
      });
      const dates = [...weekTaken, ...(lastDate ? [lastDate] : []), ...c.map((ci) => candidates[ci].date)].sort();
      for (let i = 1; i < dates.length; i++) {
        const gap = daysBetween(dates[i - 1], dates[i]);
        if (gap <= 1) score -= 4;
        else if (gap === 2) score += 0.5;
      }
      // spread through the week rather than bunching at one end
      if (!best || score > best.score + 1e-9) best = { picks: c, score };
    }
    if (!best) return;
    best.picks.forEach((ci, j) => {
      const d = candidates[ci];
      const routine = (rot + j) % nR;
      const s = scoreDay(d, inp.routines[routine]?.heavyLegs ?? true, inp.priority);
      const mod: Modifier = modifier !== "normal" ? modifier : s.light ? "light" : "normal";
      out.push({ date: d.date, routine, modifier: mod, note: [weekNote, s.note].filter(Boolean).join(" ") });
      lastDate = d.date;
    });
    rot = (rot + best.picks.length) % nR;
  });
  return out;
}
