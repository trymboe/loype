/**
 * Adaptation rules (`planner@1`). Pure: they look at what happened and
 * propose concrete changes to future workouts. Nothing is applied here; the
 * athlete accepts or keeps the plan, and every accepted change can be undone.
 *
 *  A  fitness moved: re-target future paces
 *  B  missed sessions: ease the coming week back to what you've actually run
 *  C  fatigue signals (RPE, legs, HRV/resting HR/sleep vs your own normal, a running-load spike): turn the next hard session into an easy run
 *  D  return after a break: a gentle week without intensity
 * (A goal change regenerates the plan from today; that is not a proposal.)
 */
import { addDaysIso, daysBetween, formatDay } from "../dates";
import { predictTimeS, trainingPaces } from "../analytics/fitness/vdot";
import { formatPace } from "../units";
import { LOAD_RATIO_SPIKE, loadRatio } from "../analytics/running-load";
import type { Execution } from "./match";
import { isHard, WORKOUT_LABEL, type Baseline, type Goal, type Step, type WorkoutType } from "./types";
import { SIGNAL_THRESHOLD, wellnessSignals, type WellnessPoint } from "./wellness-signals";
import { buildWorkout, stepsDistance, stepsDuration, target, type TargetContext } from "./workouts";

export type Rule = "A" | "B" | "C" | "D";

export interface AdaptWorkout {
  id: string;
  date: string;
  type: WorkoutType;
  title: string;
  objective: string;
  why: string;
  steps: Step[];
  durationS: number;
  distanceM: number | null;
  key: boolean;
  locked: boolean;
  status: string;
  execution: Execution | null;
  rpe: number | null;
}

export interface AdaptRun {
  date: string;
  movingS: number | null;
  classification: string | null;
  rpe: number | null;
  legs: string | null;
  /** running load, equivalent km (running-load.ts) */
  load?: number;
}

export interface WorkoutFields {
  type: WorkoutType;
  title: string;
  objective: string;
  why: string;
  steps: Step[];
  durationS: number;
  distanceM: number | null;
}

export interface Change {
  workoutId: string;
  date: string;
  /** set when the change moves the workout to another day  */
  toDate?: string;
  before: WorkoutFields;
  after: WorkoutFields;
}

export interface Proposal {
  rule: Rule;
  /** dedupe key: the same situation never produces two proposals */
  key: string;
  title: string;
  explanation: string;
  evidence: string[];
  changes: Change[];
  /** for rule A: the new baseline numbers to store on the plan when accepted */
  baselinePatch?: { vdot: number; racePace: number | null };
}

export interface AdaptInput {
  today: string;
  goal: Goal;
  baseline: Baseline;
  racePace: number | null;
  raceLabel: string | null;
  workouts: AdaptWorkout[];
  runs: AdaptRun[];
  /** vdot: the pace basis (recency-weighted); paceReadings: runs behind it in the last 6 weeks */
  fitness: { vdot: number; confidence: "high" | "medium" | "low"; paceReadings?: number } | null;
  existingKeys: Set<string>;
  /** Garmin wellness (HRV, resting/sleeping HR, sleep, Body Battery), last ~60 days */
  wellness?: WellnessPoint[];
}

/** Runs in the last 6 weeks behind the pace basis for a low-confidence estimate to move paces. */
export const PACE_MIN_READINGS = 4;

const fields = (w: AdaptWorkout | WorkoutFields): WorkoutFields => ({
  type: w.type,
  title: w.title,
  objective: w.objective,
  why: w.why,
  steps: w.steps,
  durationS: w.durationS,
  distanceM: w.distanceM,
});

export function retarget(steps: Step[], ctx: TargetContext): Step[] {
  return steps.map((s) => (s.kind === "repeat" ? { ...s, steps: retarget(s.steps, ctx) } : { ...s, target: target(s.target.zone, ctx) }));
}

/**
 * New heart-rate targets after the HR zones changed (a new max HR, or a new
 * zone model), keeping everything else: paces, including ones you set
 * yourself, durations and notes. Only the HR part of the label changes.
 */
