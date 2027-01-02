# Regymin

A personal health tracker for one person: weight (as a 7-day rolling average, not daily noise), waist, calories, protein, water, sleep, energy, runs, and a lifting plan you schedule yourself. [GOALS.md](GOALS.md) says what it is for and which principles it will not break; read it before adding a feature.

SQLite on the device is the source of truth. Nothing leaves the phone unless you press a button: a CSV or database export, or the optional cloud backup under your Apple ID.

Calorie and protein targets are **derived from your current weight**, never stored, so they move as the trend moves. A weekly review, opened from Today, reads the last finished Monday–Sunday week and may suggest a calorie change. It never applies one; a fresh install shows nothing until a week has finished.

## Stack

- Expo SDK 57, Expo Router (file-based, under `src/app`), React 19, TypeScript
- `expo-sqlite` for data (`src/db/`), `date-fns` for dates
- HealthKit (reads, plus the water you log), local notifications, Sign in with Apple
- Firestore over plain REST for the cloud backup. No Firebase SDK: the app only signs in and reads, writes or deletes one document, and `src/lib/firebase-rest.ts` builds and reads them

## Getting started

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go, or press `i` / `a` for a simulator. Expo Go has no HealthKit and no Sign in with Apple, so those features report themselves unavailable there. Everything else works.

## Apple Health

