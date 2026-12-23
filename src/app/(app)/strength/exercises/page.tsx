import Link from "@/components/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { fetchAll } from "@/lib/db/paginate";
import { loadLibrary } from "@/lib/strength/service";
import { ExerciseBrowser } from "./browser";

export const metadata = { title: "Exercises" };
export const dynamic = "force-dynamic";

export default async function ExercisesPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const [lib, sets] = await Promise.all([
    loadLibrary(db, user.id),
    fetchAll<{ exercise_id: string; session_id: string }>((a, b) => db.from("strength_sets").select("exercise_id, session_id, date, id").eq("user_id", user.id).order("date", { ascending: false }).order("id").range(a, b)),
  ]);
  // how many workouts each exercise was in, and which you did most recently
  const sessions = new Map<string, Set<string>>();
  const recent: string[] = [];
  for (const s of sets) {
    if (!sessions.has(s.exercise_id)) {
      sessions.set(s.exercise_id, new Set());
      recent.push(s.exercise_id);
    }
    sessions.get(s.exercise_id)!.add(s.session_id);
  }
  const counts = Object.fromEntries([...sessions].map(([k, v]) => [k, v.size]));
  return (
    <>
      <PageHeader
        title="Exercises"
        back={{ href: "/strength", label: "Strength" }}
        action={
          <Link href="/strength/exercises/new" className="chip mb-1">
            <Plus size={14} /> New
          </Link>
        }
      />
      <ExerciseBrowser custom={lib.all.filter((x) => x.custom)} recent={recent} counts={counts} />
    </>
  );
}