export function retargetHr(steps: Step[], ctx: TargetContext): Step[] {
  return steps.map((s) => {
    if (s.kind === "repeat") return { ...s, steps: retargetHr(s.steps, ctx) };
    const t = target(s.target.zone, ctx);
    const hr = t.hrMin != null && t.hrMax != null && s.target.zone !== "race" ? `HR ${t.hrMin}–${t.hrMax}` : null;
    let label = s.target.label.split(" · ").filter((p) => !/^HR \d+–\d+$/.test(p));
    if (hr) label = [...label.filter((p) => !/^\(.*\)$/.test(p)), hr];
    else if (label.length === 1 && s.target.paceFast == null) label = t.label.split(" · ");
    return { ...s, target: { ...s.target, hrMin: t.hrMin, hrMax: t.hrMax, label: label.join(" · ") } };
  });
}

function easyInstead(w: AdaptWorkout, minutes: number, ctx: TargetContext, why: string): WorkoutFields {
  const b = buildWorkout({ type: "easy", minutes }, ctx);
  return { type: b.type, title: b.title, objective: b.objective, why, steps: b.steps, durationS: stepsDuration(b.steps), distanceM: stepsDistance(b.steps) };
}

function scaled(w: AdaptWorkout, factor: number, ctx: TargetContext, why: string): WorkoutFields {
  const minutes = Math.max(20, Math.round((w.durationS / 60) * factor / 5) * 5);
  const type: WorkoutType = w.type === "progressive_long" ? "long" : w.type === "strides" ? "strides" : w.type === "recovery" ? "recovery" : w.type === "long" ? "long" : "easy";
  const b = buildWorkout({ type, minutes, strides: type === "strides" }, ctx);
  return { type: b.type, title: b.title, objective: b.objective, why, steps: b.steps, durationS: stepsDuration(b.steps), distanceM: stepsDistance(b.steps) };
}

