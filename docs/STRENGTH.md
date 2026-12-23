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

The running plan gives way too (`lift-days.ts`, `planning/generator.ts`). Lifting gets a fixed set of
weekdays, as far apart as the ticked days allow. Balanced: those days only settle ties between equally
good running days. Strength first: long and hard runs move off them where the week has room. Runs never
end up closer together because of lifting, and a long-run day the athlete fixed stays. When the focus or
the program changes, the coming weeks are recalculated once and saved as a plan version.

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

## Watch and phone

The watch records heart rate, time and calories; exercises, weight and reps are logged in the app.
`watch.ts` joins the two by time, whichever arrives first:

1. A workout logged at the same time, or started within three hours of stopping the watch, gets the
   watch's numbers.
2. Otherwise the session planned that day is marked done.
3. Otherwise it becomes a new workout.

In 2 and 3 the sets the watch counted are used (`watch_only`) until the athlete logs their own. A set is
only given an exercise when the watch named it, or knew the movement (`watch-match.ts`); others are left
out. Recordings come through the same sync as runs (Garmin, Intervals.icu fallback, Strava) but never
become an `activities` row. Strength recordings skipped before this existed are queued once.

Training load: heart rate (TRIMP) or the effort rating, whichever is higher, because heart rate
understates heavy lifting. The effort mapping in `strengthTrimp` is our own estimate. Without a watch and
without an effort rating, a workout adds no load.

## Coach and weekly recap

The coach can move, skip, lighten, add and remove sessions, change exercises for one day or in a routine,
and change the program's days and the focus (`coach/strength-tools.ts`). Every change stores what it
replaced, so Undo works. It can't start a program.

The weekly recap covers whichever kinds of training were on that week.

## Import from Strong

`/strength/import` reads Strong's CSV in the browser for a preview and again on the server when importing
(`strong-import.ts` is pure, `strong-service.ts` writes). It handles both layouts Strong has used (comma and
semicolon), and asks for kg or lb when the file doesn't say.

- **Matching.** Same movement and same equipment, or it doesn't count as a match. A match never drops data:
  sets with weight can't go to an exercise that only logs reps. Ambiguous names are listed first to check.
  Everything else becomes the athlete's own exercise, with equipment and muscles read from the name.
- **History.** Workouts are stored as finished sessions, so progress, records and suggested weights use them.
  Records are worked out in the order the workouts happened, and marks on workouts already in the app are
  updated. A timer left running (over six hours) gives no duration.
- **Again.** `import_key` (start time and name) makes a second import add only new workouts, with the matches
  used before. A workout logged in the app at the same time is kept; a bare watch recording gets the sets.
- **Undo.** The same page removes everything the import added.

## Not covered yet

Planned strength sessions are not sent to the watch.
