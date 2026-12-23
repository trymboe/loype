"use client";

import { useActionState, useState } from "react";
import clsx from "clsx";
import { SubmitButton } from "@/components/feedback/submit-button";
import { createProgramAction, type ProgramFormState } from "../actions";
import { FOCUS_LABEL, type Focus } from "@/lib/strength/modes";
import { ACCESS_LABEL, LEVEL_LABEL, STRENGTH_GOAL_LABEL, type EquipmentAccess, type ProgramConfig, type StrengthGoal, type StrengthLevel } from "@/lib/strength/types";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface ProgramDefaults extends Pick<ProgramConfig, "goal" | "daysPerWeek" | "days" | "access" | "level" | "sessionMinutes" | "aroundRunning"> {
  hasRunningPlan: boolean;
  /** running is turned on (so there's a focus to choose) */
  running: boolean;
  focus: Focus;
  /** run days in the running plan, shown as a hint */
  runDays: number[];
  longRunDay: number | null;
}

function Choice({ name, value, checked, onChange, label, hint }: { name: string; value: string; checked: boolean; onChange: () => void; label: string; hint?: string }) {
  return (
    <label className={clsx("block cursor-pointer rounded-2xl p-3.5 ring-inset transition-all active:scale-[0.98]", checked ? "bg-strength/10 ring-2 ring-strength" : "bg-surface-2 ring-1 ring-transparent hover:bg-surface-3")}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="sr-only" />
      <span className="block text-sm font-semibold">{label}</span>
      {hint && <span className="mt-0.5 block text-xs leading-snug text-muted">{hint}</span>}
    </label>
  );
}

export function ProgramForm({ d }: { d: ProgramDefaults }) {
  const [state, action] = useActionState<ProgramFormState, FormData>(createProgramAction, {});
  const [goal, setGoal] = useState<StrengthGoal>(d.goal);
  const [access, setAccess] = useState<EquipmentAccess>(d.access);
  const [level, setLevel] = useState<StrengthLevel>(d.level);
  const [perWeek, setPerWeek] = useState(d.daysPerWeek);
  const [days, setDays] = useState<number[]>(d.days);
  const [focus, setFocus] = useState<Focus>(d.focus);
  const around = focus !== "strength";
  const maxDays = goal === "running" ? 3 : 5;

  return (
    <form action={action} className="space-y-7">
      <section>
        <h2 className="section-title mb-3">Goal</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(STRENGTH_GOAL_LABEL) as StrengthGoal[]).map((g) => (
            <Choice
              key={g}
              name="goal"
              value={g}
              checked={goal === g}
              onChange={() => {
                setGoal(g);
                if (g === "running" && perWeek > 3) setPerWeek(2);
              }}
              label={STRENGTH_GOAL_LABEL[g].label}
              hint={STRENGTH_GOAL_LABEL[g].hint}
            />
          ))}
        </div>
      </section>

      <section>
        <h2 className="section-title mb-1">Sessions a week</h2>
        <p className="mb-3 text-xs text-muted">{goal === "running" ? "Two a week is the sweet spot for runners; one keeps what you've built." : "Two or three full-body sessions suit most people; four or five split upper and lower body."}</p>
        <div className="seg" role="group" aria-label="Sessions a week">
          {Array.from({ length: maxDays }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" aria-pressed={perWeek === n} onClick={() => setPerWeek(n)}>
              {n}
            </button>
          ))}
        </div>
        <input type="hidden" name="days_per_week" value={perWeek} />
      </section>

      <section>
        <h2 className="section-title mb-1">Days you could lift</h2>
        <p className="mb-3 text-xs text-muted">
          Tick more days than you need{d.hasRunningPlan && around ? ": Løype picks the ones that suit your runs best each week" : ""}.
          {d.hasRunningPlan && d.runDays.length > 0 && ` You run on ${d.runDays.map((x) => DOW[x]).join(", ")}${d.longRunDay != null ? `, long run ${DOW[d.longRunDay]}` : ""}.`}
        </p>
        <div className="grid grid-cols-7 gap-1.5">
          {DOW.map((label, i) => {
            const on = days.includes(i);
            return (
              <label key={i} className={clsx("flex h-11 cursor-pointer items-center justify-center rounded-xl text-sm font-semibold transition", on ? "bg-strength text-bg" : "bg-surface-2 text-muted")}>
                <input type="checkbox" name="days" value={i} checked={on} onChange={() => setDays(on ? days.filter((x) => x !== i) : [...days, i])} className="sr-only" />
                {label.slice(0, 2)}
              </label>
            );
          })}
        </div>
      </section>

      {d.running && (
        <section>
          <h2 className="section-title mb-1">Main focus</h2>
          <p className="mb-3 text-xs text-muted">Decides which kind of training gives way when runs and lifting compete. Change it any time, here or under More → Training types.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(FOCUS_LABEL) as Focus[]).map((f) => (
              <Choice key={f} name="focus" value={f} checked={focus === f} onChange={() => setFocus(f)} label={FOCUS_LABEL[f].label} hint={FOCUS_LABEL[f].hint} />
            ))}
          </div>
        </section>
      )}
      <input type="hidden" name="around_running" value="on" />

      <section>
        <h2 className="section-title mb-3">Equipment</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(Object.keys(ACCESS_LABEL) as EquipmentAccess[]).map((a) => (
            <Choice key={a} name="access" value={a} checked={access === a} onChange={() => setAccess(a)} label={ACCESS_LABEL[a].label} hint={ACCESS_LABEL[a].hint} />
          ))}
        </div>
      </section>

      <section>
        <h2 className="section-title mb-3">Experience</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {(Object.keys(LEVEL_LABEL) as StrengthLevel[]).map((l) => (
            <Choice key={l} name="level" value={l} checked={level === l} onChange={() => setLevel(l)} label={LEVEL_LABEL[l].label} hint={LEVEL_LABEL[l].hint} />
          ))}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="label mb-1.5 block">Minutes per session</span>
          <select name="session_minutes" defaultValue={d.sessionMinutes} className="input">
            {[25, 30, 40, 45, 50, 60, 75, 90].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label mb-1.5 block">Length</span>
          <select name="weeks" defaultValue="auto" className="input">
            <option value="auto">Ongoing</option>
            {[4, 6, 8, 12, 16, 20, 26].map((w) => (
              <option key={w} value={w}>
                {w} weeks
              </option>
            ))}
          </select>
        </label>
      </section>

      {state.error && <p className="text-sm text-danger">{state.error}</p>}
      <SubmitButton className="btn btn-primary btn-block" pendingLabel="Building your program…">
        Create program
      </SubmitButton>
      <p className="text-xs leading-relaxed text-muted">
        Each exercise works in a rep range. Once you reach the top of the range on every set, the next session adds the smallest step in weight; two sessions short of the range and it backs off about 10 %. You can change any exercise in the routines afterwards.
      </p>
    </form>
  );
}
