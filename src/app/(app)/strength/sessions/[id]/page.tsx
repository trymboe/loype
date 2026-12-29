import { notFound } from "next/navigation";
import Link from "@/components/link";
import { CalendarDays, Pencil, Play, Watch, Repeat, Trophy } from "lucide-react";
import { Badge, ButtonLink, Card, CardHeader, PageHeader, Stat } from "@/components/ui";
import { SubmitButton } from "@/components/feedback/submit-button";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { formatDay, todayIn } from "@/lib/dates";
import { userTimezone } from "@/lib/user-tz";
import { exerciseHistory, loadLibrary, loadModes, sessionPlan } from "@/lib/strength/service";
import { exerciseName } from "@/lib/strength/library";
import { fmtClock, fmtVolume, fmtWeight, type WeightUnit } from "@/lib/strength/math";
import { buildWorkout } from "@/lib/strength/workout";
import { SET_KIND_SHORT, type Exercise, type LoggedSet, type WorkoutExercise } from "@/lib/strength/types";
import { editSessionAction, saveAsRoutineAction } from "../../actions";

export const metadata = { title: "Strength session" };
export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** With the year when it isn't this one: history goes back further than that. */
const longDay = (date: string) => formatDay(date, { weekday: "long", day: "numeric", month: "long", ...(date.slice(0, 4) === todayIn().slice(0, 4) ? {} : { year: "numeric" }) });

