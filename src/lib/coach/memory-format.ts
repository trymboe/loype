/**
 * Coach memory: short notes the coach keeps about the athlete across
 * conversations. Pure helpers shared by the server and the memory page.
 */

export const MEMORY_CATEGORIES = ["health", "goals", "schedule", "preferences", "background", "other"] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<MemoryCategory, string> = {
  health: "Health and injuries",
  goals: "Goals and motivation",
  schedule: "Schedule and life",
  preferences: "How they like to train",
  background: "Background",
  other: "Other",
};

/** Small on purpose: the notes go into every conversation, and a short list stays useful. */
export const MAX_NOTES = 25;
export const MAX_NOTE_CHARS = 300;

export interface MemoryNote {
  id: string;
  category: MemoryCategory;
  text: string;
  source: "coach" | "athlete";
  created_at: string;
  updated_at: string;
}

/** Notes grouped by category in a fixed order, oldest first within a group. */
export function groupNotes<T extends { category: MemoryCategory; created_at: string }>(notes: T[]): { category: MemoryCategory; notes: T[] }[] {
  return MEMORY_CATEGORIES.map((category) => ({
    category,
    notes: notes.filter((n) => n.category === category).sort((a, b) => a.created_at.localeCompare(b.created_at)),
  })).filter((g) => g.notes.length);
}

/** The notes as the coach sees them at the start of a turn, with ids so it can update them. */
export function renderMemory(notes: MemoryNote[], setupInjury: string | null, opts: { header?: boolean } = {}): string {
  const L: string[] = [];
  if (opts.header !== false) L.push("## Your notes about the athlete (from earlier conversations; keep them current with update_memory)");
  if (!notes.length) L.push("No notes yet.");
  for (const g of groupNotes(notes)) {
    L.push(`${CATEGORY_LABEL[g.category]}:`);
    for (const n of g.notes) {
      const changed = (n.updated_at ?? n.created_at).slice(0, 10);
      const by = n.source === "athlete" ? ", written by the athlete" : "";
      L.push(`- [${n.id}] ${n.text} (noted ${n.created_at.slice(0, 10)}${changed !== n.created_at.slice(0, 10) ? `, updated ${changed}` : ""}${by})`);
    }
  }
  if (setupInjury) L.push(`From the athlete's setup answers (not a note; they can change it in More → Guided setup → About you): injury or niggle to work around: ${setupInjury}`);
  return L.join("\n");
}
