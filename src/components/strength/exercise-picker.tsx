"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { Check, Plus, Search, X } from "lucide-react";
import Link from "@/components/link";
import { EXERCISES } from "@/lib/strength/exercises";
import { filterExercises } from "@/lib/strength/library";
import { BODY_PARTS, BODY_PART_LABEL, EQUIPMENT, EQUIPMENT_LABEL, MUSCLE_LABEL, type BodyPart, type Equipment, type Exercise } from "@/lib/strength/types";

/** Search and filter controls shared by the library page and the picker. */
export function useExerciseFilter(custom: Exercise[], recent: string[] = []) {
  const [query, setQuery] = useState("");
  const [part, setPart] = useState<BodyPart | null>(null);
  const [equipment, setEquipment] = useState<Equipment | null>(null);
  const [mine, setMine] = useState(false);
  const all = useMemo(() => [...custom, ...EXERCISES], [custom]);
  const recentSet = useMemo(() => new Set(recent), [recent]);
  const list = useMemo(() => {
    const out = filterExercises(all, { query, bodyPart: part, equipment, ids: mine ? recentSet : null });
    // with no search, exercises you've done come first
    if (!query && recent.length && !mine) {
      const rank = new Map(recent.map((id, i) => [id, i]));
      return [...out].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    }
    return out;
  }, [all, query, part, equipment, mine, recentSet, recent]);
  return { query, setQuery, part, setPart, equipment, setEquipment, mine, setMine, list, total: all.length };
}

export function FilterBar({ f, hasHistory }: { f: ReturnType<typeof useExerciseFilter>; hasHistory: boolean }) {
  return (
    <div className="space-y-2.5">
      <label className="relative block">
        <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle" />
        <input
          type="search"
          value={f.query}
          onChange={(e) => f.setQuery(e.target.value)}
          placeholder={`Search ${f.total} exercises`}
          className="input pl-9"
          aria-label="Search exercises"
          autoComplete="off"
        />
      </label>
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        {hasHistory && (
          <button type="button" className="chip shrink-0" aria-pressed={f.mine} onClick={() => f.setMine(!f.mine)}>
            Done before
          </button>
        )}
        {BODY_PARTS.map((p) => (
          <button key={p} type="button" className="chip shrink-0" aria-pressed={f.part === p} onClick={() => f.setPart(f.part === p ? null : p)}>
            {BODY_PART_LABEL[p]}
          </button>
        ))}
      </div>
      <select className="input input-sm" value={f.equipment ?? ""} onChange={(e) => f.setEquipment((e.target.value || null) as Equipment | null)} aria-label="Equipment">
        <option value="">All equipment</option>
        {EQUIPMENT.map((q) => (
          <option key={q} value={q}>
            {EQUIPMENT_LABEL[q]}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ExerciseLine({ x, right }: { x: Exercise; right?: React.ReactNode }) {
  return (
    <>
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-[0.625rem] text-[0.6875rem] font-bold"
        style={{ color: "var(--strength)", background: "color-mix(in srgb, var(--strength) 14%, transparent)" }}
        aria-hidden
      >
        {x.name
          .split(/\s+/)
          .filter((w) => /^[A-Za-z]/.test(w))
          .slice(0, 2)
          .map((w) => w[0].toUpperCase())
          .join("")}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9375rem] font-semibold">{x.name}</span>
        <span className="block truncate text-xs text-muted">
          {x.primary.map((m) => MUSCLE_LABEL[m]).join(", ")} · {EQUIPMENT_LABEL[x.equipment]}
          {x.custom ? " · yours" : ""}
        </span>
      </span>
      {right}
    </>
  );
}

/**
 * Full-screen sheet to pick one or more exercises, with search and body-part and equipment filters.
 * `single` returns on the first tap (for swapping an exercise).
 */
export function ExercisePicker({
  open,
  onClose,
  onPick,
  custom,
  recent = [],
  single = false,
  title = "Add exercises",
  allowNew = true,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (ids: string[]) => void;
  custom: Exercise[];
  recent?: string[];
  single?: boolean;
  title?: string;
  /** creating an exercise leaves the page: off where that would lose your work */
  allowNew?: boolean;
}) {
  const f = useExerciseFilter(custom, recent);
  const [picked, setPicked] = useState<string[]>([]);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setPicked([]);
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open]);

  const toggle = (id: string) => {
    if (single) {
      onPick([id]);
      onClose();
      return;
    }
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className="m-0 h-dvh max-h-none w-full max-w-none bg-bg p-0 text-fg backdrop:bg-black/40 md:m-auto md:h-[85dvh] md:max-w-lg md:rounded-3xl md:shadow-[var(--shadow-pop)]"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
          <button type="button" className="btn btn-ghost btn-sm -ml-2 px-2" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
          <h2 className="text-[1.0625rem] font-semibold">{title}</h2>
          {allowNew ? (
            <Link href="/strength/exercises/new" className="btn btn-ghost btn-sm -mr-2 px-2 text-accent" aria-label="Create exercise">
              <Plus size={18} /> New
            </Link>
          ) : (
            <span className="w-9" />
          )}
        </div>
        <div className="px-4 pb-2">
          <FilterBar f={f} hasHistory={recent.length > 0} />
        </div>
        <ul className="divide-hairline flex-1 overflow-y-auto px-2 pb-28" aria-label="Exercises">
          {f.list.slice(0, 200).map((x) => {
            const on = picked.includes(x.id);
            return (
              <li key={x.id}>
                <button
                  type="button"
                  onClick={() => toggle(x.id)}
                  aria-pressed={single ? undefined : on}
                  className={clsx("flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-surface-2/60", on && "bg-surface-2")}
                >
                  <ExerciseLine
                    x={x}
                    right={
                      !single && (
                        <span className={clsx("flex size-6 shrink-0 items-center justify-center rounded-full border-2", on ? "border-strength bg-strength text-bg" : "border-surface-3")}>
                          {on && <Check size={14} strokeWidth={3} />}
                        </span>
                      )
                    }
                  />
                </button>
              </li>
            );
          })}
          {f.list.length === 0 && (
            <li className="px-3 py-10 text-center text-sm text-muted">
              Nothing matches.{" "}
              <Link href="/strength/exercises/new" className="font-medium text-accent">
                Create your own exercise
              </Link>
            </li>
          )}
          {f.list.length > 200 && <li className="px-3 py-4 text-center text-xs text-muted">Showing 200 of {f.list.length}. Search or filter to narrow it down.</li>}
        </ul>
        {!single && (
          <div className="absolute inset-x-0 bottom-0 border-t border-[var(--hairline)] bg-bg/90 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur">
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={!picked.length}
              onClick={() => {
                onPick(picked);
                onClose();
              }}
            >
              {picked.length ? `Add ${picked.length} exercise${picked.length > 1 ? "s" : ""}` : "Pick exercises"}
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}

