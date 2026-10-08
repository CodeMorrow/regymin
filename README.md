# Regymin

A personal, continuous health tracker: weight (with a 7-day rolling average, not daily noise), waist, BMI, calories, protein, water, sleep, energy, and a lifting split you schedule yourself. Single user, fully local — no backend, no login, no cloud sync.

Calorie and protein targets are **derived from your current weight**, not stored, so they recalculate on their own as the trend moves. A weekly review sits on the dashboard, reading the last completed week and suggesting calorie adjustments for you to approve — it never changes anything by itself. It appears only once a full Monday-Sunday week has finished, so a fresh install shows nothing.

## Stack

- Expo + Expo Router (file-based routing under `src/app`, Native Tabs for iOS/Android)
- TypeScript, React 19
- `expo-sqlite` for local, on-device data (see `src/db/`)
- `date-fns` for date math

## Getting started

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go on your phone, or press `i` / `a` for the iOS/Android simulator.

## Apple Health

Optional and off by default. Turn it on in Settings; the permission prompt appears then,
not on first launch. It **reads only** — weight, steps, sleep, dietary energy, protein and
water — and fills *blank* fields on the Log screen. Anything you type always wins, and only
`null` counts as blank, so a deliberate `0` is never overwritten.

Nutrition depends on MyFitnessPal exporting to Health (its Settings → Apps & Devices →
Apple Health), and only appears once you've logged food that day.

Two things worth knowing when something looks wrong:

- **iOS never tells an app whether a *read* permission was denied.** A refused type returns
  no samples, identical to a day with no data. Nothing in the UI claims to be "connected"
  because the app genuinely cannot know. Settings → **Check Health now** reads today and
  reports what came back, which is the only way to tell denied from empty.
- The native module is absent in Expo Go, so Health is feature-detected via
  `expo-constants` *before* the module is required. Requiring it there resolves fine and
  then throws from a property getter, which escapes a try/catch and crashes the render.

## Mobility and Core

Two extra programs, selectable on any day and **never scheduled for you**. They exist
because "I want to stretch today" and "I want to do abs today" had no answer — mobility was
one exercise buried at the end of Push/Pull, and core work was scattered across programs.

Both are built from movements the workout catalog already names: the mobility session from
its Flexibility/Mobility bank, the core session from the planks, holds and rotations its
variations use. Nothing invented.

Two rules keep them honest, and both would be quietly wrong by default:

- **They are not in `PROGRAMS`.** That list does double duty — what you can select, and what
  gets dealt across your training days. Adding them to it would start landing a stretching
  session on a Thursday as though it were a lifting day. `SELECTABLE_PROGRAMS` is the union;
  only `PROGRAMS` cycles.
- **They are not training sessions.** `isTrainingProgram` excludes them, so a Tuesday
  mobility session cannot make the week read 4 of 3 and quietly hollow out the Training
  non-negotiable.

Mobility is entirely equipment-free apart from the band dislocates, which is the point — it
is the session you can do anywhere, including the day you have nothing with you.

## Exercise detail screen

Tap any exercise on the Lifting screen for how to perform it, what commonly goes wrong, and
every set you have logged of it. Instructions live in `EXERCISE_LIBRARY`, keyed by name and
kept separate from the programs — an exercise's description belongs to the movement, not to
its appearance in one program, and once variations B and C land the same movement appears in
several places.

Every exercise also carries a `fullName` with no abbreviations, shown on the detail screen.
That is what makes short names like `RDL (DB)` legible on the Lifting list rather than
cryptic, so a test asserts any name containing an abbreviation has a fullName that expands it.

### Load is not always a number

An exercise declares how its load is expressed: `lb`, `band`, or `none`. Bands come in
colours and levels, so they are stored in `load_label` rather than forced into the numeric
`weight` column where they would be averaged, formatted with a decimal, and compared against
a dumbbell. Med balls are `lb`, because that is how they are sold.

Pull-ups are `none` with `canBeAssisted`, which shows an Assisted toggle. Eight assisted reps
and eight unassisted are different sets; a history that conflates them is worse than one that
shows nothing.

A test asserts every scheduled exercise resolves to a library entry. The two tables are
joined by name, so a typo in either produces an exercise with no instructions — silently, and
only on the day you next train it.

## Navigation: why there is a `(tabs)` group

The root layout is a **Stack**; the tab bar is one screen inside it, grouped under `(tabs)`
so the group name stays out of the URL. Detail screens sit alongside that group and push
over the whole tab bar.

This is not decoration. **A route file inside a native tab navigator with no matching
`NativeTabs.Trigger` is silently unreachable** — `router.push` resolves and does nothing,
which is how an earlier version of this app shipped a Weekly Review screen no button could
open. `hidden` on a Trigger is not a workaround either: per the SDK 57 docs it means the tab
"cannot be navigated to in any way".

