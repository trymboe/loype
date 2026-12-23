"use client";

import { useActionState, useState } from "react";
import clsx from "clsx";
import { SubmitButton } from "@/components/feedback/submit-button";
import { createCustomExerciseAction, type CustomFormState } from "../../actions";
import { EQUIPMENT, EQUIPMENT_LABEL, MUSCLES, MUSCLE_LABEL, PATTERNS, PATTERN_LABEL, TRACKING, TRACKING_LABEL, type Muscle } from "@/lib/strength/types";

export function CustomExerciseForm() {
  const [state, action] = useActionState<CustomFormState, FormData>(createCustomExerciseAction, {});
  const [primary, setPrimary] = useState<Muscle[]>([]);
  const [secondary, setSecondary] = useState<Muscle[]>([]);
  const toggle = (list: Muscle[], set: (m: Muscle[]) => void, m: Muscle) => set(list.includes(m) ? list.filter((x) => x !== m) : [...list, m]);
  return (
    <form action={action} className="space-y-6">
      <label className="block">
        <span className="label mb-1.5 block">Name</span>
        <input name="name" className="input" placeholder="e.g. Keg shoulder" required maxLength={80} autoFocus />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="label mb-1.5 block">Equipment</span>
          <select name="equipment" className="input" defaultValue="barbell">
            {EQUIPMENT.map((q) => (
              <option key={q} value={q}>
                {EQUIPMENT_LABEL[q]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label mb-1.5 block">Movement</span>
          <select name="pattern" className="input" defaultValue="squat">
            {PATTERNS.map((q) => (
              <option key={q} value={q}>
                {PATTERN_LABEL[q]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className="label mb-1.5 block">What you log</span>
        <select name="tracking" className="input" defaultValue="weight_reps">
          {TRACKING.map((t) => (
            <option key={t} value={t}>
              {TRACKING_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend className="label mb-2">Main muscles</legend>
        <div className="flex flex-wrap gap-1.5">
          {MUSCLES.map((m) => (
            <label key={m} className={clsx("chip cursor-pointer", primary.includes(m) && "!bg-strength !text-bg")}>
              <input type="checkbox" name="primary" value={m} checked={primary.includes(m)} onChange={() => toggle(primary, setPrimary, m)} className="sr-only" />
              {MUSCLE_LABEL[m]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label mb-2">Also works (optional)</legend>
        <div className="flex flex-wrap gap-1.5">
          {MUSCLES.filter((m) => !primary.includes(m)).map((m) => (
            <label key={m} className={clsx("chip cursor-pointer", secondary.includes(m) && "!bg-strength/20 !text-strength")}>
              <input type="checkbox" name="secondary" value={m} checked={secondary.includes(m)} onChange={() => toggle(secondary, setSecondary, m)} className="sr-only" />
              {MUSCLE_LABEL[m]}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-3">
        <input type="checkbox" name="unilateral" className="size-5 accent-[var(--strength)]" />
        <span className="text-sm">One side at a time</span>
      </label>
      <label className="block">
        <span className="label mb-1.5 block">Cue or note (optional)</span>
        <textarea name="cue" className="input min-h-20" maxLength={300} placeholder="How to set up, what to feel" />
      </label>
      {state.error && <p className="text-sm text-danger">{state.error}</p>}
      <SubmitButton className="btn btn-primary btn-block">Save exercise</SubmitButton>
    </form>
  );
}
