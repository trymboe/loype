import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPreferences } from "../onboarding/facts";
import type { LiftAround } from "../planning/types";
import { readModes } from "./modes";
import type { ProgramConfig } from "./types";

/** The long run usually falls on a Sunday when no day is set. */
const USUAL_LONG_DAY = 6;

const gap = (a: number, b: number) => Math.min(Math.abs(a - b), 7 - Math.abs(a - b));

/**
 * The weekdays lifting takes when it gets to choose first: as far apart as your ticked days allow and,
 * between equally spread choices, clear of the long run and the day before it. The same every week, so
 * the running plan can be built around it. Pure. Days are 0 = Monday … 6 = Sunday.
 */
export function liftPattern(cfg: Pick<ProgramConfig, "days" | "daysPerWeek">, longRunDay: number | null = null): number[] {
  const days = [...new Set(cfg.days)].sort((a, b) => a - b);
  const k = Math.min(cfg.daysPerWeek, days.length);
  const long = longRunDay ?? USUAL_LONG_DAY;
  const combos = (n: number, from = 0, acc: number[] = []): number[][] => (acc.length === n ? [acc] : days.slice(from).flatMap((d, i) => combos(n, from + i + 1, [...acc, d])));
  let best = days.slice(0, k);
  let bestScore = -Infinity;
  for (const c of combos(k)) {
    let min = 7;
    let adjacent = 0;
    for (let i = 0; i < c.length; i++)
      for (let j = i + 1; j < c.length; j++) {
        const g = gap(c[i], c[j]);
        min = Math.min(min, g);
        if (g === 1) adjacent++;
      }
    // two rest days between sessions are as good as three
    const score = Math.min(min, 2) * 100 - adjacent * 30 - (c.includes((long + 6) % 7) ? 20 : 0) - (c.includes(long) ? 10 : 0) + min;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * What the running plan should make room for: nothing when running comes first, when either kind of
 * training is off, or when the program was told to ignore the runs.
 */
export async function liftAround(db: SupabaseClient, userId: string, longRunDay: number | null): Promise<LiftAround | null> {
  const modes = readModes(await loadPreferences(db, userId));
  if (!modes.running || !modes.strength || modes.focus === "running") return null;
  const { data: prog } = await db.from("strength_programs").select("id, config").eq("user_id", userId).eq("status", "active").maybeSingle();
  const cfg = prog?.config as ProgramConfig | undefined;
  if (!prog || !cfg || cfg.aroundRunning === false) return null;
  const { data: routines } = await db.from("strength_routines").select("heavy_legs").eq("user_id", userId).eq("program_id", prog.id).is("archived_at", null);
  const list = (routines ?? []) as { heavy_legs: boolean }[];
  const legs = list.length ? Math.round((list.filter((r) => r.heavy_legs).length / list.length) * 100) / 100 : 1;
  return { days: liftPattern(cfg, longRunDay), legs, firm: modes.focus === "strength" };
}
