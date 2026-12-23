import { ChevronRight, Dumbbell } from "lucide-react";
import Link from "@/components/link";
import { ButtonLink, Card, CardHeader, EmptyState, Stat } from "@/components/ui";
import { createUserClient } from "@/lib/db/server";
import { formatDay, relativeDay, weekStart } from "@/lib/dates";
import { fmtVolume, type WeightUnit } from "@/lib/strength/math";

/** The rest of Today when only strength is on: this week and the latest workout. */
export async function StrengthToday({ today, unit }: { today: string; unit: WeightUnit }) {
  const db = await createUserClient();
  const monday = weekStart(today);
  const [{ data: week }, { data: latest }, { data: next }] = await Promise.all([
    db.from("strength_sessions").select("status, set_count, total_volume_kg").gte("date", monday).lte("date", today).eq("status", "completed"),
    db.from("strength_sessions").select("id, date, title, set_count, total_volume_kg").eq("status", "completed").order("date", { ascending: false }).limit(1).maybeSingle(),
    db.from("strength_sessions").select("id").eq("status", "planned").gte("date", today).limit(1).maybeSingle(),
  ]);
  if (!latest && !next) {
    return (
      <EmptyState icon={<Dumbbell size={22} />} title="Start lifting" action={<ButtonLink href="/strength">Open Strength</ButtonLink>}>
        Log a workout or create a program. Sessions show up here on the day.
      </EmptyState>
    );
  }
  const done = week ?? [];
  const sum = (k: "set_count" | "total_volume_kg") => done.reduce((s, w) => s + Number(w[k] ?? 0), 0);
  return (
    <>
      <Card href="/strength">
        <CardHeader title="This week" aside="Mon–Sun" />
        <div className="mt-4 grid grid-cols-3 gap-3">
          <Stat size="md" label="Sessions" value={done.length} />
          <Stat size="md" label="Sets" value={sum("set_count")} />
          <Stat size="md" label="Volume" value={fmtVolume(sum("total_volume_kg"), unit)} unit={unit} />
        </div>
      </Card>
      {latest && (
        <Link href={`/strength/sessions/${latest.id}`} className="card flex items-center justify-between gap-4 p-5">
          <div className="min-w-0">
            <p className="eyebrow">Latest workout · {relativeDay(latest.date, today)}</p>
            <p className="mt-1 truncate text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{latest.title}</p>
            <p className="mt-0.5 text-[0.8125rem] text-muted">
              {formatDay(latest.date)} · {latest.set_count ?? 0} {latest.set_count === 1 ? "set" : "sets"} · {fmtVolume(Number(latest.total_volume_kg ?? 0), unit)} {unit}
            </p>
          </div>
          <ChevronRight size={18} className="shrink-0 text-subtle" />
        </Link>
      )}
    </>
  );
}
