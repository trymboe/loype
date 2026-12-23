"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowDown, ArrowUp, Check, ChevronDown, Flame, MoreHorizontal, Pause, Play, Plus, Repeat, SkipForward, Timer, Trash2, X } from "lucide-react";
import { finishWorkoutAction } from "@/app/(app)/strength/actions";
import { startNavProgress } from "@/components/feedback/nav-progress";
import { makeLibrary } from "@/lib/strength/library";
import { fmtClock, fmtWeight, fromUnit, isLogged, platesPerSide, toUnit, warmupSets, DEFAULT_PLATES_KG, DEFAULT_PLATES_LB, type WeightUnit } from "@/lib/strength/math";
import { emptySet } from "@/lib/strength/workout";
import { EQUIPMENT_LABEL, SET_KINDS, SET_KIND_LABEL, SET_KIND_SHORT, type Exercise, type LoggedSet, type WorkoutExercise } from "@/lib/strength/types";
import { DurationInput, NumInput } from "./num-input";
import { ExercisePicker } from "./exercise-picker";

export const DRAFT_KEY = "loype.workout.draft.v1";

export interface Draft {
  key: string;
  title: string;
  date: string;
  sessionId: string | null;
  routineId: string | null;
  startedAt: string;
  exercises: WorkoutExercise[];
  notes: string;
  savedAt: number;
}

export function readDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    // a draft older than a day is stale
    return Date.now() - d.savedAt < 24 * 3600_000 ? d : null;
  } catch {
    return null;
  }
}

const clearDraft = () => {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // private mode
  }
};

function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.25].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.2);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.2);
    });
  } catch {
    // no audio
  }
  navigator.vibrate?.([200, 100, 200]);
}

export interface LoggerProps {
  draftKey: string;
  title: string;
  date: string;
  sessionId: string | null;
  routineId: string | null;
  initial: WorkoutExercise[];
  /** last time's sets per exercise, shown in the Previous column */
  previous: Record<string, LoggedSet[]>;
  custom: Exercise[];
  recent: string[];
  unit: WeightUnit;
  defaultRestS: number;
  note?: string | null;
}