export default async function SessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const { id } = await params;
  const justDone = (await searchParams).done === "1";
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const { data: s } = await db.from("strength_sessions").select("*").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (!s) notFound();
  const [lib, modes] = await Promise.all([loadLibrary(db, user.id), loadModes(db, user.id)]);
  const unit = modes.unit;
  const today = todayIn(await userTimezone());

  if (s.status === "completed") {
    const { data: prRows } = await db.from("strength_sets").select("exercise_id, set_index").eq("session_id", s.id).eq("is_pr", true);
    const prs = new Set((prRows ?? []).map((r: any) => `${r.exercise_id}:${r.set_index}`));
    const prExercises = [...new Set((prRows ?? []).map((r: any) => r.exercise_id as string))];
    const exercises = (s.exercises ?? []) as WorkoutExercise[];
    return (
      <>
        <PageHeader title={s.title} eyebrow={longDay(s.date)} back={{ href: "/strength", label: "Strength" }} />
        <div className="stagger space-y-3">
          {justDone && (
            <div className="card rise relative overflow-hidden p-5">
              <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-good" />
              <p className="text-[1.125rem] font-semibold">Workout saved</p>
              <p className="mt-1 text-sm text-muted">
                {prExercises.length
                  ? `New records in ${prExercises.map((x) => exerciseName(lib, x)).join(", ")}.`
                  : "Next time's targets are updated from what you lifted today."}
              </p>
            </div>
          )}
          <Card>
            <div className="grid grid-cols-2 gap-x-5 gap-y-5 sm:grid-cols-4">
              <Stat size="md" label="Duration" value={s.duration_s ? fmtClock(s.duration_s) : "–"} />
              <Stat size="md" label="Volume" value={fmtVolume(s.total_volume_kg ?? 0, unit)} unit={unit} />
              <Stat size="md" label="Sets" value={s.set_count ?? 0} />
              <Stat size="md" label="Records" value={prRows?.length ?? 0} hint={s.rpe ? `Effort ${s.rpe}/10` : undefined} />
            </div>
            {s.watch_started_at && (
              <div className="mt-5 grid grid-cols-2 gap-x-5 gap-y-5 border-t border-[var(--hairline)] pt-4 sm:grid-cols-4">
                <Stat size="md" label="Average heart rate" value={s.avg_hr ? Math.round(s.avg_hr) : "–"} unit={s.avg_hr ? "bpm" : undefined} />
                <Stat size="md" label="Highest" value={s.max_hr ? Math.round(s.max_hr) : "–"} unit={s.max_hr ? "bpm" : undefined} />
                <Stat size="md" label="Calories" value={s.calories ?? "–"} />
              </div>
            )}
          </Card>
          {s.watch_only && (
            <Card>
              <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm">
                  <Watch size={16} className="shrink-0 text-strength" />
                  {exercises.length ? "Sets counted by your watch" : "Recorded on your watch, no sets yet"}
                </p>
                <ButtonLink href={`/strength/workout?session=${s.id}`} variant="accent">
                  <Pencil size={16} />
                  <span className="whitespace-nowrap">Log sets</span>
                </ButtonLink>
              </div>
            </Card>
          )}
          {exercises.map((ex, i) => {
            const x = lib.get(ex.exerciseId);
            return (
              <Card key={i}>
                <CardHeader title={<Link href={`/strength/exercises/${ex.exerciseId}`} className="text-strength">{x?.name ?? "Deleted exercise"}</Link>} aside={ex.sets.filter((z) => z.kind !== "warmup").length + " sets"} />
                {ex.notes && <p className="mt-1 text-xs text-muted italic">{ex.notes}</p>}
                <ol className="mt-2 space-y-1">
                  {ex.sets.map((z, si) => (
                    <li key={si} className="tabular flex items-center gap-3 text-sm">
                      <span className="w-5 text-center text-xs font-bold text-muted">{SET_KIND_SHORT[z.kind] || ex.sets.slice(0, si + 1).filter((q) => q.kind !== "warmup").length}</span>
                      <span className={z.kind === "warmup" ? "text-muted" : undefined}>{describeSet(z, x, unit)}</span>
                      {prs.has(`${ex.exerciseId}:${si}`) && (
                        <Badge tone="accent">
                          <Trophy size={11} /> Record
                        </Badge>
                      )}
                    </li>
                  ))}
                </ol>
              </Card>
            );
          })}
          {s.notes && (
            <Card>
              <CardHeader title="Notes" />
              <p className="mt-2 text-sm whitespace-pre-wrap">{s.notes}</p>
            </Card>
          )}
          <div className="flex flex-wrap gap-2">
            {s.routine_id && (
              <ButtonLink href={`/strength/workout?routine=${s.routine_id}`} variant="secondary">
                <Repeat size={16} /> Do it again
              </ButtonLink>
            )}
            {exercises.length > 0 && (
              <form action={saveAsRoutineAction}>
                <input type="hidden" name="id" value={s.id} />
                <SubmitButton className="btn btn-secondary">Save as routine</SubmitButton>
              </form>
            )}
          </div>
          <DeleteForm id={s.id} label="Delete workout" />
        </div>
      </>
    );
  }

  // planned or skipped: what's coming, with today's targets from your history
  const plan = await sessionPlan(db, user.id, s);
  const history = await exerciseHistory(db, user.id, plan.exercises.map((e) => e.exerciseId), { perExercise: 6 });
  const preview = buildWorkout(lib, plan.exercises, history, { modifier: plan.modifier, unit });
  const past = s.date < today;
  return (
    <>
      <PageHeader
        title={s.title}
        eyebrow={`${longDay(s.date)}${past && s.status === "planned" ? " · missed" : ""}`}
        back={{ href: "/plan", label: "Plan" }}
        action={
          s.status === "planned" ? (
            <ButtonLink href={`/strength/workout?session=${s.id}`} variant="accent">
              <Play size={16} /> Start
            </ButtonLink>
          ) : undefined
        }
      />
      <div className="stagger space-y-3">
        {(s.note || s.modifier !== "normal") && (
          <Card>
            <div className="flex items-center gap-2">
              <CalendarDays size={16} className="text-strength" />
              <p className="text-sm font-semibold">Why this day</p>
              {s.modifier !== "normal" && <Badge tone="warn">{s.modifier === "deload" ? "Deload" : "Lighter"}</Badge>}
              {s.status === "skipped" && <Badge>Skipped</Badge>}
            </div>
            {s.note && <p className="mt-2 text-sm leading-snug text-fg-2">{s.note}</p>}
          </Card>
        )}
        <Card>
          <CardHeader title="Exercises" aside={s.routine_id ? <Link href={`/strength/routines/${s.routine_id}`} className="font-medium text-accent">Edit routine</Link> : undefined} />
          <ul className="divide-hairline mt-2">
            {preview.map((e, i) => {
              const x = lib.get(e.exerciseId);
              const t = e.target;
              return (
                <li key={i} className="py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <Link href={`/strength/exercises/${e.exerciseId}`} className="truncate text-sm font-semibold">
                      {x?.name ?? "Deleted exercise"}
                    </Link>
                    <span className="tabular shrink-0 text-sm text-muted">
                      {e.sets.length} × {t?.durationS ? fmtClock(t.durationS) : t ? (t.repMin === t.repMax ? t.repMin : `${t.repMin}–${t.repMax}`) : ""}
                      {t?.weightKg ? ` @ ${fmtWeight(t.weightKg, unit)} ${unit}` : ""}
                    </span>
                  </div>
                  {t?.reason && <p className="mt-0.5 text-xs leading-snug text-muted">{t.reason}</p>}
                </li>
              );
            })}
          </ul>
        </Card>
        {s.status === "planned" && (
          <form action={editSessionAction} className="card flex items-end gap-2 p-4">
            <input type="hidden" name="id" value={s.id} />
            <input type="hidden" name="op" value="move" />
            <label className="min-w-0 flex-1">
              <span className="label mb-1.5 block">Move to</span>
              <input type="date" name="date" defaultValue={s.date < today ? today : s.date} min={today} className="input" required />
            </label>
            <SubmitButton className="btn btn-secondary">Move</SubmitButton>
          </form>
        )}
        <form action={editSessionAction} className="flex gap-2">
          <input type="hidden" name="id" value={s.id} />
          <input type="hidden" name="op" value={s.status === "skipped" ? "unskip" : "skip"} />
          <SubmitButton className="btn btn-secondary flex-1">
            {s.status === "skipped" ? "Put back on the plan" : "Skip this session"}
          </SubmitButton>
        </form>
        {s.source === "athlete" && <DeleteForm id={s.id} label="Remove from plan" />}
      </div>
    </>
  );
}

