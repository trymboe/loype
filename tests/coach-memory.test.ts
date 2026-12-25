/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { MAX_NOTES, renderMemory, type MemoryNote } from "@/lib/coach/memory-format";
import { FakeDb } from "./fake-db";

const U = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const nid = (n: number) => `00000000-0000-4000-8000-0000000001${n.toString().padStart(2, "0")}`;
const note = (n: number, over: Partial<MemoryNote> & { user_id?: string } = {}) => ({
  id: nid(n),
  user_id: U,
  category: "health",
  text: `Note ${n}`,
  source: "coach",
  created_at: `2026-12-${String(n).padStart(2, "0")}T10:00:00Z`,
  updated_at: `2026-12-${String(n).padStart(2, "0")}T10:00:00Z`,
  ...over,
});

describe("coach memory tool", async () => {
  const { runTool } = await import("@/lib/coach/tools");
  const { undoMemory } = await import("@/lib/coach/memory");
  const call = (db: FakeDb, changes: any[]) => {
    const ctx = { db: db as any, userId: U, today: "2026-12-25", conversationId: "conv-1", actions: [] as any[] };
    return runTool("update_memory", { changes }, ctx).then((out) => ({ out, actions: ctx.actions }));
  };
  const change = (action: string, id: string | null, text: string | null, category: string | null = null) => ({ action, id, text, category });

  it("adds, rewrites and removes notes in one call, and can put them back", async () => {
    const db = new FakeDb({ coach_memories: [note(1, { text: "Works night shifts in December" , category: "schedule" }), note(2, { text: "Knee ache on downhills" })] });
    const r = await call(db, [change("add", null, "Wants to run a marathon in 2028", "goals"), change("update", nid(2), "Knee ache on downhills settled by 2026-12-20"), change("remove", nid(1), null)]);
    expect(r.out).toMatch(/^Saved\. Your notes now \(2 of at most 25\)/);
    expect(r.out).toMatch(/Wants to run a marathon/);
    expect(db.rows("coach_memories").map((n) => n.text).sort()).toEqual(["Knee ache on downhills settled by 2026-12-20", "Wants to run a marathon in 2028"]);
    expect(r.actions.map((a) => a.kind)).toEqual(["memory", "memory", "memory"]);
    expect(r.actions.map((a) => a.summary)).toEqual(["Remembered: Wants to run a marathon in 2028", "Updated note: Knee ache on downhills settled by 2026-12-20", "Forgot: Works night shifts in December"]);

    await undoMemory(db as any, U, r.actions.filter((a) => a.memory).map((a) => a.memory));
    expect(db.rows("coach_memories").map((n) => n.text).sort()).toEqual(["Knee ache on downhills", "Works night shifts in December"]);
  });

  it("changes nothing when one change is wrong", async () => {
    const db = new FakeDb({ coach_memories: [note(1), note(2, { user_id: OTHER, text: "Someone else's note" })] });
    for (const bad of [
      [change("add", null, "Fine note", "goals"), change("update", nid(9), "x")],
      [change("remove", nid(2), null)], // another athlete's note
      [change("add", null, "note 1", "health")], // duplicate
      [change("add", null, "No category", null)],
      [change("update", nid(1), "a"), change("remove", nid(1), null)],
    ]) {
      const r = await call(db, bad);
      expect(r.out).toMatch(/^Nothing changed:/);
      expect(r.actions).toEqual([]);
    }
    expect(db.rows("coach_memories")).toHaveLength(2);
  });

  it("keeps the list short", async () => {
    const db = new FakeDb({ coach_memories: Array.from({ length: MAX_NOTES }, (_, i) => note(i + 1)) });
    expect((await call(db, [change("add", null, "One more", "other")])).out).toMatch(/more than 25\. Merge related notes/);
    // removing one makes room in the same call
    expect((await call(db, [change("remove", nid(1), null), change("add", null, "One more", "other")])).out).toMatch(/^Saved/);
  });

  it("rejects notes that are too long", async () => {
    await expect(call(new FakeDb(), [change("add", null, "x".repeat(301), "other")])).rejects.toThrow(/under 300 characters/);
  });
});

describe("coach memory in the snapshot", () => {
  it("groups notes with ids and dates, marks the athlete's own, and adds the setup injury", () => {
    const text = renderMemory(
      [note(3, { text: "Prefers morning runs", category: "preferences", source: "athlete" }) as any, note(1, { text: "Achilles sore", updated_at: "2026-12-10T08:00:00Z" }) as any],
      "Achilles gets sore after hills",
    );
    expect(text).toContain("## Your notes about the athlete");
    expect(text.indexOf("Health and injuries:")).toBeLessThan(text.indexOf("How they like to train:"));
    expect(text).toContain(`- [${nid(1)}] Achilles sore (noted 2026-12-01, updated 2026-12-10)`);
    expect(text).toContain("Prefers morning runs (noted 2026-12-03, written by the athlete)");
    expect(text).toMatch(/setup answers.*Achilles gets sore after hills/);
  });

  it("says when there's nothing to remember", () => {
    expect(renderMemory([], null)).toMatch(/No notes yet\./);
  });
});
