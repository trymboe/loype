import { redirect } from "next/navigation";
import { BackLink } from "@/components/ui";
import { Logger } from "@/components/strength/logger";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { todayIn } from "@/lib/dates";
import { userTimezone } from "@/lib/user-tz";
import { exerciseHistory, loadLibrary, loadModes, sessionPlan } from "@/lib/strength/service";
import { recentExerciseIds } from "@/lib/strength/recent";
import { buildWorkout } from "@/lib/strength/workout";
import type { Modifier } from "@/lib/strength/progression";
import type { LoggedSet, RoutineExercise } from "@/lib/strength/types";

export const metadata = { title: "Workout" };
export const dynamic = "force-dynamic";

export default async function WorkoutPage({ searchParams }: { searchParams: Promise<{ session?: string; routine?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const today = todayIn(await userTimezone());
  const uuid = /^[0-9a-f-]{36}$/i;

  let title = "Workout";
  let plan: RoutineExercise[] = [];
  let modifier: Modifier = "normal";
  let sessionId: string | null = null;
  let routineId: string | null = null;
  let note: string | null = null;
  let date = today;

  if (sp.session && uuid.test(sp.session)) {
    const { data: s } = await db.from("strength_sessions").select("*").eq("id", sp.session).eq("user_id", user.id).maybeSingle();
    if (!s) redirect("/strength");
    if (s.status === "completed" && !s.watch_only) redirect(`/strength/sessions/${s.id}`);
    // recorded on the watch only: log the sets now, on the day it happened
    if (s.watch_only) date = s.date;
    const sp2 = await sessionPlan(db, user.id, s);
    plan = sp2.exercises;
    modifier = sp2.modifier;
    title = s.title;
    sessionId = s.id;
    routineId = s.routine_id;
    note = s.note;
  } else if (sp.routine && uuid.test(sp.routine)) {
    const { data: r } = await db.from("strength_routines").select("*").eq("id", sp.routine).eq("user_id", user.id).maybeSingle();
    if (!r) redirect("/strength");
    plan = r.exercises as RoutineExercise[];
    title = r.name;
    routineId = r.id;
  } else {
    const h = new Date().getHours();
    title = h < 11 ? "Morning workout" : h < 17 ? "Afternoon workout" : "Evening workout";
  }

  const [lib, modes, recent] = await Promise.all([loadLibrary(db, user.id), loadModes(db, user.id), recentExerciseIds(db, user.id)]);
  const ids = [...new Set([...plan.map((p) => p.exerciseId), ...recent.slice(0, 40)])];
  const history = await exerciseHistory(db, user.id, ids, { perExercise: 6 });
  const previous: Record<string, LoggedSet[]> = {};
  for (const [id, h] of history) if (h[0]) previous[id] = h[0].sets as LoggedSet[];
  const initial = buildWorkout(lib, plan, history, { modifier, unit: modes.unit });
  const custom = lib.all.filter((x) => x.custom);

  return (
    <>
      <BackLink href="/strength">Strength</BackLink>
      <Logger
        draftKey={sessionId ? `session:${sessionId}` : routineId ? `routine:${routineId}` : "empty"}
        title={title}
        date={date}
        sessionId={sessionId}
        routineId={routineId}
        initial={initial}
        previous={previous}
        custom={custom}
        recent={recent}
        unit={modes.unit}
        defaultRestS={modes.restS}
        note={note}
      />
    </>
  );
}
