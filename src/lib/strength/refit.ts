import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fitRunsToLifting } from "../planning/service";
import { syncStrengthSchedule } from "./service";

/** After the program or focus changes: first the runs, then lifting around where they ended up. */
export async function refit(db: SupabaseClient, userId: string, today: string): Promise<void> {
  await fitRunsToLifting(db, userId, today).catch(() => undefined);
  await syncStrengthSchedule(db, userId, today).catch(() => undefined);
}
