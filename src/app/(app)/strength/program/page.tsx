import { Card, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/feedback/submit-button";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { activeProgram, loadModes } from "@/lib/strength/service";
import type { ProgramConfig } from "@/lib/strength/types";
import { endProgramAction } from "../actions";
import { ProgramForm, type ProgramDefaults } from "./program-form";

export const metadata = { title: "Strength program" };
export const dynamic = "force-dynamic";

export default async function ProgramPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const db = createAdminClient();
  const [prog, modes, { data: plan }] = await Promise.all([
    activeProgram(db, user.id),
    loadModes(db, user.id),
    db.from("training_plans").select("config").eq("user_id", user.id).eq("status", "active").maybeSingle(),
  ]);
  const cfg = prog?.config as ProgramConfig | undefined;
  const planCfg = (plan?.config ?? null) as { runDays?: number[]; longRunDay?: number | null } | null;
  const runDays = planCfg?.runDays ?? [];
  const longRunDay = planCfg?.longRunDay ?? null;
  // default lifting days: not the long-run day or the day before it
  const avoid = longRunDay != null ? [longRunDay, (longRunDay + 6) % 7] : [];
  const defaultDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !avoid.includes(d));
  const d: ProgramDefaults = {
    goal: cfg?.goal ?? (modes.focus === "running" ? "running" : "general"),
    daysPerWeek: cfg?.daysPerWeek ?? 2,
    days: cfg?.days ?? defaultDays,
    access: cfg?.access ?? "full_gym",
    level: cfg?.level ?? "beginner",
    sessionMinutes: cfg?.sessionMinutes ?? 45,
    aroundRunning: cfg?.aroundRunning ?? true,
    hasRunningPlan: !!plan,
    running: modes.running,
    focus: modes.focus,
    runDays,
    longRunDay,
  };
  return (
    <>
      <PageHeader title={prog ? "Change program" : "Strength program"} back={{ href: "/strength", label: "Strength" }} subtitle={prog ? "A new program replaces the current one. Workouts you've logged stay in your history." : undefined} />
      <div className="space-y-3">
        <Card>
          <ProgramForm d={d} />
        </Card>
        {prog && (
          <form action={endProgramAction} className="card p-4">
            <p className="text-sm text-muted">Stop the program: its future sessions leave the plan. Your routines and history stay.</p>
            <SubmitButton className="btn btn-secondary btn-sm mt-3 text-danger">End program</SubmitButton>
          </form>
        )}
      </div>
    </>
  );
}
