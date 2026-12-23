"use client";

import { useActionState, useState } from "react";
import { Dumbbell, Footprints } from "lucide-react";
import { SubmitButton } from "@/components/feedback/submit-button";
import { IconTile } from "@/components/ui";
import { saveModesAction, type ModesState } from "@/app/(app)/strength/actions";
import { FOCUS_LABEL, type Focus, type TrainingModes } from "@/lib/strength/modes";

export function ModesForm({ m }: { m: TrainingModes }) {
  const [state, action] = useActionState<ModesState, FormData>(saveModesAction, {});
  const [unit, setUnit] = useState(m.unit);
  const [focus, setFocus] = useState<Focus>(m.focus);
  return (
    <form action={action} className="space-y-5">
      <div className="card divide-hairline overflow-hidden">
        <Toggle name="running" defaultChecked={m.running} icon={<Footprints size={18} />} color="var(--accent)" title="Running" hint="Running plan, runs from your watch, routes, race pacing" />
        <Toggle name="strength" defaultChecked={m.strength} icon={<Dumbbell size={18} />} color="var(--strength)" title="Strength" hint="Strength programs, workout logging, exercise library and records" />
      </div>
      <div className="card p-4">
        <p className="section-title">Main focus</p>
        <p className="mt-0.5 mb-3 text-xs leading-snug text-muted">When both are on, this decides which one gives way. Switch whenever your goals change, for example back to lifting after a race.</p>
        <div className="space-y-2">
          {(Object.keys(FOCUS_LABEL) as Focus[]).map((f) => (
            <label key={f} className={`block cursor-pointer rounded-2xl p-3 ring-inset ${focus === f ? "bg-accent/10 ring-2 ring-accent" : "bg-surface-2"}`}>
              <input type="radio" name="focus" value={f} checked={focus === f} onChange={() => setFocus(f)} className="sr-only" />
              <span className="block text-sm font-semibold">{FOCUS_LABEL[f].label}</span>
              <span className="mt-0.5 block text-xs leading-snug text-muted">{FOCUS_LABEL[f].hint}</span>
            </label>
          ))}
        </div>
      </div>
      <p className="px-1 text-xs leading-relaxed text-muted">Turning one off only hides it: nothing is deleted, and turning it back on brings everything back. With both on, Routes moves from the bottom bar into More on phones.</p>
      <div className="card space-y-4 p-4">
        <div>
          <p className="label mb-2">Weight unit</p>
          <div className="seg" role="group" aria-label="Weight unit">
            {(["kg", "lb"] as const).map((u) => (
              <button key={u} type="button" aria-pressed={unit === u} onClick={() => setUnit(u)}>
                {u}
              </button>
            ))}
          </div>
          <input type="hidden" name="unit" value={unit} />
        </div>
        <label className="block">
          <span className="label mb-1.5 block">Default rest between sets</span>
          <select name="rest_s" defaultValue={m.restS} className="input">
            {[30, 45, 60, 75, 90, 120, 150, 180, 240].map((s) => (
              <option key={s} value={s}>
                {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
              </option>
            ))}
          </select>
        </label>
      </div>
      {state.error && <p className="text-sm text-danger">{state.error}</p>}
      {state.saved && <p className="text-sm text-good">Saved.</p>}
      <SubmitButton className="btn btn-primary btn-block">Save</SubmitButton>
    </form>
  );
}

function Toggle({ name, defaultChecked, icon, color, title, hint }: { name: string; defaultChecked: boolean; icon: React.ReactNode; color: string; title: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-3.5 px-4 py-3.5">
      <IconTile color={color}>{icon}</IconTile>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] font-semibold">{title}</span>
        <span className="block text-xs leading-snug text-muted">{hint}</span>
      </span>
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="size-5 shrink-0 accent-[var(--accent)]" />
    </label>
  );
}