function DeleteForm({ id, label }: { id: string; label: string }) {
  return (
    <form action={editSessionAction} className="pt-2 text-center">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="op" value="delete" />
      <SubmitButton className="text-sm font-medium text-danger">
        {label}
      </SubmitButton>
    </form>
  );
}

function describeSet(z: LoggedSet, x: Exercise | undefined, unit: WeightUnit): string {
  const w = z.weightKg != null ? `${fmtWeight(z.weightKg, unit)} ${unit}` : "";
  const t = x?.tracking ?? "weight_reps";
  const rpe = z.rpe ? ` @ RPE ${z.rpe}` : "";
  switch (t) {
    case "weight_reps":
      return `${w || `0 ${unit}`} × ${z.reps}${rpe}`;
    case "bodyweight":
      return `${z.reps} reps${z.weightKg ? ` + ${w}` : ""}${rpe}`;
    case "assisted":
      return `${z.reps} reps${z.weightKg ? `, ${w} assistance` : ""}`;
    case "reps":
      return `${z.reps} reps`;
    case "duration":
      return fmtClock(z.durationS);
    case "weight_duration":
      return `${w} for ${fmtClock(z.durationS)}`;
    case "weight_distance":
      return `${w}${z.distanceM ? ` for ${z.distanceM} m` : ""}${z.durationS ? ` in ${fmtClock(z.durationS)}` : ""}`;
    case "distance_duration":
      return `${z.distanceM ?? 0} m in ${fmtClock(z.durationS)}`;
  }
}
