# What Regymin Is For

One user, one body, one goal. This document exists so that every design decision has
something to check itself against, and so a feature that cannot answer "which of these
does it serve?" gets questioned before it gets built.

## The goal

**Reach the goal weight without losing muscle, then stay there and get stronger and more mobile —
and still have the data a year from now.**

Two phases, and the second one is not an afterthought. The cut is the current phase, not the
point of the app; treating it as the point is how a tracker ends up useless the week you
stop cutting.

The mechanism is not complicated and the app does not pretend otherwise: a calorie deficit
does the weight loss, lifting preserves the muscle while it happens, and the app's job is to
make the daily inputs cheap enough to actually record and the weekly signal honest enough to
act on. In phase two the same loop runs with a different target — the scale should not move,
and the numbers worth watching move to the bar and the stretch.

### The phase is derived, not declared

There is no phase setting. The daily calorie deficit is the one knob, and the phase follows
from it: a real deficit means cutting, roughly zero means maintaining, negative means
gaining. Same reason as everything else here — a stored phase could disagree with the
deficit describing it, and nothing would say which was right.

This matters because **the same fortnight means opposite things in different phases.** Two
flat weeks while cutting is a stall to fix. Two flat weeks while maintaining is the plan
working. The weekly review reads the phase before it says anything.

## What the app actually is

**A feedback loop, not a database.**

Record a handful of numbers a day. Once a week, get an honest read on what those numbers
say. Adjust one lever — the deficit — and repeat. That is the entire product.

This is worth stating because it rules things out. Regymin is not competing with
MyFitnessPal and should never try: food logging is a solved problem owned by an app with a
database of every barcode in the country, and its output arrives here through Apple Health.
What Regymin owns is the part those apps are bad at — turning five months of scattered
numbers into one weekly sentence you can act on.

### The three jobs

1. **Make logging cheap.** A day's entry should take under a minute. Anything Apple Health
   already knows is pre-filled, never re-typed. Anything derivable is derived, never asked.
2. **Tell the truth weekly.** Weight fluctuates daily and means nothing at that resolution.
   The weekly average, the trend against the prior week, and adherence against the three
   non-negotiables are the real signal. The calorie suggestion comes out of that, not out of
   a single bad morning.
3. **Keep training happening.** Three lifting sessions a week by default (you choose one to
   seven) plus runs, on a schedule that recommends rather than dictates, with three
   variations of each program so month four looks different from month one. This is the job that outlives the cut: in phase two it
   becomes the *only* job that shows progress, because the scale is meant to sit still.

## Principles

These are not style preferences. Each one exists because the opposite caused a real bug or
a real lie in this codebase.

**Derived, never stored.** Calorie and protein targets, pace, BMI, session completion,
adherence. A stored copy can disagree with the values it came from, and nothing would say
which was right. If it can be computed on read, it is.

**Null is not zero.** A day with no weight recorded is not a day you weighed nothing. Every
measurement is nullable, and no average, chart or export may quietly turn an absence into a
number. The exceptions are flags — an unmarked "life happened" is a real *no*, not unknown.

**Unreadable is not empty.** A read that failed must never look like a day with nothing in
it. An empty form with Save enabled invites you to log over a day that is really there, and
"nothing logged yet" over rows the app could not see is a lie. A failed load says so, pauses
saving, and offers a retry. It is the same rule as null-is-not-zero, one level up: an absence
of data and a failure to read it are different facts, and the screen has to know which it has.

**The schedule recommends; it never restricts.** A Monday session done on Tuesday counts
exactly the same. Any program is loggable on any date. The picker decides what the app
suggests and nothing else.

**No guilt mechanics.** "Life happened" is context that changes no maths. Finishers are
optional and skipping one is not recorded as a failure. There are no streaks to break and no
badges — the reminders carry no badge count for exactly that reason.

A count is not a streak, and the difference is the whole point: a streak makes one day away
cost everything before it, where "23 of the last 30 days" prices it at one day. Counting is
allowed here; anything that resets to zero is not.

Reminders themselves are not a guilt mechanic, and the distinction is the whole design: a
prompt says what is *waiting*, never what you *missed*. "Log today" and "your week is ready"
are compatible with this principle; "you haven't logged in 3 days" is not, and a test in
`reminders-test.ts` fails the build if the copy drifts that way. The app is a mirror that
taps you on the shoulder, not a coach.

**Honest over flattering.** The wheel is not rigged. Adherence denominators include what you
planned, not just what you did. A week with two of three sessions says two of three. An app
that massages its own numbers is one you stop believing, and then it is worth nothing.

**Your data outlives the app.** SQLite on the device is the source of truth. CSV export for
reading, whole-database export for keeping, Firestore backup for surviving a lost phone —
all three, because a backup you cannot read is a backup you cannot check. Restore is always
explicit; nothing overwrites your device on its own.

**Read Health; write only a drink you confirm.** Your scale, your watch and MyFitnessPal own
their data, and a second writer would create duplicates in the one place you cannot easily clean
up. The one exception is water logged by a tap in the app, which can be undone there.