Optional, off by default. The permission prompt appears when you turn it on in Settings, not at launch; if an update later reads something new, iOS asks about just that the next time Health is read, once. It **reads** weight, steps, sleep, dietary energy, protein, water, and running workouts, writes **only water you log** (the card on Today or a water reminder's button, with Undo; a saved day that already has a water figure gets the drink added), and fills *blank* fields on the Log screen. Anything you type wins, and only `null` counts as blank, so a deliberate `0` is never overwritten. On today, the running totals (dietary energy, protein, water, steps and runs) are shown but **not saved** while they are still marked *From Health*, because Health only fills blanks and a total saved at 7am would stay at its 7am value for good. The Log screen says which ones it is leaving out. Save the day again once it is over, or type over a number, and it is kept. A weigh-in and last night's sleep are whole when they arrive, so they save as usual, and so does any past day. A day counts as logged once it has a weight or calories, so a day saved with only Health totals left out does not count yet: the daily reminder still comes, and it is not in the 30-day consistency count until it has one.

Steps, dietary energy, protein and water are totalled across sources so that nothing is counted twice. Where a Watch and a phone both recorded the same stretch, the Watch wins it, and the other source counts only for the part of its window the Watch does not cover, its quantity shared out evenly over its duration. A step sample that runs over midnight is shared between the two days the same way. That is an **estimate, and it can be wrong in either direction**: the winner is fixed (the Watch, then by source name) where the Health app uses the order of *your* Data Sources, and where the lower-priority source recorded the same walk over a much wider window, the part outside the preferred sample counts as steps that were never taken. Phone and Watch step samples are normally short, so this should be rare. It has not been checked against the Health app on a device. The totals are rounded to what the entry stores: whole steps, calories and grams, and water to a tenth.

Runs come from running workouts, which an Apple Watch writes to Health on its own. Every run in the day is added up, a run recorded twice (the Watch and another app writing a copy back) is counted once with the Watch preferred, and distance and time are filled separately, so a treadmill run with no distance still fills the time. A total is filled only when every run that day has that measurement: a distance for just one of two runs would be half the day, and saving it would make that permanent, so it stays blank for you to fill. The Log screen opens its Run card when Health found a run, and labels the numbers *From Health*. The workout type of the day stays yours.

Nutrition appears only if MyFitnessPal exports to Health (its Settings → Apps & Devices → Apple Health), and only once you have logged food that day.

- **iOS never says whether a *read* permission was denied.** A refused type returns no samples, identical to an empty day, so nothing in the UI claims to be "connected". Settings → Apple Health → **Check Health now** reads today and reports what came back, which is the only way to tell denied from empty.
- **The native module is absent in Expo Go**, so `health-source.ts` checks the environment *before* requiring it. In Expo Go the module resolves, then throws from a property getter, which escapes a `try/catch` and crashes the render.

## Training

### The schedule recommends, never restricts

You pick one to seven training weekdays. The app deals its three programs (Full Body, Posterior, Push/Pull) across them in week order and cycles when it runs out. **Every program stays selectable on every date.** Lifting on Tuesday because Monday fell through counts the same: `workoutCompletion` counts *sessions*, not scheduled sessions. The schedule only decides what is preselected and what "N of N" is measured against.

The Log screen's Workout row opens on what the schedule suggests, but a suggestion is not a statement that you trained, so it is **saved only if you tap a chip** (or the day already holds a label). Weighing in on a scheduled day therefore does not count as a completed session; lifting it, logging a run (a distance or a time, typed or from Health, whatever the day is labelled), or tagging it yourself does. Days saved before this change keep whatever label they were saved with.

Log and Lifting follow today across midnight: a screen left open overnight on the day that ended moves to the new day when you come back, unless something on it is not saved. Then it stays on that day with what you typed, and says so, with a *Move to today* button that asks before discarding.

Each program has three variations (A, B, C). You can run a different one for a single session without changing Settings. Switching with sets typed asks before discarding them.

### Mobility and Core

Two extra programs, selectable any day and **never scheduled for you**, built only from movements the catalog already names. Two rules keep them honest:

- They are not in `PROGRAMS`, which both defines what you can select and what gets dealt across training days. Adding them would land a stretching session on a Thursday as though it were lifting. `SELECTABLE_PROGRAMS` is the union; only `PROGRAMS` cycles.
- They are not training sessions. `isTrainingProgram` excludes them from a day's workout tag, and the two queries that list the days you lifted (`listLiftDatesInRange`, `listAllLiftDates`) leave them out as well, so a mobility day cannot make a week read 4 of 3 or advance the deload cycle. Only these two are left out; a day type the app does not recognise stays counted.

### Deload

After four hard weeks (two or more lifting days each), the fifth is a deload: the same lifts and weights, two thirds of the sets, nothing to failure. It is **derived from the lifting dates you logged**, never stored, so there is no "I deloaded" flag to disagree with the sets. A week with fewer than two lifting days resets the cycle, so a week you mostly missed never earns a second week of being told to go easy. Today gives a week of notice, and deload sessions are left out of the strength trend so the app does not warn about its own prescription.

On a scheduled Posterior day, Today also says when yesterday's run was more than 30% longer than the average of the runs in the 28 days before it (at least three with a distance, deload-week runs left out), or was marked hard. The Run card on Log has an optional Easy or Hard choice for that. It reads saved days only, so a Health run total counts once that day has been saved after it ended.

### Effort and strength

Each exercise records reps left in reserve. Unrated is `null`, never `0`, because zero claims the set went to failure and the estimate reads that as a maximal effort. The estimated max and its trend use the reps you did plus the reps you had left when rated.

### Finishers

An optional circuit offered at the end of a session, drawn from a wheel. It is never a training session: it does not count toward the weekly total, creates no lift entry, and writes only the circuit's name. The circuit screen is reachable again from history.

### Exercise detail

Tap an exercise for how to do it, what commonly goes wrong, and every set you have logged of it. Instructions live in `EXERCISE_LIBRARY`, keyed by name and separate from the programs, because a description belongs to the movement. Every exercise has an abbreviation-free `fullName`, and a test fails if a short name like `RDL (DB)` lacks one.

The two tables are joined by name, so a typo in either gives an exercise with no instructions, silently, on the day you next train it. A test asserts every scheduled exercise resolves.

**Load is not always a number.** An exercise declares its load as `lb`, `band`, or `none`. Bands are colours and levels, stored in `load_label` rather than the numeric `weight` column, where they would be averaged and compared with a dumbbell. Pull-ups are `none` with `canBeAssisted`: eight assisted reps and eight unassisted are different sets, and the app shows the route off the assistance.

## Weekly review

Protein, calories and training are scored for the reviewed week as a pass/fail list, using the same 5-of-7 bar as the suggestion engine. Training is all-or-nothing against the sessions you scheduled. An item shows `—`, not a cross, when it cannot be scored (no height or age, so no targets): unscoreable is not failed.

When the reviewed week's run miles are more than 30% above the average of the four weeks before it, the review says so in one line. A week with no run, logged or not, counts as 0 once your records have begun; a week with an unmeasured run is left out; at least two earlier weeks need a distance, and nothing is said if a run that week has no distance. It reports only; the calorie suggestion does not read it.

A *Total load* card counts the reviewed week's lift days, runs, miles, hard runs and finishers, with the average of the four weeks before under each. It gives no score or verdict. Miles is a dash when a run has no distance, and hard runs when a run is not rated; an average is a dash when any of its four weeks is, or when your records do not reach back four weeks. A week in which nothing was logged counts as zero in the average. It reads saved days only.

Under it, *Up to about X mi next week keeps the build gradual* is 10% above the average run miles of the reviewed week and the three before it. A week without a run counts as zero, even with nothing logged, as in the counts above; weeks before your first entry or lift, and a week with a run that has no distance, are left out. Two weeks with distances are needed. Nothing is scored against it.

With two or more run days, each one shows *Suggested run: X mi, easy* on Today and on today's Log run card: the same ceiling, from the four weeks before this one, split so the last run day of the week is 1.5 times each other one, unless the cap or floor below holds both to the same figure. In a deload week it is 70% of the average. Deload weeks among those four are left out (the review's ceiling line still counts them). No run is suggested over 1.2 times your average run of the weeks counted, or under a floor: that average (70% of it in a deload week). The floor is lowered when runs that size on every run day would add up to more than 1.5 times your average week, so skipping runs stops shrinking later ones only while you run at least about two thirds of your run days; run fewer than that for weeks and they shrink. Setting Schedule to the days you actually run helps; below about 1.3 runs a week no setting stops it, because suggestions need two run days. The floor can also make the longer run the same as the others. The week can total more or less than the ceiling, and following every suggestion with more run days than you had been running can raise it for several weeks running. Miles already run this week are not taken off. The line goes once today's run has a distance or a time, and it is never scored.

