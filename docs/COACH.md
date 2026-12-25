# Coach

A chat coach on the Coach tab (floating button on phones, side menu on desktop). It talks with the athlete about their own runs, fitness, plan and routes, and changes things for them when asked.

## Model and API

Two providers, in this order (`src/lib/coach/llm.ts`):

1. **Claude** (Anthropic Messages API) when `ANTHROPIC_API_KEY` is set, streamed, with adaptive thinking, on two tiers (`src/lib/coach/router.ts`):
   - **Fast**: `claude-haiku-5-5` (override with `COACH_FAST_MODEL`) at effort `medium` answers by default. It gets every tool except the plan-wide ones (`edit_plan`, `scale_plan`, `change_plan_settings`, `start_plan_earlier`, `restore_plan_version`, `set_workout_steps`, `change_strength_program`), plus `hand_over`. Its prompt adds a "Your role in this chat" section: hand over for health, changes to more than two sessions, new plans or settings, risky load increases, conflicting goals, real judgement calls, or when unsure.
   - **Senior**: `claude-sonnet-5-5` (override with `COACH_CLAUDE_MODEL`) at effort `high`, with every tool. It starts the turn when the message mentions pain, injury or illness (English and Norwegian word list) or asks for depth, and for follow-ups in a chat session the senior model already answered in. It takes over mid-turn when the fast model calls `hand_over` (that round is stored for the transcript and usage but not replayed; the fast model's earlier look-ups in the turn are, and Sonnet reads Haiku's thinking), or when the fast model declines or fails.
   - `COACH_ROUTER=off` sends everything to the senior model.
2. **OpenAI** (Responses API) when `OPENAI_API_KEY` is set: model `gpt-6-luna` (override with `COACH_MODEL`), reasoning effort `high`, streamed.

Fallback: with both keys, every request goes to Claude first. If a senior Claude request fails (after one SDK retry) or Claude declines it (`stop_reason: "refusal"`) before any text reached the athlete, the rest of that reply runs on OpenAI. The next message tries Claude again. With only one key, that provider is used alone. Run check-ins (`checkin.ts`) follow the same order.

