# What Regymin Is For

One user, one body, one goal. This document exists so that every design decision has
something to check itself against, and so a feature that cannot answer "which of these
does it serve?" gets questioned before it gets built.

## The goal

**Reach the goal weight without losing muscle, and still have the data a year from now.**

Everything else is in service of that. The mechanism is not complicated and the app does
not pretend otherwise: a calorie deficit does the weight loss, lifting preserves the muscle
while it happens, and the app's job is to make the daily inputs cheap enough to actually
record and the weekly signal honest enough to act on.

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
3. **Keep training happening.** Three sessions a week, on a schedule that recommends rather
   than dictates, with enough variety that month four looks different from month one.

## Principles

These are not style preferences. Each one exists because the opposite caused a real bug or
a real lie in this codebase.

**Derived, never stored.** Calorie and protein targets, pace, BMI, session completion,
adherence. A stored copy can disagree with the values it came from, and nothing would say
which was right. If it can be computed on read, it is.

**Null is not zero.** A day with no weight recorded is not a day you weighed nothing. Every
measurement is nullable, and no average, chart or export may quietly turn an absence into a
number. The exceptions are flags — an unmarked "life happened" is a real *no*, not unknown.

**The schedule recommends; it never restricts.** A Monday session done on Tuesday counts
exactly the same. Any program is loggable on any date. The picker decides what the app
suggests and nothing else.

**No guilt mechanics.** "Life happened" is context that changes no maths. Finishers are
optional and skipping one is not recorded as a failure. There are no streaks to break, no
badges, no notification asking where you were. The app is a mirror, not a coach.

**Honest over flattering.** The wheel is not rigged. Adherence denominators include what you
planned, not just what you did. A week with two of three sessions says two of three. An app
that massages its own numbers is one you stop believing, and then it is worth nothing.

**Your data outlives the app.** SQLite on the device is the source of truth. CSV export for
reading, whole-database export for keeping, Firestore backup for surviving a lost phone —
all three, because a backup you cannot read is a backup you cannot check. Restore is always
explicit; nothing overwrites your device on its own.

**Read Health, never write it.** Your scale, your watch and MyFitnessPal own that data. A
second writer would create duplicates in the one place you cannot easily clean up.

**Tests before the app is trusted.** TDD throughout, and mutation testing on anything that
computes a number you would act on. The point was always to find the bugs before the data
mattered, not after five months of logging.

## What each feature is for

| Feature | Serves |
|---|---|
| Daily log + Health sync | Job 1 — make logging cheap |
| Weekly review, non-negotiables, calorie suggestion | Job 2 — tell the truth weekly |
| Lifting programs, rotation, exercise detail screens | Job 3 — keep training happening |
| Run days | Job 3, and honest denominators — a run is a session |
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

**The standing caution.** A 500-calorie deficit already compromises recovery. If a finisher
ever makes the next lifting session worse, it has cost more than it gave — the lifting is
what preserves muscle while cutting, and that outranks everything the wheel does.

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
- The scale reaches the goal.
- A year from now the data is all still there, and readable outside the app.
