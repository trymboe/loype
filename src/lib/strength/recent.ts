import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Exercise ids you've logged, most recent first. */
export async function recentExerciseIds(db: SupabaseClient, userId: string, limit = 60): Promise<string[]> {
  const { data } = await db.from("strength_sets").select("exercise_id, date").eq("user_id", userId).order("date", { ascending: false }).limit(1500);
  const out: string[] = [];
  for (const r of data ?? []) if (!out.includes(r.exercise_id)) out.push(r.exercise_id);
  return out.slice(0, limit);
}