*New best: Deadlift 225 lb est. max.* names each lift whose estimated 1RM, in whole pounds, beat every earlier day during the reviewed week; Today shows the latest one under the goal bar, when that bar is shown. Both read the sets as logged, ignoring reps left in the tank, so they can differ from the exercise screen.

Three signals can block a calorie *cut* on the same footing, and the rationale names only the one that fired:

- **Energy:** three or more low-energy days.
- **Sleep quality:** three or more nights rated below 3. Quality is a separate 1–5 rating from sleep *hours* because eight bad hours and six good ones are different nights; it cannot be backfilled and stays unrated rather than inferred.
- **Waist:** a drop of at least 0.25 in. At high protein while lifting, a flat scale with a shrinking waist is recomposition, not a stall, and suggesting a cut then is the wrong answer at the moment things are working. This gate sits above the protein-adherence gate (the tape measures the outcome that adherence exists to produce) and below the low-energy gate. A `null` waist changes nothing.

The protein-adherence gate holds a cut when protein was hit on fewer than 5 of 7 days. Adherence needs a protein target, which needs your height and age; without them adherence is unknown, and a flat or rising fortnight holds with *add your height and age* instead of offering a cut it cannot check against adherence or the calorie floor.

**"Life happened"** is a per-day flag for a day that went sideways. It is context only and absent from every adherence denominator, so a bad week still reads as one. It is the one column that is `NOT NULL DEFAULT 0`: an unmarked day is a real "no", where a missing weight is an absence of data.

## Reminders

Two local notifications, scheduled with `expo-notifications`: an evening "Log today" (default 20:00) and a Monday "Your week is ready" (default 09:00, when the review first exists). Both are optional, applied the moment you set them, with no badge and no sound. The copy names what is waiting, never what you missed, and a test fails if it drifts.

The OS holds its own copy of the schedule, so every change goes through `syncReminders`, which cancels everything of ours and reschedules from scratch. Diffing could accumulate a duplicate on each save. The weekly review is one repeating notification. The daily one is planned a day at a time (30 days ahead, `DAILY_HORIZON_DAYS`), because a repeating daily notification cannot skip a day: today's comes off once today is logged (a weight or calories, as everywhere else; a finisher spin alone does not count) and goes back if the day is cleared. The cost is that the daily reminders run out if the app is not opened for 30 days. Water reminders (Settings, with a daily goal; they need Health sync) fire from 8am to 8pm every 90 minutes, each asking for what is left over the times left, at most 20 oz (the total drunk is quoted only once something is recorded). Press and hold for *Drank N oz* or *Drank half*, which open the app and log it. They are planned three days ahead (`WATER_HORIZON_DAYS`), stop for the day at the goal, and their text changes only when the app runs, so water logged by another app is not counted until then. All reminder work runs one piece at a time, in the order asked for (`runReminderWork`), and the read of the settings and the write of the schedule are one piece, so two changes made close together cannot interleave into a mix of both. `ReminderKeeper` (mounted in the root layout) compares the pending ids, and the UTC offset each daily one was planned for, with what the settings and today call for at launch and whenever the app returns to the foreground, and fixes only what has drifted: a device-to-device restore (an iCloud or Finder backup of the app) that brought the database back without the notifications, a window that needs rolling forward, a restore that left reminders on when they should be off, a phone that has changed timezone. It never asks for permission; if reminders are wanted and iOS will not deliver them, the reminders screen says so every time it loads. Where iOS has never been asked, Today offers *Turn on*. Reset also clears them, and a cloud restore replaces the schedule with the restored times, asking for permission only when they are on. This has been verified against a faked scheduler only, not on a device.