**Tests before the app is trusted.** TDD throughout, and mutation testing on anything that
computes a number you would act on. The point was always to find the bugs before the data
mattered, not after five months of logging. CI runs the type check, lint and the full suite
on every push, so the gate does not depend on remembering to run it.

## What each feature is for

| Feature | Serves |
|---|---|
| Daily log + Health sync | Job 1 — make logging cheap |
| Weekly review, non-negotiables, calorie suggestion | Job 2 — tell the truth weekly |
| Lifting programs, rotation, exercise detail screens | Job 3 — keep training happening |
| Run days | Job 3, and honest denominators — a run is a session |
| Estimated 1RM and the strength trend | Job 2 in phase one, Job 3 in phase two |
| Reps left in the tank, per session | Job 3 — what makes the estimate mean something |
| Deload week, every fifth | Job 3 — the lighter week arrives either way |
| Daily and weekly reminders | All three. Nothing else is used if the app is not opened |
| Water goal, reminders and one-tap logging | Job 1 — a drink is logged where it is asked for |
| Days logged out of the last 30 | Job 1 — feedback on the habit everything else rests on |
| When and where you train | Job 3 — deciding in advance is what makes a plan happen |
| The route off assisted reps | Job 3 — a target with no way out of it is not a plan |
| A warm-up on every lifting day | Job 3 — the deadlift should not be the first hinge |
| Finisher wheel | Job 3 only. See below. |
| CSV / database export, Firestore backup | The data outlives the app |

### The finisher wheel, specifically

It exists for **adherence first**: an unpredictable, optional, thirty-second decision at the
end of a session, so month four does not feel like month one. Second, it fills two real gaps
— core is thin across all three lifting programs and there is no conditioning anywhere.

It is explicitly **not** a weight-loss lever. Six to eight minutes of bodyweight work is
roughly 50–100 kcal; three times a week that is about a tenth of a pound a month. The
deficit is doing essentially all of the work, and if the wheel vanished the weight chart
would look the same.

It is also not a training session: it never counts toward the weekly total, never creates a
lift entry, and writes only the circuit name.

**The standing caution.** A calorie deficit already compromises recovery. If a finisher ever
makes the next lifting session worse, it has cost more than it gave — the lifting is what
preserves muscle while cutting and what builds it afterwards, and that outranks everything
the wheel does in either phase.

## What this is not

- **Not multi-user.** No accounts beyond the one identity that keys a backup, no sharing, no
  social anything.
- **Not a food database.** Nutrition arrives from Health.
- **Not a coach.** It reports; it suggests one calorie adjustment a week; it does not
  instruct, nag or gamify.
- **Not analytics.** No event tracking. Every number in the app is computed from your own
  rows, on your own device.
- **Not shipping.** No App Store plans today. If that changes, accessibility and the
  privacy surface get a real pass first — they are currently good by habit, not by audit.

## How we would know it worked

- The daily entry gets filled in most days, and does not feel like a chore.
- The weekly review changes a decision at least sometimes. A review you always ignore is a
  screen that should not exist.
- The scale reaches the goal — and then stays there while the lifts go up.
- A year from now the data is all still there, and readable outside the app.

## Known gaps

Defects and unverified claims in the code are in [docs/known-issues.md](docs/known-issues.md); what follows is what the app does not yet do.

Written down so they are decisions rather than oversights, and kept current: the three that
were here — no reminders, no progressive overload tracking, no deload — are all built now.
What is left, from the same training and behavioural review:

- **Total load is counted, not judged.** The weekly review counts lift days, runs, miles, hard runs
  and finishers beside the four weeks before. Running hard the day before deadlifts is the classic
  interference pattern, and Today only says so when a saved run yesterday was more than 30% longer
  than usual, or you marked it hard, and Posterior is scheduled.
- **Runs have little structure.** Distance, time and, if you say, easy or hard are recorded. With two
  or more run days, a run day suggests a distance, all easy, but there is no goal or progression beyond
  that. Ramping volume at the current weight is the main injury risk in the plan; the weekly review names
  a distance about 10% above the recent average and states a jump of more than 30% in miles.
- **One target, months away.** Today names the next 5 lb step under the goal bar and counts the
  steps already done. The non-negotiables are process-focused, which is
  right, but they are framed as compliance percentages rather than as things achieved.
- **The activity multiplier is fixed at 1.45.** It does not move with the schedule, and
  steps are recorded but never used in it. Left alone deliberately — the weekly trend
  correction measures the answer instead of predicting it — but worth revisiting now that
  run days exist.
- **A new device has no reminders until the permission prompt is answered.** The app now compares
  the pending notifications with the settings at launch and on returning to the foreground, and
  fixes only what has drifted, but it never prompts: on a device that has not been asked, reminders
  stay off until the switch is turned on and the prompt answered. Where that prompt belongs is a
  decision rather than an oversight.
