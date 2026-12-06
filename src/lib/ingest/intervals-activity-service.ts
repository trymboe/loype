import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { intervalsSource } from "../integrations/intervals/source";
import { clientFor, getIntervalsIntegration } from "../outbound/service";
import { runSyncTick, type TickResult } from "./engine";
import { SupabaseIngestRepo } from "./supabase-repo";

export interface IntervalsActivityTickOutcome extends Partial<TickResult> {
  configured: boolean;
  error?: string;
}

/**
 * Imports runs from Intervals.icu. Used when the Garmin import fails, so runs
 * still arrive while Garmin's Personal API is down. A run that later also
 * comes in from Garmin is caught by the duplicate check.
 * Errors are kept off the Intervals.icu integration row, which reports workout pushes.
 */
export async function intervalsActivityTick(
  db: SupabaseClient,
  userId: string,
  timezone: string,
  opts: { deadline: number; createIncremental: boolean },
): Promise<IntervalsActivityTickOutcome> {
  const row = await getIntervalsIntegration(db, userId);
  if (!row || row.status === "not_configured") return { configured: false };
  const client = clientFor(row);
  if (!client) return { configured: false };
  const repo = new SupabaseIngestRepo(db, userId, timezone, "intervals_icu");
  try {
    const result = await runSyncTick({ repo, source: intervalsSource(client), deadline: opts.deadline }, { createIncremental: opts.createIncremental });
    return { configured: true, ...result };
  } catch (e) {
    return { configured: true, error: e instanceof Error ? e.message : String(e) };
  }
}
