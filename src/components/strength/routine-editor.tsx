"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { saveRoutineAction } from "@/app/(app)/strength/actions";
import { startNavProgress } from "@/components/feedback/nav-progress";
import { makeLibrary } from "@/lib/strength/library";
import { fmtClock } from "@/lib/strength/math";
import { routineMinutes } from "@/lib/strength/program";
import { EQUIPMENT_LABEL, type Exercise, type RoutineExercise } from "@/lib/strength/types";
import { ExercisePicker } from "./exercise-picker";

const REST = [30, 45, 60, 75, 90, 120, 150, 180, 240, 300];

/** Build or edit a routine: exercises with sets, a rep range (or a time) and rest. */
export function RoutineEditor({ id, name: initialName, notes: initialNotes, exercises: initial, custom, recent }: { id: string | null; name: string; notes: string; exercises: RoutineExercise[]; custom: Exercise[]; recent: string[] }) {
  const router = useRouter();
  const lib = useMemo(() => makeLibrary(custom), [custom]);
  const [name, setName] = useState(initialName);
  const [notes, setNotes] = useState(initialNotes);
  const [ex, setEx] = useState<RoutineExercise[]>(initial);
  const [picker, setPicker] = useState<null | { swap: number | null }>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  const patch = (i: number, p: Partial<RoutineExercise>) => setEx((xs) => xs.map((e, j) => (j === i ? { ...e, ...p } : e)));
  const move = (i: number, d: -1 | 1) =>
    setEx((xs) => {
      const j = i + d;
      if (j < 0 || j >= xs.length) return xs;
      const out = [...xs];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });

  const add = (ids: string[]) =>
    setEx((xs) => [
      ...xs,
      ...ids.map((id) => {
        const x = lib.get(id);
        const timed = x?.tracking === "duration" || x?.tracking === "weight_duration";
        return { exerciseId: id, sets: 3, repMin: timed ? 1 : x?.mechanic === "isolation" ? 10 : 6, repMax: timed ? 1 : x?.mechanic === "isolation" ? 15 : 10, durationS: timed ? 30 : null, restS: x?.mechanic === "isolation" ? 75 : 120 };
      }),
    ]);

  const save = () =>
    start(async () => {
      setError(null);
      const res = await saveRoutineAction({ id, name: name.trim(), notes: notes.trim() || null, exercises: ex });
      if (res.error || !res.id) return setError(res.error ?? "Could not save");
      startNavProgress();
      router.push(`/strength/routines/${res.id}`);
      router.refresh();
    });

  return (
    <div className="space-y-3">
      <div className="card space-y-3 p-4">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Routine name, e.g. Legs and core" className="input text-[1.0625rem] font-semibold" aria-label="Routine name" maxLength={80} />
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)" className="input min-h-16" aria-label="Notes" />
        <p className="text-xs text-muted">
          {ex.length} {ex.length === 1 ? "exercise" : "exercises"} · about {routineMinutes(ex)} min
        </p>
      </div>
      {ex.map((e, i) => {
        const x = lib.get(e.exerciseId);
        const timed = x?.tracking === "duration" || x?.tracking === "weight_duration";
        const distance = x?.tracking === "weight_distance" || x?.tracking === "distance_duration";
        return (
          <section key={`${e.exerciseId}-${i}`} className="card p-4">
            <div className="flex items-start gap-2">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setPicker({ swap: i })} aria-label={`Replace ${x?.name ?? "exercise"}`}>
                <p className="truncate text-[0.9375rem] font-semibold text-strength">{x?.name ?? "Deleted exercise"}</p>
                <p className="truncate text-xs text-muted">{x ? EQUIPMENT_LABEL[x.equipment] : ""} · tap to replace</p>
              </button>
              <button type="button" className="btn btn-ghost btn-sm px-1.5" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                <ArrowUp size={16} />
              </button>
              <button type="button" className="btn btn-ghost btn-sm px-1.5" onClick={() => move(i, 1)} disabled={i === ex.length - 1} aria-label="Move down">
                <ArrowDown size={16} />
              </button>
              <button type="button" className="btn btn-ghost btn-sm px-1.5 text-danger" onClick={() => setEx((xs) => xs.filter((_, k) => k !== i))} aria-label="Remove">
                <Trash2 size={16} />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              <Field label="Sets">
                <select className="input input-sm" value={e.sets} onChange={(ev) => patch(i, { sets: Number(ev.target.value) })}>
                  {Array.from({ length: 10 }, (_, k) => k + 1).map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </Field>
              {timed ? (
                <Field label="Time" wide>
                  <select className="input input-sm" value={e.durationS ?? 30} onChange={(ev) => patch(i, { durationS: Number(ev.target.value) })}>
                    {[10, 15, 20, 30, 40, 45, 60, 90, 120, 180, 300].map((s) => (
                      <option key={s} value={s}>
                        {fmtClock(s)}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : distance ? (
                <Field label="Per set" wide>
                  <p className="py-2 text-xs text-muted">Distance and load logged as you go</p>
                </Field>
              ) : (
                <>
                  <Field label="Reps from">
                    <input className="input input-sm text-center" inputMode="numeric" value={e.repMin} onChange={(ev) => patch(i, { repMin: Math.max(1, Number(ev.target.value.replace(/\D/g, "")) || 1) })} />
                  </Field>
                  <Field label="to">
                    <input className="input input-sm text-center" inputMode="numeric" value={e.repMax} onChange={(ev) => patch(i, { repMax: Math.max(1, Number(ev.target.value.replace(/\D/g, "")) || 1) })} />
                  </Field>
                </>
              )}
              <Field label="Rest">
                <select className="input input-sm" value={e.restS} onChange={(ev) => patch(i, { restS: Number(ev.target.value) })}>
                  {REST.map((s) => (
                    <option key={s} value={s}>
                      {fmtClock(s)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <input className="input input-sm mt-2" value={e.notes ?? ""} onChange={(ev) => patch(i, { notes: ev.target.value || null })} placeholder="Note (optional)" aria-label="Exercise note" />
          </section>
        );
      })}
      <button type="button" className="btn btn-secondary btn-block" onClick={() => setPicker({ swap: null })}>
        <Plus size={18} /> Add exercises
      </button>
      {error && <p className="text-sm text-danger">{error}</p>}
      <button type="button" className="btn btn-primary btn-block" onClick={save} disabled={saving || !ex.length || !name.trim()} aria-busy={saving}>
        Save routine
      </button>
      <ExercisePicker
        open={!!picker}
        onClose={() => setPicker(null)}
        custom={custom}
        recent={recent}
        single={picker?.swap != null}
        title={picker?.swap != null ? "Replace exercise" : "Add exercises"}
        onPick={(ids) => (picker?.swap != null ? patch(picker.swap, { exerciseId: ids[0] }) : add(ids))}
      />
    </div>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={wide ? "col-span-2 block" : "block"}>
      <span className="label mb-1 block">{label}</span>
      {children}
    </label>
  );
}