The app never registers for remote push, but `expo-notifications` adds the `aps-environment` entitlement on its own, which breaks builds against a profile without Push. `plugins/with-local-notifications-only.js` removes it.

## Backup, restore and export

Three ways data leaves the phone, all explicit.

**Database backup** (Settings → Backup and export) is a complete SQLite copy, produced with `serializeAsync`, **not** by copying the file at `databasePath`. The database runs in WAL mode, so recent commits sit in the `-wal` sidecar until a checkpoint. Copying `regymin.db` alone gives a file that opens, passes an integrity check, and silently lacks your latest days. Measured with 4 KB of uncheckpointed WAL: live 9 rows, naive copy 7, serialized copy 9. *Restore from file*, on the same screen, puts it back: it replaces everything on the phone after showing what each holds, upgrading a file from an older version first. A file from a newer version, or one that is not a Regymin database, is refused.

**Copy before an upgrade.** When a launch is about to change the database's layout, it first saves one copy of it in the app's documents (`before-upgrade-to-vN.db`), replacing the copy from the previous upgrade. A retry of an upgrade that stopped part way keeps the first copy. If a save fails, an older copy can remain, so check the dates shown before restoring it. *Export copy from before last update* on the same screen shares it, and *Restore from file* reads it. The row appears only once a copy exists. A copy that cannot be written is skipped and the upgrade goes ahead, since each step already rolls back on failure. *Reset all data* deletes it.

**CSVs** are two files, because daily entries and lifts have different columns: `regymin-daily-YYYY-MM-DD.csv` and `regymin-lifts-YYYY-MM-DD.csv`.

- RFC 4180 quoting throughout. Reps are stored comma-separated (`8,8,7,6`) and notes are free text, so unquoted, one column becomes four and everything after it shifts, which looks fine and is silently wrong.
- A UTF-8 BOM leads every file, or Excel decodes it as a legacy encoding and mangles accents and emoji.
- A day you did not log is a blank cell, never `0` or `null`.
- Files are written to the cache directory, not documents. They are a hand-off to the share sheet, and exports left in documents would pile up copies of your health data forever.

**Cloud backup** (Settings → Backup and export) keeps one copy under your Apple ID, so a lost phone is recoverable by signing in on the new one. The app **does not encrypt it**: the whole database (the log, notes and settings, Health-derived values included) is stored as one readable JSON string, and the card says so before sign-in. The transfer is over HTTPS and the host encrypts storage at rest, so this is about who can read the document, not the wire. Sign in with Apple is exchanged for a Firebase session. It is Apple rather than anonymous auth because an anonymous ID lives only on the phone and would be lost with it.

- One Firestore document per account at `backups/{uid}`, replaced by each backup. A backup that would replace one holding **more days or more lifts** (a new phone that has not restored yet, or one just reset), or one this build cannot read (it may be from a newer version of the app), asks first, naming both, and the old one cannot be recovered once replaced. It looks at the stored backup before it writes, and a failure to look fails the backup rather than overwriting blind. The security rule is `request.auth.uid == uid`, kept as a copy in `firestore.rules` (the console is what runs; known-issues 21); the API key identifies the project and is not a secret. A backup larger than about 900 KB is refused with a pointer to the file export.
- **Restore is a button, a fetch, and a confirmation.** The backup is fetched and validated first, then the dialog states what is in it (days, lifts, date range), what the phone holds now in the same terms, and that everything on the phone will be replaced. Naming both is what stops an older backup passing for a newer one. Only then is the database replaced, through the write queue. It is a replace, never a merge. There is no background upload and no automatic restore, because either would need a merge strategy, and a wrong merge on a dataset with one copy cannot be undone.
- **Delete cloud backup** asks first, then removes that document. The phone's data and the sign-in stay.
- A backup that would lose data on restore (an entry with no date, a newer schema) is rejected whole rather than partially restored.
- A build with no Firebase config shows the card as unavailable, and the rest of the app is unaffected.

