/**
 * Keeps the coach cheap without making it worse:
 *
 * - Which model answers. A fast, cheap model (Claude Haiku) takes everyday
 *   questions and small changes; the senior model (Claude Sonnet) takes the
 *   hard ones. Pain, injury and illness go straight to the senior model, and
 *   the fast model hands over itself (the `hand_over` tool) for anything
 *   bigger or when unsure. Once the senior model has answered in a chat
 *   session, follow-ups stay with it.
 * - How much history is sent. Prompt caches last about five minutes, so a
 *   chat reopened later would reload (and pay to re-cache) every earlier tool
 *   call and result. Earlier sessions are sent as their visible text instead,
 *   plus what the coach changed; the coach looks data up again when it needs it.
 *
 * Pure functions only; see service.ts for where they're used.
 */
import type Anthropic from "@anthropic-ai/sdk";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Tier = "fast" | "senior";

/** A prompt cache lives 5 minutes from its last use; leave a little margin. */
export const CACHE_TTL_MS = 4.5 * 60 * 1000;

/** Words that mean the athlete's health is involved (English and Norwegian). */
const HEALTH =
  /\b(pain|painful|hurts?|hurting|injur(y|ies|ed)|niggle|ache|aching|sore(ness)?|strain(ed)?|sprain(ed)?|tendon|tendin\w*|achilles|shin ?splints?|plantar|fractur\w*|knee|hip|ankle|hamstring|calf|calves|sick|illness|fever|flu|covid|dizz\w*|faint\w*|chest|vondt|smerte\w*|skade\w*|skadet|forstu\w*|strekk|syk|sykdom|feber|forkjø\w*|kne|ankel|hofte|lyske|svimmel)\b/i;

/** The athlete asked for the coach's best thinking. */
const DEEP = /\b(think (hard|carefully|deeply)|in depth|deep dive|thorough(ly)?|tenk (grundig|nøye))\b/i;

export interface RouteInput {
  text: string;
  /** an assistant row of the current chat session came from the senior model */
  seniorInSession: boolean;
}

/** Which model starts a turn, and why (stored nowhere; for logs and tests). */
export function chooseTier(input: RouteInput): { tier: Tier; reason: string } {
  if (HEALTH.test(input.text)) return { tier: "senior", reason: "health" };
  if (DEEP.test(input.text)) return { tier: "senior", reason: "asked for depth" };
  if (input.seniorInSession) return { tier: "senior", reason: "follow-up in a senior session" };
  return { tier: "fast", reason: "default" };
}

/** Tools only the senior model gets: plan-wide changes and restructures. */
export const SENIOR_ONLY_TOOLS = new Set(["edit_plan", "scale_plan", "change_plan_settings", "start_plan_earlier", "restore_plan_version", "set_workout_steps", "change_strength_program"]);

export const HAND_OVER = "hand_over";

export const HAND_OVER_TOOL: Anthropic.Beta.BetaTool = {
  name: HAND_OVER,
  description:
    "Pass this message to the senior coach, who has more time and every planning tool. Call it as your first action, before writing anything, whenever the message needs more than a quick answer or a small change (see the rules in your instructions). The senior coach sees everything you've seen and answers the athlete; you write nothing more.",
  input_schema: { type: "object", properties: { reason: { type: "string", description: "One short line on why" } }, required: ["reason"], additionalProperties: false },
};

/** Added to the system prompt when the fast model answers. */
export const FAST_ADDENDUM = `

# Your role in this chat
You're the first coach the athlete reaches: you handle everyday questions and small, clear changes yourself, quickly. A senior coach with more time and every planning tool takes the harder ones. Hand over with hand_over, as your first action and before writing anything, when the message:
- involves pain, an injury, a niggle, illness or anything about their health;
- asks for a change to more than two sessions, a new or reshaped plan or program, different plan settings, a new goal or target, or moving the plan's start;
- asks to raise training load in a way the app's safety checks might question, or weighs conflicting goals (a race against strength gains, travel against a key block);
- needs a real judgement on their fitness, a race strategy, or a trend over months;
- or whenever you're not sure you'd give the answer a top coach would.
Everything else is yours: what's on today, how a run went, a pace or zone, moving or skipping one session, swapping an exercise, a route, logging feedback, saving a note. Don't mention the handover to the athlete.`;

export interface StoredRow {
  seq: number;
  role: string;
  kind: string;
  content: any;
  display_text: string | null;
  snapshot_hash: string | null;
  actions?: { summary?: string }[] | null;
  undone_at?: string | null;
  model?: string | null;
  created_at: string;
}

/**
 * Where the current chat session starts: rows from this index on are sent
 * verbatim (their cache is warm or the turn starts it), earlier rows as text.
 * A session starts at an athlete message sent more than CACHE_TTL_MS after
 * the row before it. Returns rows.length when the new message itself starts one.
 */
export function sessionStart(rows: StoredRow[], now: number, ttlMs = CACHE_TTL_MS): number {
  if (!rows.length) return 0;
  const t = (r: StoredRow) => new Date(r.created_at).getTime();
  if (now - t(rows[rows.length - 1]) > ttlMs) return rows.length;
  for (let i = rows.length - 1; i > 0; i--) if (rows[i].kind === "user" && t(rows[i]) - t(rows[i - 1]) > ttlMs) return i;
  return 0;
}

/**
 * Earlier sessions as plain text: one user message per athlete message and
 * one assistant message per reply, with what the coach changed. No snapshots,
 * tool calls, tool results or thinking. Deterministic, so the prefix stays
 * cacheable for the rest of the session.
 */
export function compactHistory(rows: StoredRow[]): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  let reply: { texts: string[]; changes: string[]; undone: boolean } | null = null;
  const flush = () => {
    if (!reply) return;
    const parts = [...reply.texts];
    if (reply.changes.length) parts.push(`[Changed in the app${reply.undone ? ", later undone by the athlete" : ""}: ${reply.changes.join("; ")}]`);
    if (parts.length) out.push({ role: "assistant", content: [{ type: "text", text: parts.join("\n\n") }] });
    reply = null;
  };
  for (const r of rows) {
    if (r.kind === "user") {
      flush();
      if (r.display_text) out.push({ role: "user", content: [{ type: "text", text: r.display_text }] });
      continue;
    }
    reply ??= { texts: [], changes: [], undone: false };
    if (r.kind === "assistant" && r.display_text) reply.texts.push(r.display_text);
    for (const a of r.actions ?? []) if (a?.summary) reply.changes.push(a.summary);
    if (r.undone_at && r.actions?.length) reply.undone = true;
  }
  flush();
  return out;
}
