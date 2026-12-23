import { Card, PageHeader } from "@/components/ui";
import { CustomExerciseForm } from "./custom-form";

export const metadata = { title: "New exercise" };

export default function NewExercisePage() {
  return (
    <>
      <PageHeader title="New exercise" back={{ href: "/strength/exercises", label: "Exercises" }} subtitle="Add anything that isn't in the library. It tracks records and progress like the rest." />
      <Card>
        <CustomExerciseForm />
      </Card>
    </>
  );
}
