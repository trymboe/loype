"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { MAX_NOTE_CHARS, MAX_NOTES, MEMORY_CATEGORIES } from "@/lib/coach/memory-format";

async function user() {
  const u = await getSessionUser();
  if (!u) throw new Error("Not signed in");
  return u;
}

const Note = z.object({
  category: z.enum(MEMORY_CATEGORIES),
  text: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().min(1).max(MAX_NOTE_CHARS)),
});
const parse = (form: FormData) => Note.parse({ category: form.get("category"), text: form.get("text") });
const done = () => revalidatePath("/coach/memory");

/** A note the athlete writes themselves. */
export async function addNoteAction(form: FormData) {
  const u = await user();
  const db = createAdminClient();
  const { count } = await db.from("coach_memories").select("id", { count: "exact", head: true }).eq("user_id", u.id);
  if ((count ?? 0) >= MAX_NOTES) throw new Error(`The coach keeps at most ${MAX_NOTES} notes. Remove one first.`);
  const { error } = await db.from("coach_memories").insert({ user_id: u.id, source: "athlete", ...parse(form) });
  if (error) throw new Error("Could not save the note");
  done();
}

export async function updateNoteAction(form: FormData) {
  const u = await user();
  const id = z.string().uuid().parse(form.get("noteId"));
  const { error } = await createAdminClient().from("coach_memories").update({ source: "athlete", ...parse(form) }).eq("id", id).eq("user_id", u.id);
  if (error) throw new Error("Could not save the note");
  done();
}

export async function deleteNoteAction(form: FormData) {
  const u = await user();
  const id = z.string().uuid().parse(form.get("noteId"));
  await createAdminClient().from("coach_memories").delete().eq("id", id).eq("user_id", u.id);
  done();
}

export async function clearNotesAction() {
  const u = await user();
  await createAdminClient().from("coach_memories").delete().eq("user_id", u.id);
  done();
}