Screens under a native header pass `topInset={false}` to `Screen`, because the header has
already consumed the top safe-area inset and applying it twice leaves a visible dead band.

## Training schedule

You pick which weekdays you intend to train, one to seven of them, and the app deals its
three programs — Full Body, Posterior, Push/Pull — across them in week order, cycling once
they run out. Above three days a week the programs simply repeat; nothing needs a fourth.

**Every program stays selectable on every date.** Monday falling through and lifting on
Tuesday instead is a normal week, not an error, and it counts the same: `workoutCompletion`
counts *sessions*, never scheduled sessions. The schedule only decides what the app
preselects and what "N of N" is measured against.

Two things this replaces:

- The old 4-day upper/lower split. Its `day_type` values survive on the rows that were
  logged under it — rewriting them would claim you ran a program that did not exist at the
  time — and `isTrainingProgram` still recognises them so past weeks keep their completion.
- `DB Romanian Deadlift`, renamed to `RDL (DB)` by the v8 migration. `exercise_name` is the
  join key behind "last time", so a movement that continues under a new name has to bring
  its sets with it. `DB Overhead Press` was *not* renamed: it does not record whether those
  sets were seated or standing, and those are different lifts, so it retires rather than
  being merged into a position the data never captured.

## Sleep quality

A 1-5 rating, separate from sleep *hours* on purpose: eight bad hours and six good ones are
different nights, and only the hours can come from a watch. It cannot be backfilled — an
existing night has hours but no rating, and it stays unrated rather than being inferred.

Three or more nights rated below 3 blocks a calorie cut, on exactly the same terms as three
low-energy days. The plan's remedy for a stall alongside either is "look at sleep and stress
first", and a direct rating is better evidence of that than inferring it from energy. Both
signals feed one gate, and the rationale names only the one that actually fired — being told
to fix your sleep in a week you slept fine would read as noise.

## The three non-negotiables

Protein, calories, training — scored for the reviewed week and shown as a pass/fail list.
Protein and calories use the same 5-of-7 bar as the suggestion engine's adherence gate, so
"solid adherence" means one thing everywhere. Training is all-or-nothing against the number of
days you scheduled: there is no partial credit here, because the point of a non-negotiable is that
it is binary.

An item shows `—` rather than a cross when it cannot be scored at all (no height or age, so
no targets). Unscoreable is not the same as failed, and a blank profile should not render as
three broken promises.

## "Life happened"

A per-day flag for a day that went sideways for reasons outside the plan. It is **context
only** — deliberately absent from every adherence denominator, so a bad week still reads as a
bad week. Marking days cannot move a percentage, which is what keeps the percentages worth
looking at.

It is the one column that is `NOT NULL DEFAULT 0` rather than nullable. That is the right
call and not an oversight: a missing weight is an absence of data, but an unmarked day is a
real "no".

## Waist

Optional, and measured weekly rather than daily — most rows have none, and a blank must
never collapse to `0`. It is the one metric neither MyFitnessPal nor Apple Fitness records,
so unlike weight and nutrition it cannot arrive through Health; it exists only if you enter it.

It earns its place by changing the advice. At a high protein intake while lifting, a flat
scale with a shrinking waist is **recomposition, not a stall** — losing fat while holding
muscle, which is the outcome the plan is built for. Without waist, the weekly review reads
those two weeks as a plateau and suggests cutting calories, which is the wrong answer at
exactly the moment things are working. So a waist drop of at least 0.25 in (about what a
tape resolves on a soft edge) blocks the cut.

That gate sits *above* the protein-adherence gate on purpose: adherence is a process metric,
while the tape measures the outcome that process exists to produce. It sits *below* the
low-energy gate, because both say "hold" and wrecked sleep is the more actionable
explanation. Not measuring changes nothing — a null waist leaves the older rules intact.

## Backup and export

Settings → **Export** offers three files. **Back up database** is the one that can restore
you; the two CSVs are for reading.

### The backup

A complete copy of the database — every table, openable by any SQLite tool, restorable byte
for byte.

It is produced with `serializeAsync`, **not** by copying the file at `databasePath`, and the
difference is not theoretical. The database runs in WAL mode, so recent commits sit in the
`-wal` sidecar until a checkpoint folds them in. Copying `regymin.db` alone produces a file
that opens fine, passes an integrity check, and is silently missing your most recent days.
Measured on a database with 4 KB of uncheckpointed WAL: the live database had 9 rows, the
naive file copy had 7, the serialized copy had 9.

There is no in-app restore yet. Recovery today means putting the file back by hand;
automatic restore is part of the cloud backup work.

