import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysIso } from "../dates";
import { loadLibrary } from "./service";
import { readModes } from "./modes";
import type { ProgramConfig } from "./types";
import { renderStrength } from "./coach-format";


/** What the coach sees about strength training: the program, recent and upcoming sessions, best lifts. */
export async function strengthSnapshot(db: SupabaseClient, userId: string, today: string): Promise<string> {
  const [lib, { data: prog }, { data: sessions }, { data: sets }] = await Promise.all([
    loadLibrary(db, userId),
    db.from("strength_programs").select("config").eq("user_id", userId).eq("status", "active").maybeSingle(),
    db.from("strength_sessions").select("date, title, status, modifier, set_count, total_volume_kg, rpe, duration_s").eq("user_id", userId).gte("date", addDaysIso(today, -42)).lte("date", addDaysIso(today, 14)).order("date"),
    db.from("strength_sets").select("exercise_id, e1rm_kg, weight_kg, reps, date").eq("user_id", userId).gte("date", addDaysIso(today, -180)).not("e1rm_kg", "is", null).order("e1rm_kg", { ascending: false }).limit(1000),
  ]);
  if (!prog && !(sessions ?? []).length) return "";
  const { data: prof } = await db.from("athlete_profile").select("preferences").eq("user_id", userId).maybeSingle();
  return renderStrength(lib, (prog?.config as ProgramConfig | undefined) ?? null, sessions ?? [], sets ?? [], today, readModes(prof?.preferences).focus);
}
