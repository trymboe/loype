"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, FileUp } from "lucide-react";
import { ButtonLink, Card, CardHeader, Stat } from "@/components/ui";
import { ExercisePicker } from "@/components/strength/exercise-picker";
import { formatDay } from "@/lib/dates";
import { makeLibrary } from "@/lib/strength/library";
import type { WeightUnit } from "@/lib/strength/math";
import { canHold, matchExercises, parseStrong, strongExercises, type StrongFile, type StrongMatch } from "@/lib/strength/strong-import";
import type { StrongImportResult } from "@/lib/strength/strong-service";
import type { Exercise } from "@/lib/strength/types";
import { importStrongAction, removeStrongAction } from "./actions";

const n = (v: number) => v.toLocaleString("en-GB").replace(/,/g, " ");
const count = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
const LONG: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };

export function StrongImport({ custom, unit, importedKeys, learned }: { custom: Exercise[]; unit: WeightUnit; importedKeys: string[]; learned: Record<string, string> }) {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [file, setFile] = useState<StrongFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosenUnit, setUnit] = useState<WeightUnit>(unit);
  const [choices, setChoices] = useState<Record<string, string | null>>({});
  const [picking, setPicking] = useState<StrongMatch | null>(null);
  const [result, setResult] = useState<StrongImportResult | null>(null);
  const [pending, start] = useTransition();

  const lib = useMemo(() => makeLibrary(custom), [custom]);
  const known = useMemo(() => new Set(importedKeys), [importedKeys]);
  const fresh = useMemo(() => file?.workouts.filter((w) => !known.has(w.key)) ?? [], [file, known]);
  const matches = useMemo(() => (file ? matchExercises(lib, strongExercises({ ...file, workouts: fresh }), learned) : []), [file, fresh, lib, learned]);
  const target = (m: StrongMatch) => (m.name in choices ? choices[m.name] : m.id);
  const check = matches.filter((m) => !m.sure);
  const own = matches.filter((m) => m.sure && !m.id);
  const matched = matches.filter((m) => m.sure && m.id);

  async function read(f: File | undefined) {
    setError(null);
    setResult(null);
    setFile(null);
    setChoices({});
    if (!f) return;
    try {
      if (f.size > 4_000_000) throw new Error("This file is too large to be a workout export.");
      const text = await f.text();
      const parsed = parseStrong(text);
      if (!parsed.workouts.length) throw new Error("There are no workouts with sets in this file.");
      setCsv(text);
      setFile(parsed);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file.");
    }
  }

  function pick(id: string) {
    if (!picking) return;
    const x = lib.get(id);
    if (x && !canHold(x.tracking, picking)) {
      setError(`${x.name} doesn't log what ${picking.name} has (${picking.weighted ? "weight" : picking.reps ? "reps" : "time"}). Pick another one.`);
      return;
    }
    setError(null);
    setChoices((c) => ({ ...c, [picking.name]: id }));
  }

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await importStrongAction({ csv, unit: file?.unit ?? chosenUnit, choices });
      if (r.error) setError(r.error);
      else if (r.result) {
        setResult(r.result);
        setFile(null);
        window.scrollTo({ top: 0 });
      }
      router.refresh();
    });

  const message = error && (
    <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
      {error}
    </p>
  );

  if (result)
    return (
      <Card>
        <p className="flex items-center gap-2 text-[1.0625rem] font-semibold">
          <Check size={20} className="text-good" /> {count(result.workouts, "workout")} imported
        </p>
        <p className="mt-1.5 text-sm text-muted">
          {count(result.sets, "set")}
          {result.newExercises > 0 && `, ${count(result.newExercises, "new exercise")}`}
          {result.known > 0 && `. ${count(result.known, "workout")} had been imported before`}
          {result.overlapping > 0 && `. ${count(result.overlapping, "workout was", "workouts were")} already logged in Løype`}.
        </p>
        <div className="mt-4 flex gap-2">
          <ButtonLink href="/progress?view=strength">See progress</ButtonLink>
          <ButtonLink href="/activities?type=strength" variant="secondary">
            All workouts
          </ButtonLink>
        </div>
      </Card>
    );

  const list = (items: StrongMatch[]) => (
    <ul className="divide-hairline mt-2">
      {items.map((m) => {
        const id = target(m);
        return (
          <li key={m.name} className="flex items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold break-words">{m.name}</span>
              <span className="flex items-center gap-1 text-xs text-muted">
                <ArrowRight size={12} className="shrink-0" />
                <span className="min-w-0 break-words">{id ? (lib.get(id)?.name ?? "Your own exercise") : "Your own exercise"}</span>
              </span>
            </span>
            <span className="tabular shrink-0 text-xs text-muted">{count(m.sets, "set")}</span>
            <span className="flex shrink-0 flex-col gap-1">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPicking(m)} aria-label={`Change the match for ${m.name}`}>
                {id ? "Change" : "Match"}
              </button>
              {id && !m.sure && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setChoices((c) => ({ ...c, [m.name]: null }))} aria-label={`Keep ${m.name} as your own exercise`}>
                  Keep own
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="stagger space-y-3">
      <Card>
        <p className="text-sm leading-relaxed text-muted">In Strong, open Profile, then Settings, and tap Export Data. Then choose the file here.</p>
        <label className="btn btn-primary btn-block mt-4 cursor-pointer focus-within:ring-2 focus-within:ring-accent">
          <FileUp size={16} /> {file ? "Choose another file" : "Choose file"}
          <input
            type="file"
            accept=".csv,text/csv,text/comma-separated-values,text/plain"
            className="sr-only"
            disabled={pending}
            onChange={(e) => {
              void read(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </Card>
      {message}

      {file && (
        <>
          <Card>
            <CardHeader title={fresh.length ? "Ready to import" : "Nothing new in this file"} aside={file.workouts.length > fresh.length ? `${n(file.workouts.length - fresh.length)} imported before` : undefined} />
            {fresh.length > 0 && (
              <>
                <div className="mt-4 grid grid-cols-3 gap-4">
                  <Stat size="md" label="Workouts" value={n(fresh.length)} />
                  <Stat size="md" label="Sets" value={n(matches.reduce((s, m) => s + m.sets, 0))} />
                  <Stat size="md" label="Exercises" value={n(matches.length)} />
                </div>
                <p className="mt-3 text-xs text-muted">
                  {formatDay(fresh[0].start.slice(0, 10), LONG)} to {formatDay(fresh[fresh.length - 1].start.slice(0, 10), LONG)}
                  {file.skippedRows > 0 && ` · ${count(file.skippedRows, "row")} could not be read`}
                </p>
                {!file.unit && (
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <span className="text-sm font-medium">Weights in the file are in</span>
                    <span className="flex gap-1.5">
                      {(["kg", "lb"] as const).map((u) => (
                        <button key={u} type="button" className="chip" aria-pressed={chosenUnit === u} onClick={() => setUnit(u)}>
                          {u}
                        </button>
                      ))}
                    </span>
                  </div>
                )}
                <button type="button" className="btn btn-accent btn-block mt-4" onClick={submit} disabled={pending} aria-busy={pending || undefined}>
                  {pending ? "Importing…" : `Import ${count(fresh.length, "workout")}`}
                </button>
              </>
            )}
          </Card>
          {check.length > 0 && (
            <Card>
              <CardHeader title="Check these" aside="best guess" />
              {list(check)}
            </Card>
          )}
          {own.length > 0 && (
            <Card>
              <CardHeader title="Kept as your own" aside={`${own.length} not in the library`} />
              {list(own)}
            </Card>
          )}
          {matched.length > 0 && (
            <Card>
              <CardHeader title="Matched" aside={`${matched.length}`} />
              {list(matched)}
            </Card>
          )}
        </>
      )}

      {!file && importedKeys.length > 0 && <RemoveImport workouts={importedKeys.length} onError={setError} />}

      <ExercisePicker open={!!picking} onClose={() => setPicking(null)} onPick={([id]) => pick(id)} custom={custom} single allowNew={false} title={picking?.name ?? "Pick exercise"} />
    </div>
  );
}

function RemoveImport({ workouts, onError }: { workouts: number; onError: (e: string | null) => void }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const remove = () =>
    start(async () => {
      const r = await removeStrongAction();
      onError(r.error ?? null);
      setAsking(false);
      router.refresh();
    });
  return (
    <Card>
      <CardHeader title={`${count(workouts, "workout")} from Strong`} />
      {asking ? (
        <div className="mt-4 flex gap-2">
          <button type="button" className="btn flex-1 bg-danger font-semibold text-white" onClick={remove} disabled={pending} aria-busy={pending || undefined}>
            Remove {count(workouts, "workout")}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setAsking(false)} disabled={pending}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-secondary btn-block mt-4" onClick={() => setAsking(true)}>
          Remove imported workouts
        </button>
      )}
    </Card>
  );
}
