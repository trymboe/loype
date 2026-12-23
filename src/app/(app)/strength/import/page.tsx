import { PageHeader } from "@/components/ui";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { loadLibrary, loadModes } from "@/lib/strength/service";
import { strongImported } from "@/lib/strength/strong-service";
import { StrongImport } from "./strong-import";

export const metadata = { title: "Import from Strong" };
export const dynamic = "force-dynamic";
// years of workouts go in with one request
export const maxDuration = 60;

export default async function ImportPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const [lib, modes, done] = await Promise.all([loadLibrary(db, user.id), loadModes(db, user.id), strongImported(db, user.id)]);
  return (
    <>
      <PageHeader title="Import from Strong" back={{ href: "/strength", label: "Strength" }} />
      <StrongImport custom={lib.all.filter((x) => x.custom)} unit={modes.unit} importedKeys={done.keys} learned={done.learned} />
    </>
  );
}