export function proposeAdaptations(input: AdaptInput): Proposal[] {
  const { today } = input;
  const ctx: TargetContext = { baseline: input.baseline, racePace: input.racePace, raceLabel: input.raceLabel };
  const future = input.workouts.filter((w) => w.date >= today && w.status === "planned" && !w.locked && w.type !== "rest" && w.type !== "race");
  const out: Proposal[] = [];
  const push = (p: Proposal) => {
    if (!p.changes.length || input.existingKeys.has(p.key)) return;
    out.push(p);
  };

  // D: return after a break
  const runDates = input.runs.map((r) => r.date).filter((d) => d <= today).sort();
  const lastRun = runDates.at(-1) ?? null;
  const gap = lastRun ? daysBetween(lastRun, today) : null;
  const breakDetected = gap != null && gap >= 12;
  if (breakDetected) {
    const week = future.filter((w) => w.date <= addDaysIso(today, 6));
    push({
      rule: "D",
      key: `D:${lastRun}`,
      title: "Ease back in after the break",
      explanation: `Your last run was ${gap} days ago. After a break, fitness drops a little and tendons lose some tolerance, so this week is shorter (about 55 %) and has no hard sessions. The plan continues as normal after that.`,
      evidence: [`Last recorded run: ${formatDay(lastRun!)}`],
      changes: week.map((w) => ({
        workoutId: w.id,
        date: w.date,
        before: fields(w),
        after: isHard(w.type) ? easyInstead(w, Math.max(20, Math.round((w.durationS / 60) * 0.5)), ctx, "Swapped from a hard session while you get back into running.") : scaled(w, 0.55, ctx, "Shorter while you get back into running."),
      })),
    });
  }

  // B: missed sessions
  const from10 = addDaysIso(today, -10);
  const missed = input.workouts.filter((w) => w.status === "missed" && w.date >= from10 && w.date < today);
  if (!breakDetected && missed.length >= 2) {
    const from7 = addDaysIso(today, -7);
    const actual = input.runs.filter((r) => r.date >= from7 && r.date < today).reduce((a, r) => a + (r.movingS ?? 0) / 60, 0);
    const week = future.filter((w) => w.date <= addDaysIso(today, 6));
    const planned = week.reduce((a, w) => a + w.durationS / 60, 0);
    const allowed = actual * 1.1 + 30;
    if (planned > allowed) {
      const flexible = week.filter((w) => !w.key);
      const fixed = week.filter((w) => w.key).reduce((a, w) => a + w.durationS / 60, 0);
      const flexMin = flexible.reduce((a, w) => a + w.durationS / 60, 0);
      const factor = flexMin > 0 ? Math.max(0.6, Math.min(1, (allowed - fixed) / flexMin)) : 1;
      if (factor < 0.95) {
        push({
          rule: "B",
          key: `B:${missed.map((m) => m.id).sort().join(",")}`,
          title: "Adjust the coming week after missed sessions",
          explanation: `You missed ${missed.length} sessions in the last 10 days and ran ${Math.round(actual)} min in the last 7. Jumping straight back to ${Math.round(planned)} min would be a big step, so the easy runs this week are shortened by ${Math.round((1 - factor) * 100)} %. Key sessions stay; missed sessions are not made up, because stacking them is a common route to injury.`,
          evidence: missed.map((m) => `${formatDay(m.date)}: ${m.title} (missed)`),
          changes: flexible.map((w) => ({ workoutId: w.id, date: w.date, before: fields(w), after: scaled(w, factor, ctx, "Shortened after missed sessions so the week matches what you have been running.") })),
        });
      }
    }
  }

  // C: fatigue signals
  const from3 = addDaysIso(today, -3);
  const recentFeedback = input.runs.filter((r) => r.date >= from3 && r.date <= today);
  const hardEasy = recentFeedback.filter((r) => (r.classification === "easy" || r.classification === "recovery") && (r.rpe ?? 0) >= 8);
  const legs = input.runs
    .filter((r) => r.legs)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-3)
    .filter((r) => r.date >= addDaysIso(today, -7) && (r.legs === "heavy" || r.legs === "sore"));
  const well = wellnessSignals(input.wellness ?? [], today);
  const wellTired = well.score >= SIGNAL_THRESHOLD;
  const ratio = loadRatio(
    input.runs.filter((r) => r.load != null).map((r) => ({ date: r.date, load: r.load! })),
    today,
  );
  const loadSpike = ratio != null && ratio.ratio >= LOAD_RATIO_SPIKE;
  if (hardEasy.length || legs.length >= 2 || wellTired || loadSpike) {
    const next = future.filter((w) => isHard(w.type) && w.date <= addDaysIso(today, 3)).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (next) {
      const ev = [
        ...hardEasy.map((r) => `${formatDay(r.date)}: easy run rated ${r.rpe}/10`),
        ...(legs.length >= 2 ? legs.map((r) => `${formatDay(r.date)}: legs ${r.legs}`) : []),
        ...(wellTired ? well.evidence : []),
        ...(loadSpike ? [`Running load, last 7 days: ${Math.round(ratio!.acute)} equivalent km, ${ratio!.ratio}× your 4-week average of ${Math.round(ratio!.chronic)}`] : []),
      ];
      const what = hardEasy.length
        ? "An easy run felt hard"
        : legs.length >= 2
          ? "Your legs have felt heavy or sore"
          : !wellTired
            ? "Your running load (distance, climbing and intensity) has jumped"
            : (() => {
                const names = well.fired.filter((f) => f !== "battery").map((f) => ({ hrv: "HRV", rhr: "resting heart rate", sleep: "sleep" })[f as "hrv" | "rhr" | "sleep"]);
                return `Your ${names.join(" and ")} ${names.length === 1 ? "is" : "are"} outside your normal range`;
              })();
      push({
        rule: "C",
        key: `C:${next.id}`,
        title: `Make ${formatDay(next.date)} an easy run`,
        explanation: `${what} recently, which often means you haven't recovered. ${WORKOUT_LABEL[next.type]} on ${formatDay(next.date)} becomes an easy run; the rest of the plan is unchanged.`,
        evidence: ev,
        changes: [{ workoutId: next.id, date: next.date, before: fields(next), after: easyInstead(next, Math.min(40, Math.max(25, Math.round(next.durationS / 60 / 1.5))), ctx, "Swapped to easy because of recent fatigue signals.") }],
      });
    }
  }

  // A: fitness moved
  const fromVdot = input.baseline.vdot;
  let newVdot: number | null = null;
  const evidence: string[] = [];
  let reason = "";
  // a low-confidence estimate still counts when the pace basis rests on enough recent runs
  const trusted = input.fitness != null && (input.fitness.confidence !== "low" || (input.fitness.paceReadings ?? 0) >= PACE_MIN_READINGS);
  if (input.fitness && fromVdot != null && trusted && Math.abs(input.fitness.vdot - fromVdot) >= 1) {
    newVdot = input.fitness.vdot;
    evidence.push(
      `Pace basis: VDOT ${fromVdot.toFixed(1)} when the paces were set, ${newVdot.toFixed(1)} now${input.fitness.paceReadings ? ` (recency-weighted from ${input.fitness.paceReadings} runs in the last 6 weeks)` : ` (${input.fitness.confidence} confidence)`}`,
    );
    reason = newVdot > fromVdot ? "Your fitness estimate has gone up" : "Your fitness estimate has gone down";
  } else if (fromVdot != null) {
    const done = input.workouts
      .filter((w) => w.status === "completed" && isHard(w.type) && w.execution?.paceDeltaPct != null && w.date < today)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 3);
    const strong = done.filter((w) => w.execution!.paceDeltaPct! >= 3 && (w.rpe == null || w.rpe <= 7));
    const withRpe = strong.filter((w) => w.rpe != null).length;
    if (done.length >= 2 && (strong.length >= 2 && (withRpe >= 2 || strong.length === 3))) {
      newVdot = Math.round((fromVdot + 1) * 10) / 10;
      reason = "You have run your recent quality sessions clearly faster than target without them feeling very hard";
      for (const w of strong) evidence.push(`${formatDay(w.date)}: ${w.title}, ${w.execution!.paceDeltaPct!.toFixed(1)} % faster than target${w.rpe != null ? `, RPE ${w.rpe}` : ""}`);
    }
  }
  if (newVdot != null && fromVdot != null) {
    const ratio = predictTimeS(newVdot, 10_000) / predictTimeS(fromVdot, 10_000);
    const goalPace = input.goal.targetTimeS && input.goal.distanceM ? input.goal.targetTimeS / (input.goal.distanceM / 1000) : null;
    const racePace = input.racePace == null ? null : goalPace && Math.abs(goalPace - input.racePace) < 1 ? input.racePace : Math.round(input.racePace * ratio);
    const newCtx: TargetContext = { baseline: { ...input.baseline, vdot: newVdot, paceZones: trainingPaces(newVdot) }, racePace, raceLabel: input.raceLabel };
    const threshold = (b: Baseline) => b.paceZones?.find((z) => z.key === "threshold");
    const t0 = threshold(input.baseline);
    const t1 = threshold(newCtx.baseline);
    push({
      rule: "A",
      key: `A:${fromVdot.toFixed(1)}->${newVdot.toFixed(1)}`,
      title: newVdot > fromVdot ? "Update your paces: you've got fitter" : "Ease your paces to match your current fitness",
      explanation: `${reason}, so future sessions get new pace targets${t0 && t1 ? ` (threshold ${formatPace(t0.fastSPerKm)}–${formatPace(t0.slowSPerKm)} → ${formatPace(t1.fastSPerKm)}–${formatPace(t1.slowSPerKm)}/km)` : ""}. The structure of the plan stays the same.`,
      evidence,
      baselinePatch: { vdot: newVdot, racePace },
      changes: future
        .filter((w) => w.type !== "time_trial")
        .map((w) => {
          const steps = retarget(w.steps, newCtx);
          return { workoutId: w.id, date: w.date, before: fields(w), after: { ...fields(w), steps, distanceM: stepsDistance(steps) } };
        })
        .filter((c) => JSON.stringify(c.before.steps) !== JSON.stringify(c.after.steps)),
    });
  }
  return out;
}