export function Logger(p: LoggerProps) {
  const router = useRouter();
  const lib = useMemo(() => makeLibrary(p.custom), [p.custom]);
  const [title, setTitle] = useState(p.title);
  const [exercises, setExercises] = useState<WorkoutExercise[]>(p.initial);
  const [notes, setNotes] = useState("");
  const [startedAt, setStartedAt] = useState(() => new Date().toISOString());
  const [other, setOther] = useState<Draft | null>(null);
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [rest, setRest] = useState<{ until: number; total: number; paused: number | null } | null>(null);
  const [picker, setPicker] = useState<{ mode: "add" } | { mode: "swap"; index: number } | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [rpe, setRpe] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const restFired = useRef(false);
  const initial = useRef(p.initial);
  const { draftKey, date, sessionId, routineId } = p;

  // resume this workout's draft, or offer the other one in progress
  useEffect(() => {
    const d = readDraft();
    if (d && d.key === p.draftKey) {
      setTitle(d.title);
      setExercises(d.exercises);
      setNotes(d.notes);
      setStartedAt(d.startedAt);
    } else if (d) setOther(d);
    setReady(true);
  }, [p.draftKey]);

  // autosave on every change, so a reload or a closed tab loses nothing
  useEffect(() => {
    if (!ready || other) return;
    if (exercises === initial.current && !notes) return; // nothing entered yet
    const d: Draft = { key: draftKey, title, date, sessionId, routineId, startedAt, exercises, notes, savedAt: Date.now() };
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch {
      // storage full or private mode
    }
  }, [ready, other, exercises, title, notes, startedAt, draftKey, date, sessionId, routineId]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // keep the screen on during the workout
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const req = async () => {
      try {
        lock = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen") ?? null;
      } catch {
        // not allowed
      }
    };
    void req();
    const onVis = () => document.visibilityState === "visible" && void req();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release().catch(() => undefined);
    };
  }, []);

  const restLeft = rest ? Math.max(0, Math.ceil(((rest.paused ?? now) <= rest.until ? rest.until - (rest.paused ?? now) : 0) / 1000)) : 0;
  useEffect(() => {
    if (!rest || rest.paused) return;
    if (restLeft === 0 && !restFired.current) {
      restFired.current = true;
      beep();
      const t = setTimeout(() => setRest(null), 4000);
      return () => clearTimeout(t);
    }
  }, [rest, restLeft]);

  const startRest = useCallback((s: number) => {
    if (s <= 0) return;
    restFired.current = false;
    setRest({ until: Date.now() + s * 1000, total: s, paused: null });
  }, []);

  const update = (i: number, fn: (e: WorkoutExercise) => WorkoutExercise) => setExercises((xs) => xs.map((e, j) => (j === i ? fn(e) : e)));
  const updateSet = (i: number, si: number, patch: Partial<LoggedSet>) => update(i, (e) => ({ ...e, sets: e.sets.map((s, k) => (k === si ? { ...s, ...patch } : s)) }));

  const toggleDone = (i: number, si: number) => {
    const ex = exercises[i];
    const s = ex.sets[si];
    const x = lib.get(ex.exerciseId);
    if (!s.done) {
      // ticking an empty set fills it from the target or last time, like Strong
      const prev = previousFor(ex.sets, p.previous[ex.exerciseId] ?? [], si);
      const fill: Partial<LoggedSet> = { done: true };
      if (s.reps == null && x && x.tracking !== "duration" && x.tracking !== "weight_duration" && x.tracking !== "distance_duration" && x.tracking !== "weight_distance")
        fill.reps = prev?.reps ?? ex.target?.repMax ?? null;
      if (s.weightKg == null && prev?.weightKg != null && x && (x.tracking === "weight_reps" || x.tracking === "weight_duration" || x.tracking === "weight_distance")) fill.weightKg = prev.weightKg;
      if (s.durationS == null && (ex.target?.durationS || prev?.durationS)) fill.durationS = ex.target?.durationS ?? prev?.durationS ?? null;
      if (s.distanceM == null && prev?.distanceM != null) fill.distanceM = prev.distanceM;
      updateSet(i, si, fill);
      if (x && !isLogged({ ...s, ...fill } as LoggedSet, x.tracking)) {
        updateSet(i, si, { done: false });
        setError(`Enter ${x.tracking.includes("distance") ? "a distance" : x.tracking.includes("duration") ? "a time" : "reps"} for that set first.`);
        return;
      }
      setError(null);
      // superset: rest only after the last exercise of the group
      const next = exercises[i + 1];
      const inSuperset = ex.superset != null && next?.superset === ex.superset;
      if (!inSuperset) startRest(ex.restS || p.defaultRestS);
    } else updateSet(i, si, { done: false });
  };

  const addSet = (i: number) =>
    update(i, (e) => {
      const last = e.sets[e.sets.length - 1];
      return { ...e, sets: [...e.sets, emptySet({ kind: last?.kind === "warmup" ? "working" : (last?.kind ?? "working"), weightKg: last?.weightKg ?? e.target?.weightKg ?? null, reps: last?.reps ?? null, durationS: last?.durationS ?? null })] };
    });

  const addWarmups = (i: number) =>
    update(i, (e) => {
      const work = e.sets.find((s) => s.kind !== "warmup")?.weightKg ?? e.target?.weightKg;
      if (!work) return e;
      const x = lib.get(e.exerciseId);
      const bar = x?.equipment === "ez_bar" ? 10 : x?.equipment === "trap_bar" ? 25 : 20;
      const w = warmupSets(work, { bar: p.unit === "lb" ? fromUnit(45, "lb") : bar, step: p.unit === "lb" ? fromUnit(5, "lb") : 2.5 });
      return { ...e, sets: [...w.map((s) => emptySet({ kind: "warmup", weightKg: s.weightKg, reps: s.reps })), ...e.sets.filter((s) => s.kind !== "warmup" || s.done)] };
    });

  const addExercises = (ids: string[]) =>
    setExercises((xs) => [
      ...xs,
      ...ids.map((id) => {
        const prev = p.previous[id];
        const x = lib.get(id);
        const n = prev?.filter((s) => s.kind !== "warmup").length || 3;
        return {
          exerciseId: id,
          restS: x?.mechanic === "isolation" ? Math.min(90, p.defaultRestS) : p.defaultRestS,
          target: null,
          notes: null,
          sets: Array.from({ length: n }, () => emptySet()),
        } satisfies WorkoutExercise;
      }),
    ]);

  const swap = (i: number, id: string) => update(i, (e) => ({ ...e, exerciseId: id, target: null, sets: e.sets.map((s) => ({ ...s, done: false, weightKg: null })) }));
  const move = (i: number, d: -1 | 1) =>
    setExercises((xs) => {
      const j = i + d;
      if (j < 0 || j >= xs.length) return xs;
      const out = [...xs];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });

  const toggleSuperset = (i: number) =>
    setExercises((xs) => {
      const out = xs.map((e) => ({ ...e }));
      const a = out[i];
      const b = out[i + 1];
      if (!b) return xs;
      if (a.superset != null && a.superset === b.superset) {
        b.superset = null;
        if (!out.some((e, k) => k !== i && e.superset === a.superset)) a.superset = null;
      } else {
        const g = a.superset ?? Math.max(0, ...out.map((e) => e.superset ?? 0)) + 1;
        a.superset = g;
        b.superset = g;
      }
      return out;
    });

  const doneSets = exercises.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
  const unticked = exercises.reduce((n, e) => n + e.sets.filter((s) => !s.done && (s.reps != null || s.durationS != null) && s.kind !== "warmup").length, 0);
  const volume = exercises.reduce((v, e) => {
    const x = lib.get(e.exerciseId);
    if (!x || x.tracking !== "weight_reps") return v;
    return v + e.sets.filter((s) => s.done && s.kind !== "warmup").reduce((a, s) => a + (s.weightKg ?? 0) * (s.reps ?? 0), 0);
  }, 0);
  const elapsed = Math.max(0, Math.round((now - Date.parse(startedAt)) / 1000));

  const finish = () =>
    startSave(async () => {
      setError(null);
      const res = await finishWorkoutAction({
        sessionId: p.sessionId,
        routineId: p.routineId,
        title,
        date: p.date,
        startedAt,
        exercises,
        notes: notes.trim() || null,
        rpe,
      });
      if (res.error || !res.id) return setError(res.error ?? "Could not save");
      clearDraft();
      startNavProgress();
      router.replace(`/strength/sessions/${res.id}?done=1`);
    });

  const discard = () => {
    if (!confirm("Discard this workout? Sets you logged are lost.")) return;
    clearDraft();
    startNavProgress();
    router.replace("/strength");
  };

  if (other) {
    return (
      <div className="card rise space-y-4 p-5">
        <p className="text-[1.0625rem] font-semibold">You have a workout in progress</p>
        <p className="text-sm text-muted">
          “{other.title}”, started {new Date(other.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Finish it first, or discard it and start this one.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              startNavProgress();
              router.replace(resumeHref(other));
            }}
          >
            Resume it
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              clearDraft();
              setOther(null);
            }}
          >
            Discard and start this one
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-24">
      <div className="sticky top-0 z-30 -mx-4 mb-3 flex items-center gap-3 border-b border-[var(--hairline)] bg-bg/85 px-4 py-2.5 backdrop-blur-xl md:-mx-10 md:px-10">
        <div className="min-w-0 flex-1">
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Workout name" className="w-full truncate bg-transparent text-[1.0625rem] font-semibold outline-none" />
          <p className="tabular text-xs text-muted">
            {fmtClock(elapsed)} · {doneSets} {doneSets === 1 ? "set" : "sets"} · {fmtWeight(volume, p.unit)} {p.unit}
          </p>
        </div>
        <button type="button" className="btn btn-sm btn-accent" onClick={() => setFinishing(true)} disabled={!doneSets}>
          Finish
        </button>
      </div>

      {error && !finishing && (
        <p role="alert" className="sticky top-16 z-30 mb-3 rounded-xl bg-surface-3 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {p.note && <p className="mb-3 rounded-xl bg-strength/10 px-3 py-2 text-xs leading-snug text-fg-2">{p.note}</p>}

      <div className="space-y-3">
        {exercises.map((ex, i) => {
          const x = lib.get(ex.exerciseId);
          const linked = ex.superset != null && (exercises[i - 1]?.superset === ex.superset || exercises[i + 1]?.superset === ex.superset);
          return (
            <ExerciseCard
              key={`${ex.exerciseId}-${i}`}
              ex={ex}
              x={x}
              unit={p.unit}
              previous={p.previous[ex.exerciseId] ?? []}
              superset={linked ? ex.superset! : null}
              first={i === 0}
              last={i === exercises.length - 1}
              linkedToNext={ex.superset != null && exercises[i + 1]?.superset === ex.superset}
              onSet={(si, patch) => updateSet(i, si, patch)}
              onToggle={(si) => toggleDone(i, si)}
              onAddSet={() => addSet(i)}
              onRemoveSet={(si) => update(i, (e) => ({ ...e, sets: e.sets.filter((_, k) => k !== si) }))}
              onWarmups={() => addWarmups(i)}
              onRest={(s) => update(i, (e) => ({ ...e, restS: s }))}
              onNotes={(t) => update(i, (e) => ({ ...e, notes: t }))}
              onMove={(d) => move(i, d)}
              onSwap={() => setPicker({ mode: "swap", index: i })}
              onRemove={() => setExercises((xs) => xs.filter((_, k) => k !== i))}
              onSuperset={() => toggleSuperset(i)}
            />
          );
        })}
      </div>

      <button type="button" className="btn btn-secondary btn-block mt-3" onClick={() => setPicker({ mode: "add" })}>
        <Plus size={18} /> Add exercise
      </button>
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes for this workout" className="input mt-3 min-h-20" aria-label="Workout notes" />
      <button type="button" className="mt-4 w-full py-3 text-sm font-medium text-danger" onClick={discard}>
        Discard workout
      </button>

      {rest && (
        <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 px-3 md:bottom-4 md:left-60">
          <div className="mx-auto flex max-w-lg items-center gap-3 overflow-hidden rounded-2xl bg-fg px-4 py-3 text-bg shadow-[var(--shadow-pop)]">
            <div className="relative flex-1">
              <p className="text-xs opacity-70">{restLeft === 0 ? "Rest done, next set" : "Rest"}</p>
              <p className="tabular text-2xl font-bold">{fmtClock(restLeft)}</p>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-bg/20">
                <div className="h-full bg-strength transition-[width] duration-500" style={{ width: `${(restLeft / Math.max(1, rest.total)) * 100}%` }} />
              </div>
            </div>
            <button type="button" className="rounded-lg px-2 py-2 text-sm font-semibold" onClick={() => setRest((r) => r && { ...r, until: Math.max(Date.now(), r.until - 15_000) })} aria-label="15 seconds less">
              −15
            </button>
            <button type="button" className="rounded-lg px-2 py-2 text-sm font-semibold" onClick={() => setRest((r) => r && { ...r, until: r.until + 15_000, total: r.total + 15 })} aria-label="15 seconds more">
              +15
            </button>
            <button
              type="button"
              className="rounded-lg p-2"
              aria-label={rest.paused ? "Resume rest" : "Pause rest"}
              onClick={() => setRest((r) => (r ? (r.paused ? { ...r, until: r.until + (Date.now() - r.paused), paused: null } : { ...r, paused: Date.now() }) : r))}
            >
              {rest.paused ? <Play size={18} /> : <Pause size={18} />}
            </button>
            <button type="button" className="rounded-lg p-2" onClick={() => setRest(null)} aria-label="Skip rest">
              <SkipForward size={18} />
            </button>
          </div>
        </div>
      )}

      {finishing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center" onClick={() => !saving && setFinishing(false)}>
          <div className="w-full max-w-md rounded-t-3xl bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-[1.0625rem] font-semibold">Finish workout?</p>
            <p className="mt-1 text-sm text-muted">
              {doneSets} {doneSets === 1 ? "set" : "sets"} in {fmtClock(elapsed)}.
              {unticked > 0 && ` ${unticked} set${unticked > 1 ? "s" : ""} with numbers aren't ticked off and won't be saved.`}
            </p>
            <p className="label mt-4 mb-2">How hard was it overall? (optional)</p>
            <div className="grid grid-cols-10 gap-1">
              {Array.from({ length: 10 }, (_, k) => k + 1).map((n) => (
                <button key={n} type="button" aria-pressed={rpe === n} onClick={() => setRpe(rpe === n ? null : n)} className={clsx("tabular h-9 rounded-lg text-sm font-semibold", rpe === n ? "bg-strength text-bg" : "bg-surface-2")}>
                  {n}
                </button>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[0.6875rem] text-muted">
              <span>Easy</span>
              <span>All out</span>
            </div>
            {error && <p className="mt-3 text-sm text-danger">{error}</p>}
            <div className="mt-5 flex gap-2">
              <button type="button" className="btn btn-secondary flex-1" onClick={() => setFinishing(false)} disabled={saving}>
                Keep going
              </button>
              <button type="button" className="btn btn-accent flex-1" onClick={finish} disabled={saving} aria-busy={saving}>
                Save workout
              </button>
            </div>
          </div>
        </div>
      )}

      <ExercisePicker
        open={!!picker}
        onClose={() => setPicker(null)}
        custom={p.custom}
        recent={p.recent}
        single={picker?.mode === "swap"}
        title={picker?.mode === "swap" ? "Replace exercise" : "Add exercises"}
        onPick={(ids) => {
          if (picker?.mode === "swap") swap(picker.index, ids[0]);
          else addExercises(ids);
        }}
      />
    </div>
  );
}

/** Last time's matching set: warm-ups line up with warm-ups, the second working set with the second. */
function previousFor(sets: LoggedSet[], previous: LoggedSet[], si: number): LoggedSet | undefined {
  const warm = sets[si].kind === "warmup";
  const nth = sets.slice(0, si).filter((s) => (s.kind === "warmup") === warm).length;
  return previous.filter((s) => (s.kind === "warmup") === warm)[nth];
}

export function resumeHref(d: Pick<Draft, "sessionId" | "routineId">) {
  return d.sessionId ? `/strength/workout?session=${d.sessionId}` : d.routineId ? `/strength/workout?routine=${d.routineId}` : "/strength/workout";
}

function prevText(s: LoggedSet | undefined, x: Exercise | undefined, unit: WeightUnit): string {
  if (!s || !x) return "–";
  switch (x.tracking) {
    case "weight_reps":
      return `${fmtWeight(s.weightKg, unit)} × ${s.reps ?? "–"}`;
    case "bodyweight":
    case "assisted":
      return s.weightKg ? `${x.tracking === "assisted" ? "−" : "+"}${fmtWeight(s.weightKg, unit)} × ${s.reps ?? "–"}` : `${s.reps ?? "–"}`;
    case "reps":
      return `${s.reps ?? "–"}`;
    case "duration":
      return fmtClock(s.durationS);
    case "weight_duration":
      return `${fmtWeight(s.weightKg, unit)} · ${fmtClock(s.durationS)}`;
    case "weight_distance":
      return `${fmtWeight(s.weightKg, unit)} · ${s.distanceM ?? "–"} m`;
    case "distance_duration":
      return `${s.distanceM ?? "–"} m · ${fmtClock(s.durationS)}`;
  }
}

function ExerciseCard({
  ex,
  x,
  unit,
  previous,
  superset,
  first,
  last,
  linkedToNext,
  onSet,
  onToggle,
  onAddSet,
  onRemoveSet,
  onWarmups,
  onRest,
  onNotes,
  onMove,
  onSwap,
  onRemove,
  onSuperset,
}: {
  ex: WorkoutExercise;
  x: Exercise | undefined;
  unit: WeightUnit;
  previous: LoggedSet[];
  superset: number | null;
  first: boolean;
  last: boolean;
  linkedToNext: boolean;
  onSet: (si: number, patch: Partial<LoggedSet>) => void;
  onToggle: (si: number) => void;
  onAddSet: () => void;
  onRemoveSet: (si: number) => void;
  onWarmups: () => void;
  onRest: (s: number) => void;
  onNotes: (t: string) => void;
  onMove: (d: -1 | 1) => void;
  onSwap: () => void;
  onRemove: () => void;
  onSuperset: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [plates, setPlates] = useState(false);
  const tracking = x?.tracking ?? "weight_reps";
  const hasWeight = tracking === "weight_reps" || tracking === "weight_duration" || tracking === "weight_distance" || tracking === "bodyweight" || tracking === "assisted";
  const hasReps = tracking === "weight_reps" || tracking === "bodyweight" || tracking === "assisted" || tracking === "reps";
  const hasTime = tracking === "duration" || tracking === "weight_duration" || tracking === "distance_duration";
  const hasDist = tracking === "weight_distance" || tracking === "distance_duration";
  const barbell = x && ["barbell", "smith", "trap_bar", "ez_bar"].includes(x.equipment);
  const weightLabel = tracking === "bodyweight" ? `+${unit}` : tracking === "assisted" ? `−${unit}` : unit;
  const cols = ["2rem", "minmax(3.5rem,1fr)", ...(hasWeight ? ["minmax(3.25rem,1fr)"] : []), ...(hasReps ? ["minmax(3rem,1fr)"] : []), ...(hasDist ? ["minmax(3.25rem,1fr)"] : []), ...(hasTime ? ["minmax(3.25rem,1fr)"] : []), "2.5rem"].join(" ");
  let working = 0;
  const topWeight = ex.sets.filter((s) => s.kind !== "warmup").map((s) => s.weightKg ?? 0).reduce((a, b) => Math.max(a, b), 0);

  return (
    <section className={clsx("card relative p-4", superset != null && "border-l-4 border-l-strength")}>
      {superset != null && <span className="absolute -top-2.5 left-3 rounded-full bg-strength px-2 py-0.5 text-[0.625rem] font-bold text-bg">Superset</span>}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[1rem] font-semibold text-strength">{x?.name ?? "Deleted exercise"}</h3>
          <p className="truncate text-xs text-muted">
            {x ? EQUIPMENT_LABEL[x.equipment] : ""}
            {x?.unilateral ? " · each side" : ""}
            {ex.target ? ` · target ${ex.target.durationS ? fmtClock(ex.target.durationS) : ex.target.repMin === ex.target.repMax ? ex.target.repMin : `${ex.target.repMin}–${ex.target.repMax}`}${ex.target.weightKg ? ` @ ${fmtWeight(ex.target.weightKg, unit)} ${unit}` : ""}` : ""}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm -mr-2 px-2" onClick={() => setMenu(!menu)} aria-label="Exercise options" aria-expanded={menu}>
          <MoreHorizontal size={18} />
        </button>
      </div>
      {ex.target?.reason && <p className="mt-1.5 text-xs leading-snug text-fg-2">{ex.target.reason}</p>}
      {x?.cue && !ex.target?.reason && <p className="mt-1.5 text-xs leading-snug text-muted">{x.cue}</p>}

      {menu && (
        <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl bg-surface-2/60 p-2 text-sm">
          <button type="button" className="chip justify-start" onClick={onSwap}>
            <Repeat size={14} /> Replace
          </button>
          {hasWeight && barbell && (
            <button type="button" className="chip justify-start" onClick={onWarmups}>
              <Flame size={14} /> Warm-up sets
            </button>
          )}
          {barbell && (
            <button type="button" className="chip justify-start" aria-pressed={plates} onClick={() => setPlates(!plates)}>
              Plates
            </button>
          )}
          {!last && (
            <button type="button" className="chip justify-start" aria-pressed={linkedToNext} onClick={onSuperset}>
              Superset with next
            </button>
          )}
          {!first && (
            <button type="button" className="chip justify-start" onClick={() => onMove(-1)}>
              <ArrowUp size={14} /> Move up
            </button>
          )}
          {!last && (
            <button type="button" className="chip justify-start" onClick={() => onMove(1)}>
              <ArrowDown size={14} /> Move down
            </button>
          )}
          <label className="chip col-span-2 justify-between">
            <span className="inline-flex items-center gap-1">
              <Timer size={14} /> Rest
            </span>
            <select value={ex.restS} onChange={(e) => onRest(Number(e.target.value))} className="bg-transparent text-right font-semibold outline-none">
              {[0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300].map((s) => (
                <option key={s} value={s}>
                  {s ? fmtClock(s) : "Off"}
                </option>
              ))}
            </select>
          </label>
          <input value={ex.notes ?? ""} onChange={(e) => onNotes(e.target.value)} placeholder="Note (seat height, grip…)" className="input input-sm col-span-2" aria-label="Exercise note" />
          <button type="button" className="chip col-span-2 justify-start text-danger" onClick={onRemove}>
            <Trash2 size={14} /> Remove exercise
          </button>
        </div>
      )}
      {!menu && ex.notes && <p className="mt-1.5 text-xs text-muted italic">{ex.notes}</p>}

      {plates && barbell && topWeight > 0 && <PlateHelp kg={topWeight} unit={unit} bar={x?.equipment === "ez_bar" ? 10 : x?.equipment === "trap_bar" ? 25 : 20} />}

      <div className="mt-3 grid items-center gap-x-1.5 gap-y-1.5 text-center" style={{ gridTemplateColumns: cols }}>
        <span className="label">Set</span>
        <span className="label">Previous</span>
        {hasWeight && <span className="label">{weightLabel}</span>}
        {hasReps && <span className="label">Reps</span>}
        {hasDist && <span className="label">m</span>}
        {hasTime && <span className="label">Time</span>}
        <span />
        {ex.sets.map((s, si) => {
          if (s.kind !== "warmup") working++;
          const prev = previousFor(ex.sets, previous, si);
          return (
            <SetRow key={si}>
              <button
                type="button"
                onClick={() => onSet(si, { kind: SET_KINDS[(SET_KINDS.indexOf(s.kind) + 1) % SET_KINDS.length] })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onRemoveSet(si);
                }}
                title={`${SET_KIND_LABEL[s.kind]}: tap to change type`}
                aria-label={`Set ${si + 1}, ${SET_KIND_LABEL[s.kind]}. Tap to change type.`}
                className={clsx(
                  "tabular h-9 rounded-lg text-sm font-bold",
                  s.kind === "warmup" ? "text-warn" : s.kind === "drop" ? "text-pace" : s.kind === "failure" ? "text-danger" : "text-fg",
                  s.done ? "bg-good/15" : "bg-surface-2/60",
                )}
              >
                {SET_KIND_SHORT[s.kind] || working}
              </button>
              <button
                type="button"
                className="tabular truncate text-xs text-muted"
                onClick={() => prev && onSet(si, { weightKg: prev.weightKg, reps: prev.reps, durationS: prev.durationS, distanceM: prev.distanceM })}
                aria-label="Copy last time's numbers"
              >
                {prevText(prev, x, unit)}
              </button>
              {hasWeight && (
                <NumInput
                  label="Weight"
                  value={s.weightKg == null ? null : toUnit(s.weightKg, unit)}
                  onChange={(v) => onSet(si, { weightKg: v == null ? null : fromUnit(v, unit) })}
                  placeholder={ex.target?.weightKg ? fmtWeight(ex.target.weightKg, unit) : tracking === "bodyweight" ? "0" : unit}
                  className={s.done ? "bg-good/10" : undefined}
                />
              )}
              {hasReps && (
                <NumInput
                  label="Reps"
                  decimals={false}
                  value={s.reps}
                  onChange={(v) => onSet(si, { reps: v == null ? null : Math.round(v) })}
                  placeholder={ex.target ? (ex.target.repMin === ex.target.repMax ? String(ex.target.repMin) : `${ex.target.repMin}-${ex.target.repMax}`) : (prev?.reps?.toString() ?? "reps")}
                  className={s.done ? "bg-good/10" : undefined}
                />
              )}
              {hasDist && <NumInput label="Distance in metres" decimals={false} value={s.distanceM} onChange={(v) => onSet(si, { distanceM: v })} placeholder="m" />}
              {hasTime && <DurationInput label="Time" value={s.durationS} onChange={(v) => onSet(si, { durationS: v })} />}
              <button
                type="button"
                onClick={() => onToggle(si)}
                aria-pressed={s.done}
                aria-label={s.done ? "Set done. Tap to undo." : "Mark set done"}
                className={clsx("flex h-9 items-center justify-center rounded-lg transition active:scale-90", s.done ? "bg-good text-bg" : "bg-surface-2 text-subtle")}
              >
                <Check size={18} strokeWidth={3} />
              </button>
            </SetRow>
          );
        })}
      </div>
      <div className="mt-2.5 flex gap-2">
        <button type="button" className="btn btn-secondary btn-sm flex-1" onClick={onAddSet}>
          <Plus size={16} /> Add set
        </button>
        {ex.sets.length > 0 && !ex.sets[ex.sets.length - 1].done && (
          <button type="button" className="btn btn-ghost btn-sm px-3 text-muted" onClick={() => onRemoveSet(ex.sets.length - 1)} aria-label="Remove last set">
            <X size={16} />
          </button>
        )}
      </div>
    </section>
  );
}

const SetRow = ({ children }: { children: React.ReactNode }) => <>{children}</>;

function PlateHelp({ kg, unit, bar }: { kg: number; unit: WeightUnit; bar: number }) {
  const [open, setOpen] = useState(true);
  const total = toUnit(kg, unit);
  const barU = unit === "lb" ? (bar === 20 ? 45 : bar === 10 ? 25 : 55) : bar;
  const r = platesPerSide(total, barU, unit === "lb" ? DEFAULT_PLATES_LB : DEFAULT_PLATES_KG);
  return (
    <div className="mt-3 rounded-xl bg-surface-2/60 p-3 text-xs">
      <button type="button" className="flex w-full items-center justify-between font-semibold" onClick={() => setOpen(!open)}>
        Plates for {fmtWeight(kg, unit)} {unit} ({barU} {unit} bar)
        <ChevronDown size={14} className={clsx("transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="text-muted">Each side:</span>
          {r.plates.length ? r.plates.map((pl, i) => <span key={i} className="tabular rounded-md bg-surface px-1.5 py-0.5 font-semibold">{pl}</span>) : <span className="text-muted">just the bar</span>}
          {r.rest > 0 && <span className="text-warn">({r.rest} {unit} can&apos;t be made with standard plates)</span>}
        </div>
      )}
    </div>
  );
}
