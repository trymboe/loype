import { notFound } from "next/navigation";
import { CalendarPlus, Play } from "lucide-react";
import { ButtonLink, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/feedback/submit-button";
import { RoutineEditor } from "@/components/strength/routine-editor";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { todayIn } from "@/lib/dates";
import { userTimezone } from "@/lib/user-tz";
import { loadLibrary } from "@/lib/strength/service";
import { recentExerciseIds } from "@/lib/strength/recent";
import type { RoutineExercise } from "@/lib/strength/types";
import { deleteRoutineAction, planRoutineAction } from "../../actions";

export const metadata = { title: "Routine" };
export const dynamic = "force-dynamic";

export default async function RoutinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const { data: r } = await db.from("strength_routines").select("*").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (!r || r.archived_at) notFound();
  const [lib, recent] = await Promise.all([loadLibrary(db, user.id), recentExerciseIds(db, user.id)]);
  const today = todayIn(await userTimezone());
  return (
    <>
      <PageHeader
        title={r.name}
        eyebrow={r.program_id ? "Part of your program" : "Routine"}
        subtitle={r.focus ?? undefined}
        back={{ href: "/strength", label: "Strength" }}
        action={
          <ButtonLink href={`/strength/workout?routine=${r.id}`} variant="accent">
            <Play size={16} /> Start
          </ButtonLink>
        }
      />
      <div className="space-y-3">
        {r.program_id && <p className="rounded-xl bg-strength/10 px-3 py-2 text-xs leading-snug text-fg-2">Changes here apply to every upcoming session of this routine in your program.</p>}
        <RoutineEditor id={r.id} name={r.name} notes={r.notes ?? ""} exercises={r.exercises as RoutineExercise[]} custom={lib.all.filter((x) => x.custom)} recent={recent} />
        <form action={planRoutineAction} className="card flex items-end gap-2 p-4">
          <input type="hidden" name="routine" value={r.id} />
          <label className="min-w-0 flex-1">
            <span className="label mb-1.5 block">Put it on the plan</span>
            <input type="date" name="date" defaultValue={today} min={today} className="input" required />
          </label>
          <SubmitButton className="btn btn-secondary">
            <CalendarPlus size={16} /> Add
          </SubmitButton>
        </form>
        {!r.program_id && (
          <form action={deleteRoutineAction} className="pt-2 text-center">
            <input type="hidden" name="id" value={r.id} />
            <SubmitButton className="text-sm font-medium text-danger">Delete routine</SubmitButton>
          </form>
        )}
      </div>
    </>
  );
}