## When something cannot be read

A failed read must never look like an empty one. On Log, Lifting and the Settings screens a failed load keeps every control that saves settings locked, says so, and offers **Try again**, because a blank form with Save enabled would write over what is really stored. On the dashboard, history and exercise screens it says so instead of "nothing logged yet". A finisher that fails to record raises an alert. `ErrorBoundary` covers failures below the root (typically the database failing to open) and hides the splash screen so it cannot stay up over a dead app.

## Testing the error states: the fault menu

A failed read or a refused permission is hard to produce by hand, and an error state nobody has seen is one nobody knows works. Settings → **Developer · Fault injection** makes things fail on purpose: database reads and writes, the cloud backup (no connection, expired sign-in, service down, an unreadable backup), Health returning nothing, notifications refused, no share sheet, and a render crash. Each fault says what to do and what you should then see, and is Off, Once (the next attempt only) or On (until turned off). A red strip across the top names whatever is armed, and faults reset when the app restarts.

It exists only in a build made with it: development, or a release built with `EXPO_PUBLIC_FAULT_MENU=1`, which `eas.json` sets for `preview` and **not** for `production` (a test reads the file to keep it that way). Everywhere else every function in `src/dev/faults.ts` is a no-op, the database is not patched, and nothing is rendered, so a production app cannot be told to fail.

The database is failed by patching `SQLiteDatabase` once (`src/dev/db-faults.ts`) rather than editing queries. A fault throws *before* the real method runs, so a failed write never leaves a row half written, and statements that end a transaction are never failed, since a rollback that fails leaves the transaction open. A test runs every query in `queries.ts` through it and fails if a new one is not listed, so none can fall outside the menu's reach.

## Navigation

The root layout is a **Stack**. The tab bar is one screen inside it, grouped under `(tabs)` so the group name stays out of the URL, and detail screens sit beside that group and push over the whole tab bar.

This is not decoration. **A route file inside a native tab navigator with no matching `NativeTabs.Trigger` is silently unreachable**: `router.push` resolves and does nothing, which is how an earlier version shipped a Weekly Review screen no button could open. `hidden` on a Trigger is no workaround either; the SDK 57 docs say it means the tab "cannot be navigated to in any way".

Screens under a native header pass `topInset={false}` to `Screen`, because the header has already consumed the top inset.

Every screen sits on `components/screen.tsx`. Don't hand-roll a `SafeAreaView` + `ScrollView`: under a parent with `alignItems: 'center'` a child ScrollView sizes to its content, and `width: '100%'` then resolves against that and pushes the layout off the screen edge. `Screen` solves it once, with a stretching scroller and the max-width cap on an inner column.

## Tests

```bash
npm test            # once
npm run test:watch
npx tsc --noEmit
npx expo lint
```

CI (`.github/workflows/ci.yml`) runs `tsc`, lint and `jest` on every push and pull request. Run the same three before pushing.

The suite covers the domain rules in `src/lib/`, the SQLite migrations, every screen rendered in `src/app/__tests__/`, and the native boundaries (`health-source`, `cloud-auth`, `cloud-sync`, `export-file`, `reminder-source`) against fakes. Anything that computes a number you would act on is mutation-tested: break the code on purpose and a test must fail.

- Fixtures that depend on the date are anchored to calendar weeks, never offsets from today, so the suite does not depend on the weekday it runs on.
- The mocked `useFocusEffect` in screen tests re-runs when its callback changes, as the real one does. Run once only, it hides every reload.
- Migration tests run the real `migrateDbIfNeeded` against an in-memory `node:sqlite` database (Node 22+), including upgrades from every prior schema version. The `seedV1Schema` / `seedV2Schema` helpers in `src/db/__tests__/test-db.ts` are historical records of shipped schemas. Do not "tidy" them toward the current one, which would leave the upgrade path untested while still passing.

## Known issues

