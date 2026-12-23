import Link from "@/components/link";
import { Activity, ChevronRight, Dumbbell, Trophy } from "lucide-react";
import { ActivityRow } from "@/components/activity-row";
import { Badge, ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { SyncButton } from "@/components/sync/sync-button";
import { listActivities } from "@/lib/db/queries";
import { createUserClient } from "@/lib/db/server";
import { formatDay, weekStart } from "@/lib/dates";
import { formatKm } from "@/lib/units";
import { userTimezone } from "@/lib/user-tz";
import { readModes } from "@/lib/strength/modes";
import { fmtVolume, type WeightUnit } from "@/lib/strength/math";

export const metadata = { title: "Activities" };
export const dynamic = "force-dynamic";

const PAGE = 40;

interface Lift {
  id: string;
  date: string;
  title: string;
  duration_s: number | null;
  set_count: number | null;
  total_volume_kg: number | null;
  finished_at: string | null;
}

/** Runs from your watch and strength workouts you logged, week by week, newest first. */
export default async function ActivitiesPage({ searchParams }: { searchParams: Promise<{ before?: string; type?: string }> }) {
  const { before, type } = await searchParams;
  const db = await createUserClient();
  const { data: prof } = await db.from("athlete_profile").select("preferences").maybeSingle();
  const modes = readModes(prof?.preferences);
  const show = type === "runs" || type === "strength" ? type : "all";
  const wantRuns = show !== "strength" && modes.running;
  const wantLifts = show !== "runs" && modes.strength;
  const [acts, tz] = await Promise.all([wantRuns ? listActivities(PAGE, before) : Promise.resolve([]), userTimezone()]);

  // strength workouts in the same window as the page of runs
  let lifts: Lift[] = [];
  if (wantLifts) {
    let q = db.from("strength_sessions").select("id, date, title, duration_s, set_count, total_volume_kg, finished_at").eq("status", "completed").order("finished_at", { ascending: false }).limit(PAGE);
    if (before) q = q.lt("finished_at", before);
    lifts = ((await q).data ?? []) as Lift[];
  }
  const { data: prRows } = lifts.length ? await db.from("strength_sets").select("session_id").eq("is_pr", true).in("session_id", lifts.map((l) => l.id)) : { data: [] };
  const prs = new Map<string, number>();
  for (const r of prRows ?? []) prs.set(r.session_id, (prs.get(r.session_id) ?? 0) + 1);

  const filters =
    modes.running && modes.strength ? (
      <div className="mb-4 flex gap-1.5" aria-label="Show">
        {(["all", "runs", "strength"] as const).map((t) => (
          <Link key={t} href={t === "all" ? "/activities" : `/activities?type=${t}`} aria-pressed={show === t} className="chip" scroll={false} replace>
            {t === "all" ? "All" : t === "runs" ? "Runs" : "Strength"}
          </Link>
        ))}
      </div>
    ) : null;

  if (acts.length === 0 && lifts.length === 0 && !before) {
    return (
      <>
        <PageHeader title="Activities" />
        {filters}
        {show === "strength" || !modes.running ? (
          <EmptyState icon={<Dumbbell size={22} />} title="No strength workouts yet" action={<ButtonLink href="/strength">Start a workout</ButtonLink>} />
        ) : (
          <EmptyState icon={<Activity size={22} />} title="No runs imported yet" action={<ButtonLink href="/more/integrations">Connect your watch</ButtonLink>} />
        )}
      </>
    );
  }

  type Item = { kind: "run"; key: string; date: string; at: string; run: (typeof acts)[number] } | { kind: "lift"; key: string; date: string; at: string; lift: Lift };
  // whichever list filled its page decides how far back this page goes, so neither has gaps
  const ends = [acts.length === PAGE ? acts[PAGE - 1].start_time : null, lifts.length === PAGE ? lifts[PAGE - 1].finished_at : null].filter((v): v is string => !!v).map((v) => Date.parse(v));
  const cutoff = ends.length ? Math.max(...ends) : null;
  const items: Item[] = [
    ...acts.map((a) => ({ kind: "run" as const, key: a.id, date: a.local_date, at: a.start_time, run: a })),
    ...lifts.map((l) => ({ kind: "lift" as const, key: l.id, date: l.date, at: l.finished_at ?? `${l.date}T12:00:00Z`, lift: l })),
  ]
    .filter((i) => cutoff == null || Date.parse(i.at) >= cutoff)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const groups = new Map<string, Item[]>();
  for (const it of items) {
    const w = weekStart(it.date);
    groups.set(w, [...(groups.get(w) ?? []), it]);
  }
  const oldest = items[items.length - 1];
  const more = cutoff != null;
  return (
    <>
      <PageHeader title="Activities" action={modes.running ? <SyncButton className="mb-1" /> : undefined} />
      {filters}
      <div className="stagger space-y-7">
        {[...groups.entries()].map(([week, list]) => {
          const runs = list.flatMap((i) => (i.kind === "run" ? [i.run] : []));
          const nLifts = list.filter((i) => i.kind === "lift").length;
          return (
            <section key={week}>
              <div className="mb-2 flex items-baseline justify-between px-1">
                <h2 className="section-title">Week of {formatDay(week, { day: "numeric", month: "short", year: "numeric" })}</h2>
                <span className="tabular text-xs text-muted">
                  {runs.length > 0 && `${runs.length} ${runs.length === 1 ? "run" : "runs"} · ${formatKm(runs.reduce((s, a) => s + (a.distance_m ?? 0), 0), 1)} km`}
                  {runs.length > 0 && nLifts > 0 && " · "}
                  {nLifts > 0 && <span className="text-strength">{nLifts} strength</span>}
                </span>
              </div>
              <div className="card divide-hairline overflow-hidden">
                {list.map((i) => (i.kind === "run" ? <ActivityRow key={i.key} a={i.run} tz={tz} /> : <LiftRow key={i.key} l={i.lift} prs={prs.get(i.lift.id) ?? 0} unit={modes.unit} />))}
              </div>
            </section>
          );
        })}
      </div>
      {more && oldest && (
        <div className="mt-8 text-center">
          <Link href={`/activities?before=${encodeURIComponent(oldest.at)}${show !== "all" ? `&type=${show}` : ""}`} className="btn btn-secondary btn-sm">
            Older activities
          </Link>
        </div>
      )}
    </>
  );
}

function LiftRow({ l, prs, unit }: { l: Lift; prs: number; unit: WeightUnit }) {
  return (
    <Link href={`/strength/sessions/${l.id}`} className="group flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-surface-2/50 active:bg-surface-2">
      <span className="flex size-[52px] shrink-0 items-center justify-center rounded-xl bg-strength/12 text-strength">
        <Dumbbell size={22} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-[0.9375rem] font-semibold tracking-[-0.01em]">{l.title}</p>
          {prs > 0 && (
            <Badge tone="accent">
              <Trophy size={11} /> {prs}
            </Badge>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted">{formatDay(l.date, { weekday: "short", day: "numeric", month: "short" })} · Strength</p>
        <p className="tabular mt-1.5 flex gap-3 text-[0.8125rem] text-muted">
          <span>
            <span className="font-semibold text-fg">{l.set_count ?? 0}</span> {l.set_count === 1 ? "set" : "sets"}
          </span>
          <span>
            <span className="font-semibold text-fg">{fmtVolume(l.total_volume_kg ?? 0, unit)}</span> {unit}
          </span>
          {l.duration_s ? <span className="font-semibold text-fg">{Math.round(l.duration_s / 60)} min</span> : null}
        </p>
      </div>
      <ChevronRight size={16} className="shrink-0 text-subtle" />
    </Link>
  );
}