/** "Explain further": what each rule looks at, why, the evidence behind it, and what happens if you keep your plan. */
export const RULE_DETAIL: Record<Rule, { looksAt: string; why: string; evidence: string; ifKept: string }> = {
  A: {
    looksAt: "Your fitness estimate (VDOT) compared with the one your paces were set from, or two to three recent quality sessions run clearly faster than target without feeling very hard.",
    why: "Training paces only do their job when they match your current fitness. Too slow and the session under-loads the system it targets; too fast and threshold work turns into VO2max work and needs more recovery.",
    evidence:
      "Paces follow Daniels' VDOT tables, set from a recency-weighted level of your recent runs (10-day half-life, lowest quarter and top tenth of readings left out, never more than 2 VDOT above the 6-week estimate). A change is only proposed when it moves by at least 1 VDOT, about the size of a real fitness change rather than day-to-day noise, and the estimate has medium or high confidence or rests on at least 4 runs from the last 6 weeks.",
    ifKept: "Your sessions keep their current paces. The plan's structure is the same either way, and the suggestion is not repeated for the same estimate.",
  },
  B: {
    looksAt: "Two or more missed sessions in the last 10 days, and how much you actually ran in the last 7 compared with what is planned for the next 7.",
    why: "After missed days your recent load is lower than the plan assumed. Going straight back to the planned week is a sudden jump relative to what your body has just done.",
    evidence: "Large jumps in load and single runs well above your recent longest are linked to more running injuries (Nielsen et al. 2014; Frandsen et al. 2025). Missed sessions are not made up, because stacking them creates exactly that kind of spike.",
    ifKept: "The week stays as planned. That is reasonable if the missed days were short and you feel fresh, but watch for niggles in the first runs back.",
  },
  C: {
    looksAt:
      "An easy run you rated 8/10 or harder in the last 3 days, legs logged as heavy or sore at least twice in the last week, or Garmin recovery data outside your own normal range: a 7-day HRV average clearly below your 60-day baseline, resting (or sleeping) heart rate well above usual on 2 of the last 3 days, under 6 h of sleep on 2 of the last 3 nights. Body Battery only counts as supporting evidence. Or a running-load spike: the last 7 days at 1.5× or more your 4-week weekly average, where climbing (100 m ≈ 1 km) and time at high heart rate count as extra distance.",
    why: "When easy running feels hard, you are usually carrying fatigue. A hard session on top of that tends to be run below target and adds stress without much benefit.",
    evidence:
      "Perceived exertion is a well-validated marker of internal load (session-RPE, Foster et al. 2001). HRV-guided training, which holds back intensity when the 7-day HRV average falls below your normal range, matched or beat fixed plans in trials (Kiviniemi et al. 2007; Vesterinen et al. 2016; Plews et al. 2013 on the method). Elevated resting HR and short sleep are weaker signals on their own, so it takes two of them. Load ratios come from team sports (Gabbett 2016) and are weaker evidence for runners (Frandsen et al. 2025), so a spike only eases one session.",
    ifKept: "The hard session stays. If you do it, start conservatively and stop the reps early if the target pace feels much harder than usual.",
  },
  D: {
    looksAt: "Twelve or more days since your last recorded run.",
    why: "After about two weeks off, aerobic fitness has dipped slightly, and tendons and bones adapt more slowly than heart and lungs, so they are the first to complain when you restart at full load.",
    evidence: "Detraining studies show measurable VO2max loss within 2–4 weeks (Mujika & Padilla 2000). A shorter week without intensity lets you restart without a load spike.",
    ifKept: "The plan carries on as if you hadn't stopped. That is fine after a short planned break, but more risky after illness or injury.",
  },
};
