# Strength training

Strength and running are two parts of one plan. Either can be turned off under More → Training types.
Code: `src/lib/strength/` (pure logic and services), `src/app/(app)/strength/` and
`src/components/strength/` (screens), migration `0014_strength.sql`.

## Focus

The app does not assume which kind of training matters most. The athlete picks a focus, and it decides
who gives way when the two compete (`schedule.ts`):

| Focus | Strength sessions |
| --- | --- |
| Running first | Leg-heavy sessions avoid the day before a long or quality run, and are lighter if no other day works. Running recovery weeks are deloads. One light session in taper and race week. |
| Balanced (default) | Same choice of days, but full load. One session fewer in the taper, one light one in race week. |
| Strength first | Spacing between lifting days decides. Full load and a deload every fourth week, whatever the running phase. |

Always: nothing on race day or the day before. Without a running plan, every fourth week is a deload.
The running planner does not move runs to suit lifting, in any focus.

Focus also orders the cards on Today and picks which half of Progress opens first.

## Programs, routines and sessions

- A **program** rotates its routines over the chosen days. One is active at a time. Upcoming sessions are
  recalculated when the running plan changes; completed and skipped sessions, and ones the athlete
  placed, stay put.
- A **routine** is a list of exercises with sets, rep range and rest.
- A **session** is one planned or logged workout. Its sets are also stored one row each in
  `strength_sets`, which history, records and progress read.

## Numbers

- **Next target:** double progression. When every working set reaches the top of the rep range, add the
  smallest sensible load. Two sessions short of the range at the same load: back off about 10 %. Light,
  deload and cut-short sessions never raise the load.
- **Estimated 1RM:** Epley, `load × (1 + reps / 30)`, with reps capped at 12.
- **Sets per muscle group:** a set counts 1 for main muscles and 0.5 for helpers. Warm-ups don't count.

## Exercises

The built-in library is `exercises.ts`. Its ids are stored in logged sets, so never rename or remove
one. Custom exercises live in `custom_exercises`; deleting one archives it, so old workouts keep its name.

## Not covered yet

The weekly recap is about running only, the coach can read strength data but not change strength
sessions, and strength activities are not imported from a watch.
