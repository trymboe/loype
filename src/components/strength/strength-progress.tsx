import Link from "@/components/link";
import { CalendarRange, ChevronRight, Dumbbell, TrendingDown, TrendingUp, Trophy } from "lucide-react";
import { ButtonLink, Card, CardHeader, EmptyState, Stat } from "@/components/ui";
import { StrengthWeeksChart } from "./strength-weeks-chart";
import { createAdminClient } from "@/lib/db/server";
import { fetchAll } from "@/lib/db/paginate";
import { addDaysIso, formatDay } from "@/lib/dates";
import { exerciseName } from "@/lib/strength/library";
import { fmtVolume, fmtWeight, type WeightUnit } from "@/lib/strength/math";
import { liftTrends, setsPerBodyPart, weeklyStrength } from "@/lib/strength/progress";
import { loadLibrary } from "@/lib/strength/service";
import { BODY_PART_LABEL, type BodyPart } from "@/lib/strength/types";

/* eslint-disable @typescript-eslint/no-explicit-any */

const PARTS: BodyPart[] = ["legs", "glutes", "back", "chest", "shoulders", "arms", "core"];

/** The Strength view of the Progress tab. */
export async function StrengthProgress({ userId, today, unit }: { userId: string; today: string; unit: WeightUnit }) {
  const db = createAdminClient();
  const from = addDaysIso(today, -7 * 16);
  const [lib, { data: sessions }, sets] = await Promise.all([
    loadLibrary(db, userId),
    db.from("strength_sessions").select("id, date, set_count, total_volume_kg, duration_s").eq("user_id", userId).eq("status", "completed").gte("date", from).order("date"),
    fetchAll<any>((a, b) => db.from("strength_sets").select("id, session_id, date, exercise_id, kind, weight_kg, reps, e1rm_kg, is_pr").eq("user_id", userId).gte("date", addDaysIso(today, -365)).order("id").range(a, b)),
  ]);
  if (!(sessions ?? []).length && !sets.length) {
    return (
      <EmptyState icon={<Dumbbell size={22} />} title="No strength workouts yet" action={<ButtonLink href="/strength">Go to Strength</ButtonLink>}>
        Log a workout and your records, weekly sets and lift trends show up here.
      </EmptyState>
    );
  }
  const weeks = weeklyStrength(sessions ?? [], from, today);
  const last4 = weeks.slice(-4);
  const prev4 = weeks.slice(-8, -4);
  const avg = (ws: typeof weeks, k: "sessions" | "sets" | "volumeKg") => ws.reduce((s, w) => s + w[k], 0) / Math.max(1, ws.length);
  const recentSets = sets.filter((s) => s.date >= addDaysIso(today, -27));
  const perPart = setsPerBodyPart(lib, recentSets);
  const maxPart = Math.max(10, ...PARTS.map((p) => perPart[p] / 4));
  const trends = liftTrends(sets, today).slice(0, 8);
  const prs = sets
    .filter((s) => s.is_pr)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 8);
  const consistent = weeks.slice(-12).filter((w) => w.sessions > 0).length;
  const delta = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);

  return (
    <div className="stagger space-y-3">
      <Card>
        <CardHeader title="Last 4 weeks" aside="per week, vs the 4 before" />
        <div className="mt-4 grid grid-cols-3 gap-4">
          <Stat size="md" label="Sessions" value={avg(last4, "sessions").toFixed(1)} hint={hint(delta(avg(last4, "sessions"), avg(prev4, "sessions")))} />
          <Stat size="md" label="Hard sets" value={Math.round(avg(last4, "sets"))} hint={hint(delta(avg(last4, "sets"), avg(prev4, "sets")))} />
          <Stat size="md" label="Volume" value={fmtVolume(avg(last4, "volumeKg"), unit)} unit={unit} hint={hint(delta(avg(last4, "volumeKg"), avg(prev4, "volumeKg")))} />
        </div>
        <p className="mt-4 text-xs text-muted">Strength in {consistent} of the last 12 weeks.</p>
      </Card>
      <Card href="/progress/weeks" className="flex items-center gap-3.5 p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[0.625rem] bg-strength/12 text-strength">
          <CalendarRange size={18} />
        </span>
        <p className="min-w-0 flex-1 text-[0.9375rem] font-semibold">Weekly recaps</p>
        <ChevronRight size={18} className="shrink-0 text-subtle" />
      </Card>

      <Card>
        <CardHeader title="Weekly training" />
        <div className="mt-3">
          <StrengthWeeksChart weeks={weeks} unit={unit} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Sets per muscle group" aside="weekly average, last 4 weeks" />
        <ul className="mt-4 space-y-2.5">
          {PARTS.map((p) => {
            const v = perPart[p] / 4;
            return (
              <li key={p} className="flex items-center gap-3 text-sm">
                <span className="w-20 shrink-0 text-muted">{BODY_PART_LABEL[p]}</span>
                <span className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                  {/* 10–20 hard sets a week is the usual range for growth */}
                  <span className="absolute inset-y-0 bg-good/15" style={{ left: `${(10 / maxPart) * 100}%`, width: `${(Math.min(20, maxPart) / maxPart - 10 / maxPart) * 100}%` }} />
                  <span className="absolute inset-y-0 left-0 rounded-full bg-strength" style={{ width: `${Math.min(100, (v / maxPart) * 100)}%` }} />
                </span>
                <span className="tabular w-8 shrink-0 text-right font-semibold">{v.toFixed(v < 10 ? 1 : 0)}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs leading-snug text-muted">A set counts fully for the main muscles and half for the helpers. The shaded band is 10–20 sets a week, where most people grow best; a runner&apos;s maintenance needs far less.</p>
      </Card>

      {trends.length > 0 && (
        <Card>
          <CardHeader title="Main lifts" aside="best estimated 1RM" />
          <ul className="divide-hairline mt-2">
            {trends.map((t) => {
              const d = t.before ? ((t.best - t.before) / t.before) * 100 : null;
              return (
                <li key={t.exerciseId}>
                  <Link href={`/strength/exercises/${t.exerciseId}`} className="-mx-1 flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-surface-2/50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{exerciseName(lib, t.exerciseId)}</span>
                      <span className="block text-xs text-muted">
                        {t.sessions} workouts · best {formatDay(t.bestDate, { day: "numeric", month: "short" })}
                      </span>
                    </span>
                    {d != null && Math.abs(d) >= 1 && (
                      <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${d > 0 ? "text-good" : "text-warn"}`}>
                        {d > 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                        {d > 0 ? "+" : ""}
                        {Math.round(d)}%
                      </span>
                    )}
                    <span className="tabular w-16 text-right text-sm font-semibold">
                      {fmtWeight(Math.round(t.best), unit)} {unit}
                    </span>
                    <ChevronRight size={14} className="text-subtle" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {prs.length > 0 && (
        <Card>
          <CardHeader title="Recent records" />
          <ul className="divide-hairline mt-2">
            {prs.map((s) => (
              <li key={s.id}>
                <Link href={`/strength/sessions/${s.session_id}`} className="-mx-1 flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-surface-2/50">
                  <Trophy size={15} className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{exerciseName(lib, s.exercise_id)}</span>
                  <span className="tabular text-sm">{s.weight_kg != null ? `${fmtWeight(s.weight_kg, unit)} × ${s.reps}` : `${s.reps ?? ""}`}</span>
                  <span className="w-14 text-right text-xs text-muted">{formatDay(s.date, { day: "numeric", month: "short" })}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

const hint = (d: number | null) => (d == null ? undefined : d === 0 ? "same" : `${d > 0 ? "+" : ""}${d}%`);
