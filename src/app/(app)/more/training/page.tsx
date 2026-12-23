import { Card, CardHeader, PageHeader } from "@/components/ui";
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
      {m.strength && (
        <Card className="mt-3">
          <CardHeader title="Lifting with your watch" />
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-snug text-fg-2">
            <li>Start Strength on the watch and let it run. It records heart rate, time and calories.</li>
            <li>Log your sets in Løype on the phone.</li>
            <li>Stop the watch when you finish. The two become one workout at the next sync.</li>
          </ol>
        </Card>
      )}
    </>
  );
}
