import { PageHeader } from "@/components/ui";
import { RoutineEditor } from "@/components/strength/routine-editor";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { loadLibrary } from "@/lib/strength/service";
import { recentExerciseIds } from "@/lib/strength/recent";

export const metadata = { title: "New routine" };
export const dynamic = "force-dynamic";

export default async function NewRoutinePage() {
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const [lib, recent] = await Promise.all([loadLibrary(db, user.id), recentExerciseIds(db, user.id)]);
  return (
    <>
      <PageHeader title="New routine" back={{ href: "/strength", label: "Strength" }} />
      <RoutineEditor id={null} name="" notes="" exercises={[]} custom={lib.all.filter((x) => x.custom)} recent={recent} />
    </>
  );
}
