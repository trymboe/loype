import { PageHeader } from "@/components/ui";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { loadModes } from "@/lib/strength/service";
import { ModesForm } from "./modes-form";

export const metadata = { title: "Training types" };
export const dynamic = "force-dynamic";

export default async function TrainingModesPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const m = await loadModes(createAdminClient(), user.id);
  return (
    <>
      <PageHeader title="Training types" back={{ href: "/more", label: "More" }} subtitle="Use Løype for running, strength, or both on one plan." />
      <ModesForm m={m} />
    </>
  );
}