### The CSVs

Settings → **Export** writes a CSV and opens the share sheet. Two files, because daily
entries and lifts have different columns and the share sheet takes one file at a time:
`regymin-daily-YYYY-MM-DD.csv` and `regymin-lifts-YYYY-MM-DD.csv`.

This is the only way data leaves the phone. There is no backend and no cloud sync, so
without it the SQLite file — and whatever an iPhone backup happens to contain — is the only
copy that exists.

Details that matter for a file you may open years from now:

- **RFC 4180 throughout.** Reps are stored comma-separated (`8,8,7,6`) and notes are free
  text, so quoting is not optional — unquoted, one column becomes four and every column
  after it shifts, which looks fine and is silently wrong.
- **A UTF-8 BOM leads every file.** Excel otherwise decodes a `.csv` as the system legacy
  encoding and mangles any accent or emoji in a note.
- **Empty means empty.** A day you did not log reads as a blank cell, never `0` or `null`.
- Files are written to the cache directory, not documents: they are a hand-off to the share
  sheet, and exports left in documents would pile up copies of your health data forever.

## Tests

```bash
npm test          # once
npm run test:watch
```

CI (`.github/workflows/ci.yml`) runs `npx tsc --noEmit`, `npx expo lint` and `npx jest` on every push and pull request; run the same three before pushing.

Covers the domain rules in `src/lib/`, the SQLite migrations, the rendered screens in `src/app/__tests__/`, and the native boundaries (`health-source`, `cloud-auth`, `cloud-sync`, `export-file`, `reminder-source`) against fakes. Fixtures that depend on the date are anchored to calendar weeks, not offsets from today, so the suite does not depend on the weekday it runs on. The migration tests are the part below. Migration tests run the real `migrateDbIfNeeded` against an in-memory `node:sqlite` database (built into Node 22+, so no extra dependency), including upgrades from every prior schema version.

The `seedV1Schema`/`seedV2Schema` helpers in `src/db/__tests__/test-db.ts` are historical records of shipped schemas. Do not "tidy" them toward the current schema — that leaves the upgrade path untested while still passing.

## Dependencies

Expo SDK 57 pins `react`, `react-dom`, `react-native`, `react-native-reanimated`, `react-native-worklets` and `react-native-svg` to exact versions, so Dependabot ignores them (`.github/dependabot.yml`). Move them with `npx expo install --fix`, then confirm with `npx expo-doctor`. Majors move together at the next SDK upgrade. `npm audit` findings are build tooling (the Expo CLI and Metro), not code that ships in the app, and their only offered fixes are breaking downgrades.

## Installing on a device

`eas.json` has a `preview` profile for ad hoc internal distribution:

```bash
npx eas init
npx eas device:create   # register the device BEFORE building
npx eas build -p ios --profile preview
```

iOS ad hoc needs a paid Apple Developer account. The provisioning profile bakes in the device allow-list at build time, so a device registered afterwards cannot install that build.

## Project structure

```text
src/
  app/            # Expo Router screens (file-based routing)
  components/     # Shared UI (Screen, Card, Field, ThemedText, WeightChart, tab bar)
  constants/      # Theme (colors/spacing) and fixed exercise reference lists
  db/             # SQLite schema + queries
  hooks/          # useTheme, useColorScheme
  lib/            # Core calculations (rolling average, BMI, targets, weekly summaries)
```

Every screen sits on `components/screen.tsx`. Use it rather than hand-rolling a
`SafeAreaView` + `ScrollView`: a parent with `alignItems: 'center'` makes a child ScrollView
size to its content instead of the viewport, and `width: '100%'` on the content container
then resolves against that, silently pushing the layout off the screen edge. `Screen` solves
that once — the scroller always stretches, and the max-width cap lives on an inner column.

## Data model

- `daily_entries` — one row per date: weight, waist, calories, protein, water, sleep hours, sleep quality, steps, energy rating, workout type, notes
- `lift_entries` — one row per date + exercise: weight, reps
- `settings` — goal weight, optional starting weight, height, age, daily calorie deficit

Calorie/protein targets are deliberately **not** stored. They are computed from current
weight by `calculateTargets`; the deficit is the single user-controlled calorie lever.

## Notes

- The 7-day rolling average uses the trailing 7 calendar days, averaging whatever was actually logged in that window (missing days are skipped, not interpolated), and only appears once at least 7 days have passed since your first entry.
- The training schedule is a suggestion, never a rule — see below.
- No push notifications in v1 — see the project history for why (iOS Web/local push reliability without a backend).
- Distribution is direct-to-device for now (Expo Go / `expo run:ios` / `expo run:android`), not an app store listing. EAS Build + Submit is the path if that changes later.
