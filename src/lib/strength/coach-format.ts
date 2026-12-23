/** Strength part of the coach's snapshot. Pure. */
import { exerciseName, type Library } from "./library";
import { STRENGTH_GOAL_LABEL, type ProgramConfig } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */

export function renderStrength(lib: Library, cfg: ProgramConfig | null, sessions: any[], sets: any[], today: string, focus: string | null = null): string {
  const L: string[] = ["", "## Strength training (logged in Løype; sessions are on the same plan as the runs)"];
  if (focus) L.push(`Athlete's main focus: ${focus === "running" ? "running first (lifting gives way to key runs)" : focus === "strength" ? "strength first (lifting keeps its days and load; running is secondary)" : "balanced (both matter)"}. Respect it in advice; it can change, e.g. back to lifting after a race.`);
  if (cfg) L.push(`Program: ${STRENGTH_GOAL_LABEL[cfg.goal].label}, ${cfg.daysPerWeek}×/week, ${cfg.level}, ${cfg.access}, ~${cfg.sessionMinutes} min.`);
  else L.push("No strength program; sessions are logged ad hoc.");
  const done = sessions.filter((s) => s.status === "completed" && s.date <= today);
  const next = sessions.filter((s) => s.status === "planned" && s.date >= today);
  if (done.length) L.push(`Done (last 6 weeks, ${done.length}): ${done.map((s) => `${s.date} ${s.title} (${s.set_count ?? 0} sets, ${Math.round(s.total_volume_kg ?? 0)} kg${s.rpe ? `, RPE ${s.rpe}` : ""})`).join("; ")}.`);
  const missed = sessions.filter((s) => s.status === "planned" && s.date < today).length;
  if (missed) L.push(`Missed planned strength sessions in the last 6 weeks: ${missed}.`);
  if (next.length) L.push(`Upcoming: ${next.map((s) => `${s.date} ${s.title}${s.modifier !== "normal" ? ` (${s.modifier})` : ""}`).join("; ")}.`);
  const best = new Map<string, { e: number; w: number; r: number; d: string }>();
  for (const s of sets) {
    const b = best.get(s.exercise_id);
    if (!b || s.e1rm_kg > b.e) best.set(s.exercise_id, { e: s.e1rm_kg, w: s.weight_kg, r: s.reps, d: s.date });
  }
  const top = [...best.entries()].sort((a, b) => b[1].e - a[1].e).slice(0, 8);
  if (top.length) L.push(`Best sets, last 6 months (estimated 1RM, Epley): ${top.map(([id, b]) => `${exerciseName(lib, id)} ${b.w}×${b.r} → ~${Math.round(b.e)} kg (${b.d})`).join("; ")}.`);
  return L.join("\n");
}