Defects, risks and unverified claims that have been found and not fixed are written down in [docs/known-issues.md](docs/known-issues.md), each with how it is known and why it was left. Product gaps are in [GOALS.md](GOALS.md#known-gaps).

## Dependencies

Expo SDK 57 pins `react`, `react-dom`, `react-native`, `react-native-reanimated`, `react-native-worklets` and `react-native-svg` to exact versions, so Dependabot ignores them (`.github/dependabot.yml`). Move them with `npx expo install --fix`, then confirm with `npx expo-doctor`. Majors move together at the next SDK upgrade. Most `npm audit` findings are build tooling (Expo CLI, Metro) rather than code that ships in the app; the one that does ship is item 52 in [known issues](docs/known-issues.md).

## Installing on a device

`eas.json` has a `preview` profile for ad hoc internal distribution:

```bash
npx eas init
npx eas device:create   # register the device BEFORE building
npx eas build -p ios --profile preview
```

iOS ad hoc needs a paid Apple Developer account. The provisioning profile bakes in the device allow-list at build time, so a device registered afterwards cannot install that build.

Distribution is direct to the device. There is no App Store listing; if that changes, accessibility and the privacy surface need a real pass first.

## Over-the-air updates

A build made since `expo-updates` was added can take new JavaScript and assets without a reinstall (EAS Update). Publish from an up-to-date `main`, with `--channel` and `--environment` naming the same profile:

```bash
npm ci   # the fingerprint is taken from what is installed here
npx eas update --channel preview --environment preview --platform ios --message "what changed"
```

- The app checks Expo's server at launch, downloads in the background and applies the update at the **next** launch, so close and reopen it twice. The check sends an install ID and version IDs to Expo, and after a crash at launch the error message (up to 1024 characters, which could quote your data). Expo counts installs for the plan's limit.
- The `preview` channel reaches preview builds only. `--environment` picks the server-side variables (`EXPO_PUBLIC_FAULT_MENU`: `1` preview, `0` production). `eas update` ignores the `env` block in `eas.json` and `.env` files.
- The runtime version is a fingerprint of the native side. A change to native code or config (a new native library, an SDK upgrade, most of `app.json` including `version`, `eas.json`, `package.json` scripts) changes it, and installed builds silently ignore such an update: make a new build. Compare the runtime version `eas update` prints with the one on the build's page.
- Rolling an update back does not roll back the database. An update that adds a migration cannot safely be undone (known-issues 56).

## Project structure

```text
src/
  app/            # Expo Router screens, and their render tests in __tests__/
  components/     # Shared UI: Screen, Card, Field, LoadFailure, ErrorBoundary, CloudBackupCard, tab bar
  constants/      # Theme, exercise library and programs, finishers
  db/             # SQLite schema, migrations, queries
  dev/            # Fault injection for testing error states (no-op outside preview/dev builds)
  hooks/          # useTheme, useToday, useAsyncAction
  lib/            # Pure rules (calculations, deload, strength, reminders, csv, cloud-backup),
                  # and the thin native boundaries (*-source.ts, cloud-*.ts, export-file.ts)
```

Logic that decides something lives in a pure module with its own tests. The file that touches a native module or the network is kept thin and apart (`health.ts` / `health-source.ts`, `reminders.ts` / `reminder-source.ts`), so the part worth testing is on the other side of that line.

## Data model

Three tables: `daily_entries` (one row per date), `lift_entries` (one row per date, program and exercise), and `settings` (one row). See `src/db/schema.ts` for the columns and the migration history; the schema version is `DATABASE_VERSION`.

Every measurement is nullable, and no average, chart or export may turn an absence into a number. Calorie and protein targets are **not** stored: `calculateTargets` computes them from current weight, and the daily deficit is the single calorie lever, which also determines whether you are cutting, maintaining or gaining.

Save on Log and on the body settings refuses a weight, waist, height or age far outside the plausible range, and a comma it cannot read as a decimal mark, so a typo is not stored (`numberProblem` in `src/lib/measure.ts`). A comma decimal ("228,5") is read as 228.5.

The 7-day rolling average uses the trailing seven calendar days, averaging what was logged (missing days are skipped, not interpolated), and appears only once seven days have passed since your first entry.

Two renames are worth knowing about. The old 4-day upper/lower split's `day_type` values survive on rows logged under it, because rewriting them would claim you ran a program that did not exist then, and `isTrainingProgram` still recognises them. `DB Romanian Deadlift` became `RDL (DB)` in the v8 migration, because `exercise_name` is the join key behind "last time" and a movement that continues must bring its sets with it. `DB Overhead Press` was *not* merged into anything: it never recorded whether sets were seated or standing, which are different lifts, so it retires.