Storage and replay:
- Each stored message keeps the format of the provider that produced it. `llm.ts` converts a stored history to either format: Claude messages become Responses items and back (tool calls and results carry over; Claude thinking only goes back to Claude, OpenAI's encrypted reasoning only to OpenAI).
- A conversation is pinned to the primary model (`coach_conversations.model`). A conversation started on another model, or another prompt version, continues from its visible text only.
- Chat sessions: prompt caches expire after about 5 minutes, so a chat reopened later used to reload, and pay to re-cache, every earlier snapshot, tool call, tool result and thinking block (up to 90k tokens per message in December 2026). Now only the current session (messages less than 4.5 minutes apart, `sessionStart`) is replayed verbatim; earlier sessions go as their visible text, one message per athlete message and reply, with the changes the coach made in brackets (`compactHistory`). Both parts are deterministic, so the prefix still caches for the rest of the session.
- Claude: the current session is replayed verbatim, thinking blocks and signatures included, so it stays append-only. Requests send `thinking.block_binding.prefix_mismatch_behavior: "drop_block"` (beta `thinking-binding-controls-2026-08-01`), so a block that no longer matches its conversation (e.g. after a failed turn was repaired) is dropped instead of failing the request. Top-level `cache_control` caches the system prompt, tools and history.
- OpenAI: `store: false`, nothing is kept at OpenAI. Reasoning comes back as encrypted content (`include: ["reasoning.encrypted_content"]`) and is stored with the conversation. `prompt_cache_key` per conversation.
- The instructions and tool list are fixed per tier, so the prefix caches on both providers (each Claude model has its own cache).

## Data the coach sees

Only the signed-in athlete's rows. Each message carries a short snapshot (`src/lib/coach/data.ts`, `format.ts`): the coach's notes about the athlete, headline fitness (VDOT, threshold, CTL/ATL/TSB, longest recent run), six weeks of volume, runs of the last 14 days, the plan a week either side with pending proposals, strength training, and pointers to what the tools hold, with every number labelled measured / calculated / estimated. It's sent again whenever the replayed session doesn't already hold the same snapshot. Everything else is fetched on demand with the read tools: `get_fitness` (paces, HR zones, predictions, best efforts, evidence, how the estimates moved), runs, run detail, metric history, weekly volume, plan workouts and overview, plan history, wellness, routes, strength plan.

## Memory across conversations (`src/lib/coach/memory.ts`)

Each conversation replays its own full history, but a new conversation starts from scratch except for the coach's notes about the athlete (`coach_memories`, migration 0015). The notes are the first section of the snapshot, grouped by category (health, goals, schedule, preferences, background, other) with ids and dates, followed by the injury the athlete wrote during setup, if any.

- The coach keeps them itself with `update_memory` (add, update, remove; up to 12 changes per call, checked as a whole so one bad change leaves everything as it was). The prompt's Memory section says what is worth a note (lasting things the app's data doesn't already hold: injuries and niggles, life and schedule, goals and motivation, preferences, background) and what isn't (runs, plan, settings, metrics, one-off and passing things), and asks it to update or merge rather than add duplicates, to turn a healed injury into history instead of deleting it, and to leave the athlete's own notes alone.
- Limits: 25 notes of at most 300 characters, so the list stays short enough to go into every conversation.
- Changes show in the chat's changes card ("Noted for later") with Undo, which puts the notes back as they were.
- The athlete can read, edit, add and delete notes on Coach → memory (brain icon, also under More). Notes they write are marked as theirs. Deleting training data keeps the notes (like the profile); deleting everything removes them; the export includes them.
- Run check-ins don't read the notes yet.

## What it can do (`src/lib/coach/tools.ts`)

Everything the athlete can do in the app for their plan, routes and runs, and a bit more:

| Tool | What it does |
| --- | --- |
| `edit_workout` | move, skip, restore, swap for easy or rest, lock, unlock |
| `replace_workout` | turn a session into another type (e.g. intervals into a long run), built by the planner |
| `add_workout` | add a session on a day |
| `set_workout_steps` | rewrite a session's structure |
| `change_plan_settings` | run days, runs per week, long-run day, weekly cap, intervals / long runs / strides, target time, weekly km, race name; recalculates the weeks ahead |
| `get_plan_overview` | the whole plan week by week (phase, target and planned minutes, every session with id) |
| `edit_plan` | up to 150 operations (move, skip, restore, replace, resize, add, lock, unlock) across the whole plan, checked as a whole (schedule, week-to-week jumps, first week vs recent running, long runs vs longest recent run), one version, one Undo |
| `scale_plan` | make every session in a date range ±% longer (all / easy / long sessions), same checks |
| `start_plan_earlier` | move a not-yet-started plan's start earlier and rebuild it from that week |
| `restore_plan_version` | go back to an earlier plan version |
| `respond_to_proposal` | accept or decline a pending adaptation proposal |
| `update_route`, `link_route_to_workout`, `save_run_as_route`, `delete_route` | routes |
| `save_run_feedback`, `set_run_type` | run check-ins and type corrections |
| `update_memory` | add, rewrite or remove its notes about the athlete (see Memory) |

Not available: creating or deleting a plan, deleting data, account and password, Garmin connection, drawing routes on the map.

## Safety: warn, then let the athlete decide

Increases go through the app's own checks before they're applied: `loadIssues` (long-run jumps against the last 30 days, weekly and hard minutes, the same rules as the planner and the step editor), `validateSchedule` / `moveIssues` (hard days back to back, unavailable days), and for settings `settingsRisks` (runs per week, weekly cap and km target against the last 4 weeks, adding intervals, a faster target vs the prediction). If anything is flagged, the tool returns the warnings instead of acting; the coach explains them and only repeats the call with `confirmed: true` after the athlete agrees. Completed, locked (until unlocked) and race workouts can't be changed.

## Undo

Each tool round stores what it changed (`coach_messages.actions`, migration 0007) with the plan version from before. The chat shows the changes under the reply with an Undo button (`undoCoachActions`): it restores that version, removes sessions the coach added, and for settings changes restores the old settings and recalculates the weeks ahead. Route and run changes aren't undone by it.

## Check-in after key sessions

A run matched to a key session (long run, intervals, tempo/threshold, time trial, race, or anything the plan marks key) gets a one-to-two sentence check-in on its page (`src/lib/coach/checkin.ts`): did it hit the session's goal, and what it means for the plan, with an injury-risk warning when RPE, discomfort, legs or HR drift call for one. It's written from deterministic inputs (planned steps and targets, execution verdict, reps vs laps, laps, splits, steady-part HR drift, RPE and feedback, CTL/ATL/TSB going into the day, the 4 weeks up to the run) by one non-streamed call (`store: false`), fetched by the page after it renders (`POST /api/activities/[id]/checkin`), and cached in `coach_checkins` (migration 0012). The cache key is the check-in version, the matched workout and the feedback, so a new or changed RPE/feedback regenerates it. No API key or any error: nothing is shown. Tapping it opens the coach with the check-in as its first message, and the run's inputs go with the first question as `<run_context>`.

## Storage

`coach_conversations` and `coach_messages` (migration 0006), append-only. A conversation started on another model or prompt version continues from its visible text only.
