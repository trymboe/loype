import { Brain, Trash2 } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/feedback/submit-button";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { loadMemories } from "@/lib/coach/memory";
import { CATEGORY_LABEL, groupNotes, MAX_NOTE_CHARS, MAX_NOTES, MEMORY_CATEGORIES, type MemoryCategory, type MemoryNote } from "@/lib/coach/memory-format";
import { formatDay } from "@/lib/dates";
import { addNoteAction, clearNotesAction, deleteNoteAction, updateNoteAction } from "./actions";

export const metadata = { title: "Coach memory" };
export const dynamic = "force-dynamic";

export default async function CoachMemoryPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const notes = await loadMemories(createAdminClient(), user.id);
  const groups = groupNotes(notes);
  const full = notes.length >= MAX_NOTES;

  return (
    <>
      <PageHeader back={{ href: "/coach", label: "Coach" }} title="Coach memory" subtitle={`${notes.length} of ${MAX_NOTES} notes`} />
      <div className="stagger space-y-3">
        <p className="px-1 text-sm leading-relaxed text-muted">
          Every new chat starts with these notes. The coach adds what will matter later, like an injury, your schedule or how you like to train, and updates or removes notes when things change. Your runs, lifts and plan aren&apos;t copied here, because the coach already sees them.
        </p>
        {!notes.length && (
          <EmptyState icon={<Brain size={20} />} title="Nothing remembered yet">
            Tell the coach about an injury, a busy month or what you want from training, and it will keep a note for next time.
          </EmptyState>
        )}
        {groups.map((g) => (
          <Card key={g.category}>
            <CardHeader title={CATEGORY_LABEL[g.category]} className="mb-1" />
            <ul className="divide-hairline">
              {g.notes.map((n) => (
                <NoteRow key={n.id} note={n} />
              ))}
            </ul>
          </Card>
        ))}
        <Card>
          <CardHeader title="Add a note" className="mb-4" />
          {full ? (
            <p className="text-sm text-muted">The coach keeps at most {MAX_NOTES} notes. Remove one to add another.</p>
          ) : (
            <form action={addNoteAction} className="space-y-4">
              <NoteFields />
              <SubmitButton className="btn btn-primary btn-block min-h-12">Save note</SubmitButton>
            </form>
          )}
        </Card>
        {notes.length > 0 && (
          <details className="px-1 text-sm">
            <summary className="cursor-pointer font-medium text-danger">Forget everything</summary>
            <form action={clearNotesAction} className="mt-3 space-y-3">
              <p className="text-muted">Deletes every note. Your chats, training data and plan stay.</p>
              <SubmitButton className="btn btn-secondary btn-sm text-danger">Delete all {notes.length} notes</SubmitButton>
            </form>
          </details>
        )}
      </div>
    </>
  );
}

function NoteRow({ note: n }: { note: MemoryNote }) {
  const day = (iso: string) => formatDay(iso.slice(0, 10), { day: "numeric", month: "short", year: "numeric" });
  return (
    <li className="py-3">
      <p className="text-[0.9375rem] leading-snug">{n.text}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-subtle">
        <span>{n.updated_at && n.updated_at.slice(0, 10) !== n.created_at.slice(0, 10) ? `Updated ${day(n.updated_at)}` : `Noted ${day(n.created_at)}`}</span>
        {n.source === "athlete" && <Badge>By you</Badge>}
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer font-medium text-accent">Edit</summary>
        <form action={updateNoteAction} className="mt-3 space-y-3">
          <input type="hidden" name="noteId" value={n.id} />
          <NoteFields note={n} />
          <div className="flex gap-2">
            <SubmitButton className="btn btn-primary btn-sm">Save</SubmitButton>
            <SubmitButton formAction={deleteNoteAction} className="btn btn-secondary btn-sm text-danger">
              <Trash2 size={15} /> Delete
            </SubmitButton>
          </div>
        </form>
      </details>
    </li>
  );
}

function NoteFields({ note }: { note?: MemoryNote }) {
  return (
    <>
      <label className="block">
        <span className="mb-1.5 block text-sm font-semibold">Note</span>
        <textarea name="text" required rows={2} maxLength={MAX_NOTE_CHARS} defaultValue={note?.text ?? ""} placeholder="e.g. Left knee aches on long downhills" className="input" />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-sm font-semibold">About</span>
        <select name="category" defaultValue={note?.category ?? "health"} className="input">
          {MEMORY_CATEGORIES.map((c: MemoryCategory) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
