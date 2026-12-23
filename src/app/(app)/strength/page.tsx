import Link from "@/components/link";
import clsx from "clsx";
import { BookOpen, CalendarClock, ChevronRight, Dumbbell, LineChart, Play, Plus, Sparkles, Trophy } from "lucide-react";
import { Badge, ButtonLink, Card, CardHeader, EmptyState, IconTile, PageHeader, Stat } from "@/components/ui";
import { ResumeBanner } from "@/components/strength/resume-banner";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { addDaysIso, daysBetween, formatDay, relativeDay, todayIn, weekStart } from "@/lib/dates";
import { userTimezone } from "@/lib/user-tz";
import { activeProgram, loadLibrary, loadModes, syncStrengthSchedule } from "@/lib/strength/service";
import { exerciseName } from "@/lib/strength/library";
import { fmtClock, fmtVolume } from "@/lib/strength/math";
import { routineMinutes } from "@/lib/strength/program";
import { FOCUS_LABEL } from "@/lib/strength/modes";
import { ACCESS_LABEL, STRENGTH_GOAL_LABEL, type ProgramConfig, type RoutineExercise } from "@/lib/strength/types";

export const metadata = { title: "Strength" };
export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function StrengthPage({ searchParams }: { searchParams: Promise<{ program?: string }> }) {
  const justCreated = (await searchParams).program === "new";
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const today = todayIn(await userTimezone());
  await syncStrengthSchedule(db, user.id, today).catch(() => undefined);
  const monday = weekStart(today);
  const [prog, lib, modes, { data: routines }, { data: upcoming }, { data: recent }, { data: prs }] = await Promise.all([
    activeProgram(db, user.id),
    loadLibrary(db, user.id),
    loadModes(db, user.id),
    db.from("strength_routines").select("id, name, focus, exercises, program_id, position").eq("user_id", user.id).is("archived_at", null).order("position"),
    db.from("strength_sessions").select("id, date, title, status, modifier, note, routine_id").eq("user_id", user.id).eq("status", "planned").gte("date", today).order("date").limit(12),
    db.from("strength_sessions").select("id, date, title, duration_s, set_count, total_volume_kg").eq("user_id", user.id).eq("status", "completed").order("date", { ascending: false }).order("finished_at", { ascending: false }).limit(8),
    db.from("strength_sets").select("session_id").eq("user_id", user.id).eq("is_pr", true).gte("date", addDaysIso(today, -120)),
  ]);
  const { data: week } = await db.from("strength_sessions").select("date, status, set_count, total_volume_kg").eq("user_id", user.id).gte("date", monday).lte("date", addDaysIso(monday, 6));
  const prBySession = new Map<string, number>();
  for (const r of prs ?? []) prBySession.set(r.session_id, (prBySession.get(r.session_id) ?? 0) + 1);
  const cfg = prog?.config as ProgramConfig | undefined;
  const programRoutines = (routines ?? []).filter((r: any) => prog && r.program_id === prog.id);
  const ownRoutines = (routines ?? []).filter((r: any) => !r.program_id);
  const next = (upcoming ?? [])[0] as any | undefined;
  const nextRoutine = next ? (routines ?? []).find((r: any) => r.id === next.routine_id) : null;
  const weekDone = (week ?? []).filter((s: any) => s.status === "completed");
  const weekPlanned = (week ?? []).filter((s: any) => s.status !== "skipped").length;
  const weekSets = weekDone.reduce((n: number, s: any) => n + (s.set_count ?? 0), 0);
  const weekVol = weekDone.reduce((n: number, s: any) => n + (s.total_volume_kg ?? 0), 0);

  return (
    <>
      <PageHeader
        eyebrow={cfg ? STRENGTH_GOAL_LABEL[cfg.goal].label : "Lifting, plyometrics and mobility"}
        title="Strength"
        action={
          <div className="mb-1 flex gap-1.5">
            <Link href="/strength/exercises" className="chip">
              <BookOpen size={14} /> Exercises
            </Link>
            <Link href="/progress?view=strength" className="chip">
              <LineChart size={14} /> Progress
            </Link>
          </div>
        }
      />
      <div className="stagger space-y-3">
        {justCreated && (
          <p className="rounded-2xl bg-good/10 px-4 py-3 text-sm text-good">
            Your program is ready. Sessions are on your plan{modes.running ? `, placed by your focus (${FOCUS_LABEL[modes.focus].label.toLowerCase()})` : ""}. Weights adjust from what you lift each time.
          </p>
        )}
        <ResumeBanner />

        {next ? (
          <Card className="relative overflow-hidden">
            <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-strength" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="eyebrow">{next.date === today ? "Today's strength session" : `Next · ${formatDay(next.date)} · ${daysBetween(today, next.date) === 1 ? "tomorrow" : `in ${daysBetween(today, next.date)} days`}`}</p>
                <p className="mt-1 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{next.title}</p>
                {nextRoutine && (
                  <p className="mt-0.5 text-[0.8125rem] text-muted">
                    {(nextRoutine.exercises as RoutineExercise[]).length} {(nextRoutine.exercises as RoutineExercise[]).length === 1 ? "exercise" : "exercises"} · about {routineMinutes(nextRoutine.exercises)} min
                    {nextRoutine.focus ? ` · ${nextRoutine.focus}` : ""}
                  </p>
                )}
              </div>
              {next.modifier !== "normal" && <Badge tone="warn">{next.modifier === "deload" ? "Deload" : "Lighter"}</Badge>}
            </div>
            {next.note && <p className="mt-3 text-xs leading-snug text-fg-2">{next.note}</p>}
            {nextRoutine && (
              <ul className="mt-3 space-y-1 text-sm">
                {(nextRoutine.exercises as RoutineExercise[]).slice(0, 7).map((e, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="truncate">{exerciseName(lib, e.exerciseId)}</span>
                    <span className="tabular shrink-0 text-muted">
                      {e.sets} × {e.durationS ? fmtClock(e.durationS) : e.repMin === e.repMax ? e.repMin : `${e.repMin}–${e.repMax}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex gap-2">
              <ButtonLink href={`/strength/workout?session=${next.id}`} variant="accent">
                <Play size={16} /> Start
              </ButtonLink>
              <ButtonLink href={`/strength/sessions/${next.id}`} variant="secondary">
                Details
              </ButtonLink>
            </div>
          </Card>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Link href="/strength/workout" className="card flex flex-col gap-3 p-4 hover:bg-surface-2/40">
            <IconTile color="var(--strength)">
              <Plus size={18} />
            </IconTile>
            <span>
              <span className="block text-[0.9375rem] font-semibold">Empty workout</span>
              <span className="block text-xs text-muted">Add exercises as you go</span>
            </span>
          </Link>
          <Link href="/strength/routines/new" className="card flex flex-col gap-3 p-4 hover:bg-surface-2/40">
            <IconTile color="var(--pace)">
              <Dumbbell size={18} />
            </IconTile>
            <span>
              <span className="block text-[0.9375rem] font-semibold">New routine</span>
              <span className="block text-xs text-muted">A template to repeat</span>
            </span>
          </Link>
        </div>

        <Card>
          <CardHeader title="This week" aside={`${weekDone.length} of ${Math.max(weekPlanned, weekDone.length)} sessions`} />
          <div className="mt-4 grid grid-cols-3 gap-4">
            <Stat size="md" label="Sessions" value={weekDone.length} />
            <Stat size="md" label="Hard sets" value={weekSets} />
            <Stat size="md" label="Volume" value={fmtVolume(weekVol, modes.unit)} unit={modes.unit} />
          </div>
          <div className="mt-4 grid grid-cols-7 gap-1.5">
            {DOW.map((d, i) => {
              const date = addDaysIso(monday, i);
              const s = (week ?? []).filter((x: any) => x.date === date);
              const done = s.some((x: any) => x.status === "completed");
              const planned = s.some((x: any) => x.status === "planned");
              return (
                <div key={d} className="flex flex-col items-center gap-1.5">
                  <span className={clsx("size-7 rounded-lg", done ? "bg-strength" : planned ? (date < today ? "bg-danger/15" : "border-2 border-dashed border-strength/50") : "bg-surface-2")} />
                  <span className={clsx("text-[0.6875rem]", date === today ? "font-semibold text-fg" : "text-muted")}>{d.slice(0, 1)}</span>
                </div>
              );
            })}
          </div>
        </Card>

        {prog && cfg ? (
          <Card>
            <CardHeader title="Program" aside={<Link href="/strength/program" className="font-medium text-accent">Change</Link>} />
            <p className="mt-2 text-[0.9375rem] font-semibold">{STRENGTH_GOAL_LABEL[cfg.goal].label}</p>
            <p className="mt-0.5 text-xs leading-snug text-muted">
              {cfg.daysPerWeek}× a week {cfg.days.length === 7 ? "on any day" : `on ${cfg.days.map((d) => DOW[d]).join(", ")}`} · {ACCESS_LABEL[cfg.access].label} · about {cfg.sessionMinutes} min
              {modes.running ? ` · ${FOCUS_LABEL[modes.focus].label}` : ""}
            </p>
            <ul className="divide-hairline mt-3 border-t border-[var(--hairline)]">
              {programRoutines.map((r: any) => (
                <RoutineRow key={r.id} r={r} />
              ))}
            </ul>
          </Card>
        ) : (
          <Card className="relative overflow-hidden">
            <div className="flex items-start gap-3.5">
              <IconTile color="var(--strength)">
                <Sparkles size={18} />
              </IconTile>
              <div className="min-w-0 flex-1">
                <p className="text-[0.9375rem] font-semibold">Get a strength program</p>
                <p className="mt-0.5 text-sm leading-snug text-muted">
                  Pick a goal (strength, muscle, general fitness or support for your running), your days and your equipment. Løype builds the routines, puts them on your plan and raises the weights as you get stronger.
                </p>
                <div className="mt-3">
                  <ButtonLink href="/strength/program">Create program</ButtonLink>
                </div>
              </div>
            </div>
          </Card>
        )}

        {ownRoutines.length > 0 && (
          <Card>
            <CardHeader title="My routines" aside={<Link href="/strength/routines/new" className="font-medium text-accent">New</Link>} />
            <ul className="divide-hairline mt-2">
              {ownRoutines.map((r: any) => (
                <RoutineRow key={r.id} r={r} />
              ))}
            </ul>
          </Card>
        )}

        {(upcoming ?? []).length > 1 && (
          <Card>
            <CardHeader title="Coming up" aside={<Link href="/plan" className="font-medium text-accent">Plan</Link>} />
            <ul className="divide-hairline mt-2">
              {(upcoming ?? []).slice(1, 6).map((s: any) => (
                <li key={s.id}>
                  <Link href={`/strength/sessions/${s.id}`} className="-mx-1 flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-surface-2/50">
                    <CalendarClock size={16} className="shrink-0 text-strength" />
                    <span className="w-24 shrink-0 text-xs text-muted">{formatDay(s.date)}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.title}</span>
                    {s.modifier !== "normal" && <Badge tone="warn">{s.modifier === "deload" ? "Deload" : "Lighter"}</Badge>}
                    <ChevronRight size={14} className="text-subtle" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card>
          <CardHeader title="History" aside={<Link href="/strength/import" className="font-medium text-accent">Import from Strong</Link>} />
          {(recent ?? []).length ? (
            <ul className="divide-hairline mt-2">
              {(recent ?? []).map((s: any) => (
                <li key={s.id}>
                  <Link href={`/strength/sessions/${s.id}`} className="-mx-1 flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-surface-2/50">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{s.title}</p>
                      <p className="text-xs text-muted">
                        {relativeDay(s.date, today)} · {s.duration_s ? `${Math.round(s.duration_s / 60)} min · ` : ""}
                        {s.set_count ?? 0} {s.set_count === 1 ? "set" : "sets"} · {fmtVolume(s.total_volume_kg ?? 0, modes.unit)} {modes.unit}
                      </p>
                    </div>
                    {prBySession.get(s.id) ? (
                      <Badge tone="accent">
                        <Trophy size={11} /> {prBySession.get(s.id)}
                      </Badge>
                    ) : null}
                    <ChevronRight size={14} className="text-subtle" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">No workouts logged yet. Start one above, or create a program.</p>
          )}
        </Card>
        {!prog && !(recent ?? []).length && !ownRoutines.length && (
          <EmptyState title="Everything in one place" icon={<Dumbbell size={22} />}>
            Strength sessions sit on the same plan as your runs, show up in Activities next to them, and track records for every exercise.
          </EmptyState>
        )}
      </div>
    </>
  );
}

function RoutineRow({ r }: { r: any }) {
  const ex = r.exercises as RoutineExercise[];
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Link href={`/strength/routines/${r.id}`} className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{r.name}</p>
        <p className="truncate text-xs text-muted">
          {ex.length} {ex.length === 1 ? "exercise" : "exercises"} · about {routineMinutes(ex)} min{r.focus ? ` · ${r.focus}` : ""}
        </p>
      </Link>
      <Link href={`/strength/workout?routine=${r.id}`} className="btn btn-secondary btn-sm" aria-label={`Start ${r.name}`}>
        <Play size={14} /> Start
      </Link>
    </li>
  );
}
