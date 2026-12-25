import "server-only";
import type OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { readBackground } from "../onboarding/state";
import { MEMORY_CATEGORIES, MAX_NOTE_CHARS, MAX_NOTES, renderMemory, type MemoryCategory, type MemoryNote } from "./memory-format";
import type { ToolContext } from "./tools";

export { MEMORY_CATEGORIES, MAX_NOTE_CHARS, MAX_NOTES, renderMemory, type MemoryCategory, type MemoryNote };

/** How to put the notes back the way they were before one change. */
export interface MemoryUndo {
  /** notes the coach added */
  created: string[];
  /** notes as they were before the coach rewrote or removed them */
  before: MemoryNote[];
}

const COLS = "id, category, text, source, created_at, updated_at";

export async function loadMemories(db: SupabaseClient, userId: string): Promise<MemoryNote[]> {
  const { data, error } = await db.from("coach_memories").select(COLS).eq("user_id", userId).order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as MemoryNote[];
}

/** The memory section of the coach's snapshot: the notes, plus the injury the athlete wrote during setup. */
export async function memorySnapshot(db: SupabaseClient, userId: string): Promise<string> {
  const [notes, { data: profile }] = await Promise.all([loadMemories(db, userId), db.from("athlete_profile").select("preferences").eq("user_id", userId).maybeSingle()]);
  const bg = readBackground(profile?.preferences);
  return renderMemory(notes, bg.injuryConcern ? (bg.injuryNote ?? "an injury or recurring niggle (no details given)") : null);
}

// ---------- the coach's tool ----------

const CHANGE = z.object({
  action: z.enum(["add", "update", "remove"]),
  id: z.string().uuid().nullable(),
  category: z.enum(MEMORY_CATEGORIES).nullable(),
  text: z.string().max(MAX_NOTE_CHARS, `keep a note under ${MAX_NOTE_CHARS} characters`).nullable(),
});

export const memorySchemas = {
  update_memory: z.object({ changes: z.array(CHANGE).min(1).max(12) }),
};
export type MemoryToolName = keyof typeof memorySchemas;
export const isMemoryTool = (n: string): n is MemoryToolName => n in memorySchemas;

const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const MEMORY_TOOLS: OpenAI.Responses.FunctionTool[] = [
  {
    type: "function",
    name: "update_memory",
    description:
      "Change your long-term notes about the athlete, which every future conversation starts with. Add a note for something new and lasting, update a note when it changed (prefer this to adding a near-duplicate), remove one that is resolved, outdated or no longer useful. Several changes in one call. Returns the notes as they are now.",
    strict: true,
    parameters: obj({
      changes: {
        type: "array",
        items: obj({
          action: { type: "string", enum: ["add", "update", "remove"] },
          id: { type: ["string", "null"], description: "The note's id for update and remove; null for add" },
          category: { type: ["string", "null"], enum: [...MEMORY_CATEGORIES, null], description: "For add (required) and update (null keeps it)" },
          text: { type: ["string", "null"], description: `The whole note, one or two short sentences, at most ${MAX_NOTE_CHARS} characters, with a date when timing matters. For add and update; null for remove` },
        }),
      },
    }),
  },
];

export const MEMORY_TOOL_STATUS: Record<MemoryToolName, string> = { update_memory: "Updating my notes" };

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export async function runMemoryTool(_name: MemoryToolName, input: z.infer<(typeof memorySchemas)["update_memory"]>, ctx: ToolContext): Promise<string> {
  const notes = await loadMemories(ctx.db, ctx.userId);
  const byId = new Map(notes.map((n) => [n.id, n]));
  // check everything first, so one bad change leaves the notes untouched
  const problems: string[] = [];
  const touched = new Set<string>();
  let count = notes.length;
  input.changes.forEach((c, i) => {
    const at = `change ${i + 1}`;
    const text = c.text?.trim() ?? "";
    if (c.action === "add") {
      if (!text) problems.push(`${at}: add needs text`);
      if (!c.category) problems.push(`${at}: add needs a category`);
      if (text && notes.some((n) => n.text.trim().toLowerCase() === text.toLowerCase())) problems.push(`${at}: that note already exists`);
      count++;
      return;
    }
    if (!c.id || !byId.has(c.id)) return void problems.push(`${at}: no note with id ${c.id ?? "null"}`);
    if (touched.has(c.id)) problems.push(`${at}: the same note is changed twice`);
    touched.add(c.id);
    if (c.action === "update" && !text && !c.category) problems.push(`${at}: update needs new text or a category`);
    if (c.action === "remove") count--;
  });
  if (count > MAX_NOTES) problems.push(`that would make ${count} notes, more than ${MAX_NOTES}. Merge related notes or remove ones that no longer matter first`);
  if (problems.length) return `Nothing changed: ${problems.join("; ")}.`;

  const undo: MemoryUndo = { created: [], before: [] };
  const summaries: string[] = [];
  for (const c of input.changes) {
    const text = c.text?.trim() || null;
    if (c.action === "add") {
      const { data, error } = await ctx.db
        .from("coach_memories")
        .insert({ user_id: ctx.userId, category: c.category, text, source: "coach", conversation_id: ctx.conversationId ?? null })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      undo.created.push(data.id);
      summaries.push(`Remembered: ${clip(text!)}`);
    } else {
      const old = byId.get(c.id!)!;
      undo.before.push(old);
      if (c.action === "update") {
        const patch: Record<string, unknown> = { source: "coach", conversation_id: ctx.conversationId ?? null, updated_at: new Date().toISOString() };
        if (text) patch.text = text;
        if (c.category) patch.category = c.category;
        const { error } = await ctx.db.from("coach_memories").update(patch).eq("id", old.id).eq("user_id", ctx.userId);
        if (error) throw new Error(error.message);
        summaries.push(`Updated note: ${clip(text ?? old.text)}`);
      } else {
        const { error } = await ctx.db.from("coach_memories").delete().eq("id", old.id).eq("user_id", ctx.userId);
        if (error) throw new Error(error.message);
        summaries.push(`Forgot: ${clip(old.text)}`);
      }
    }
  }
  for (const summary of summaries) ctx.actions.push({ kind: "memory", summary, ...(summary === summaries[0] ? { memory: undo } : {}) });
  const now = await loadMemories(ctx.db, ctx.userId);
  return `Saved. Your notes now (${now.length} of at most ${MAX_NOTES}):\n${renderMemory(now, null, { header: false })}`;
}

/** Puts the notes back as they were before the coach's changes, newest change first. */
export async function undoMemory(db: SupabaseClient, userId: string, undos: MemoryUndo[]) {
  for (const u of [...undos].reverse()) {
    if (u.created.length) await db.from("coach_memories").delete().in("id", u.created).eq("user_id", userId);
    for (const n of u.before) {
      const { data } = await db.from("coach_memories").select("id").eq("id", n.id).eq("user_id", userId).maybeSingle();
      const row = { category: n.category, text: n.text, source: n.source };
      if (data) await db.from("coach_memories").update(row).eq("id", n.id).eq("user_id", userId);
      else await db.from("coach_memories").insert({ id: n.id, user_id: userId, created_at: n.created_at, ...row });
    }
  }
}
