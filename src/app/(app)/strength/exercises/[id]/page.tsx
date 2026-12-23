import { notFound } from "next/navigation";
import Link from "@/components/link";
import { Trophy } from "lucide-react";
import { Badge, Card, CardHeader, PageHeader, Stat } from "@/components/ui";
import { SubmitButton } from "@/components/feedback/submit-button";
import { ExerciseChart, type ExercisePoint } from "@/components/strength/exercise-chart";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { fetchAll } from "@/lib/db/paginate";
import { formatDay } from "@/lib/dates";
import { bodyParts, substitutes } from "@/lib/strength/library";
import { e1rm, effectiveLoad, emptyRecords, fmtClock, fmtWeight, RECORD_LABEL, recordKinds, updateRecords, weightForReps, type RecordKind } from "@/lib/strength/math";
import { loadBodyweight, loadLibrary, loadModes } from "@/lib/strength/service";
import { BODY_PART_LABEL, EQUIPMENT_LABEL, MUSCLE_LABEL, PATTERN_LABEL, TRACKING_LABEL, type LoggedSet } from "@/lib/strength/types";
import { archiveCustomExerciseAction } from "../../actions";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function ExercisePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const [lib, modes, bw] = await Promise.all([loadLibrary(db, user.id), loadModes(db, user.id), loadBodyweight(db, user.id)]);
  const x = lib.get(decodeURIComponent(id));
  if (!x) notFound();
  const unit = modes.unit;
  const rows = await fetchAll<any>((a, b) =>
    db.from("strength_sets").select("id, session_id, date, set_index, kind, weight_kg, reps, duration_s, distance_m, is_pr").eq("user_id", user.id).eq("exercise_id", x.id).order("date").order("set_index").order("id").range(a, b),
  );

  // per session: the best of each metric, oldest first
  const bySession = new Map<string, { date: string; sets: (LoggedSet & { isPr: boolean })[] }>();
  for (const r of rows) {
    const s = bySession.get(r.session_id) ?? { date: r.date as string, sets: [] as (LoggedSet & { isPr: boolean })[] };
    s.sets.push({ kind: r.kind, weightKg: r.weight_kg, reps: r.reps, durationS: r.duration_s, distanceM: r.distance_m, rpe: null, done: true, isPr: r.is_pr });
    bySession.set(r.session_id, s);
  }
  const sessions = [...bySession.entries()].map(([sid, s]) => ({ id: sid, ...s })).sort((a, b) => a.date.localeCompare(b.date));
  const records = emptyRecords();
  const recordDate: Partial<Record<RecordKind, string>> = {};
  const points: ExercisePoint[] = sessions.map((s) => {
    const work = s.sets.filter((z) => z.kind !== "warmup");
    for (const z of work) {
      const before = { ...records };
      updateRecords(records, z, x.tracking, bw);
      for (const k of Object.keys(records) as RecordKind[]) if (records[k] !== before[k]) recordDate[k] = s.date;
    }
    const loads = work.map((z) => effectiveLoad(x.tracking, z.weightKg, bw));
    const e = work.map((z, i) => e1rm(loads[i], z.reps)).filter((v): v is number => v != null);
    const vol = work.reduce((a, z, i) => a + (loads[i] ?? 0) * (z.reps ?? 0), 0);
    return {
      date: s.date,
      e1rm: e.length ? Math.max(...e) : null,
      top: work.some((z) => z.weightKg) ? Math.max(...work.map((z) => z.weightKg ?? 0)) : null,
      volume: vol || null,
      reps: work.some((z) => z.reps) ? Math.max(...work.map((z) => z.reps ?? 0)) : null,
      duration: work.some((z) => z.durationS) ? Math.max(...work.map((z) => z.durationS ?? 0)) : null,
      distance: work.some((z) => z.distanceM) ? Math.max(...work.map((z) => z.distanceM ?? 0)) : null,
    };
  });
  const kinds = recordKinds(x);
  const metrics = (
    x.tracking === "weight_reps"
      ? ["e1rm", "top", "volume", "reps"]
      : x.tracking === "bodyweight"
        ? ["reps", ...(bw != null ? ["e1rm"] : []), "top"]
        : x.tracking === "duration"
          ? ["duration"]
          : x.tracking === "weight_duration"
            ? ["top", "duration"]
            : x.tracking === "weight_distance"
              ? ["top", "distance"]
              : x.tracking === "distance_duration"
                ? ["distance", "duration"]
                : ["reps"]
  ) as ("e1rm" | "top" | "volume" | "reps" | "duration" | "distance")[];
  const fmtRecord = (k: RecordKind) => {
    const v = records[k];
    if (v == null) return "–";
    if (k === "longestS") return fmtClock(v);
    if (k === "furthestM") return `${Math.round(v)} m`;
    if (k === "mostReps") return String(v);
    return `${fmtWeight(Math.round(v * 10) / 10, unit)} ${unit}`;
  };
  const subs = substitutes(lib, x).slice(0, 6);
  const best = records.bestE1rm;

  return (
    <>
      <PageHeader title={x.name} eyebrow={bodyParts(x).map((b) => BODY_PART_LABEL[b]).join(" · ")} back={{ href: "/strength/exercises", label: "Exercises" }} />
      <div className="stagger space-y-3">
        <Card>
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="muted">{EQUIPMENT_LABEL[x.equipment]}</Badge>
            <Badge tone="muted">{PATTERN_LABEL[x.pattern]}</Badge>
            <Badge tone="muted">{x.mechanic === "compound" ? "Compound" : "Isolation"}</Badge>
            {x.unilateral && <Badge tone="muted">One side at a time</Badge>}
            {x.custom && <Badge tone="accent">Your exercise</Badge>}
          </div>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex gap-3">
              <dt className="w-24 shrink-0 text-muted">Main</dt>
              <dd>{x.primary.map((m) => MUSCLE_LABEL[m]).join(", ")}</dd>
            </div>
            {x.secondary.length > 0 && (
              <div className="flex gap-3">
                <dt className="w-24 shrink-0 text-muted">Also</dt>
                <dd>{x.secondary.map((m) => MUSCLE_LABEL[m]).join(", ")}</dd>
              </div>
            )}
            <div className="flex gap-3">
              <dt className="w-24 shrink-0 text-muted">Logs</dt>
              <dd>{TRACKING_LABEL[x.tracking]}</dd>
            </div>
          </dl>
          {x.cue && <p className="mt-4 rounded-xl bg-surface-2/60 px-3 py-2.5 text-sm leading-snug">{x.cue}</p>}
        </Card>

        {sessions.length > 0 ? (
          <>
            <Card>
              <CardHeader title="Personal records" aside={`${sessions.length} workouts`} />
              <div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-5">
                {kinds.map((k) => (
                  <Stat key={k} size="md" label={RECORD_LABEL[k]} value={fmtRecord(k)} hint={recordDate[k] ? formatDay(recordDate[k]!, { day: "numeric", month: "short", year: "numeric" }) : undefined} />
                ))}
              </div>
            </Card>
            <Card>
              <CardHeader title="Progress" />
              <div className="mt-3">
                <ExerciseChart points={points} metrics={metrics} unit={unit} />
              </div>
            </Card>
            {best != null && x.tracking === "weight_reps" && (
              <Card>
                <CardHeader title="Rep maxes" aside="estimated from your best set" />
                <div className="mt-3 grid grid-cols-4 gap-2 text-center sm:grid-cols-7">
                  {[1, 2, 3, 5, 8, 10, 12].map((r) => (
                    <div key={r} className="rounded-xl bg-surface-2/60 py-2">
                      <p className="label">{r} RM</p>
                      <p className="tabular text-sm font-semibold">{fmtWeight(Math.round(weightForReps(best, r) * 2) / 2, unit)}</p>
                    </div>
                  ))}
                </div>
              </Card>
            )}
            <Card>
              <CardHeader title="History" />
              <ul className="divide-hairline mt-2">
                {[...sessions]
                  .reverse()
                  .slice(0, 12)
                  .map((s) => (
                    <li key={s.id}>
                      <Link href={`/strength/sessions/${s.id}`} className="-mx-1 block rounded-xl px-1 py-2.5 hover:bg-surface-2/50">
                        <p className="text-xs font-semibold text-muted">{formatDay(s.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</p>
                        <p className="tabular mt-0.5 flex flex-wrap gap-x-2.5 text-sm">
                          {s.sets.map((z, i) => (
                            <span key={i} className={z.kind === "warmup" ? "text-muted" : undefined}>
                              {setText(z, x.tracking, unit)}
                              {z.isPr && <Trophy size={11} className="ml-0.5 inline text-accent" />}
                            </span>
                          ))}
                        </p>
                      </Link>
                    </li>
                  ))}
              </ul>
            </Card>
          </>
        ) : (
          <Card>
            <p className="text-sm text-muted">You haven&apos;t logged this exercise yet. Records and progress show up here after your first workout with it.</p>
          </Card>
        )}

        {subs.length > 0 && (
          <Card>
            <CardHeader title="Similar exercises" />
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {subs.map((s) => (
                <li key={s.id}>
                  <Link href={`/strength/exercises/${s.id}`} className="chip">
                    {s.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {x.custom && (
          <form action={archiveCustomExerciseAction} className="card p-4">
            <input type="hidden" name="id" value={x.id} />
            <p className="text-sm text-muted">Remove this exercise from the library. Workouts you logged with it keep their sets.</p>
            <SubmitButton className="btn btn-secondary btn-sm mt-3 text-danger">Remove exercise</SubmitButton>
          </form>
        )}
      </div>
    </>
  );
}

function setText(z: LoggedSet, tracking: string, unit: "kg" | "lb"): string {
  const w = z.weightKg ? `${fmtWeight(z.weightKg, unit)}` : "";
  switch (tracking) {
    case "weight_reps":
      return `${w || 0}×${z.reps ?? 0}`;
    case "bodyweight":
      return w ? `+${w}×${z.reps}` : `${z.reps}`;
    case "assisted":
      return w ? `−${w}×${z.reps}` : `${z.reps}`;
    case "duration":
      return fmtClock(z.durationS);
    case "weight_duration":
      return `${w}·${fmtClock(z.durationS)}`;
    case "weight_distance":
      return `${w}·${z.distanceM ?? 0}m`;
    case "distance_duration":
      return `${z.distanceM ?? 0}m·${fmtClock(z.durationS)}`;
    default:
      return `${z.reps ?? 0}`;
  }
}
