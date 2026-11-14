# Known issues and open findings

What is wrong, or unproven, in this app and has **not** been fixed, so that each one is a decision and not an oversight. Product gaps (things the app does not yet do) live in [GOALS.md](../GOALS.md#known-gaps); this file is for defects, risks and unverified claims found in the code.

Most of it comes from an independent whole-project review in October 2026 and the independent reviews of the fixes that followed. Each entry says **how it is known**:

- **read** — confirmed by reading the current code when this file was written.
- **review** — reported by a reviewer and not re-derived here.
- **unverified** — depends on a device, a live service or real data that has not been used.

Keep it current: when something is fixed, move it to *Fixed* with its PR; when something new is found and left, add it here.

## Fixed

| # | What | PR |
|---|---|---|
| 1, 2 | The weekly suggestion called rising weight "on track" and could read a month-old trend from blank weeks or single weigh-ins | #16 |
| 3 | The Log screen could save a half-typed day under another date | #17 |
| — | The Log tab ignored a History *Edit* link once opened (found while on 3) | #18 |
| 4 | A crash mid-migration left the database permanently unopenable | #20, #21 |
| 5 | Mobility and Core sessions counted as training days and as hard deload weeks (including on the dashboard) | #19 |
| 6 | *Back up now* could replace the only offsite copy with a smaller or unreadable one | #21 |
| 7 | A cloud restore did not set the phone's reminders | #22 |
| 8 | Step totals dropped a whole sample for overlapping a preferred one at all | #23 |
| 9 | A failed Health read looked like an empty day; it now says what it could not read, and blanks a run total that would be short | #25 |
| — | Text typed on the Log screen while a *Save* was in flight showed on screen, was missing from the database and was called saved; the text fields now lock during the write like the other controls | #33 |
| 10 | The assisted pull-up ladder credited reps-in-reserve to the best set while the strength trend credits it to the last; both now credit the reserve to the last set, and a session never reads below its own best set, so rating one cannot lower it (an unrated session is read at face value) | #34 |
| 10b | Rating only some sessions of a window (or stopping) made the same sets read as a drop and raised a false "drifting down" cut warning; a window that mixes rated and unrated sessions is now judged by the sets as logged for the warning, so, while the window stays mixed, a rating can neither raise it nor hide a real fall (the trend itself still reports what it measured) | #35 |
| 11 | The weekly cut suggestion ignored the calorie floor; it now holds ("you are at your calorie floor") when the largest suggested cut would take the target under 2200. Adding calories is never held; an unknown target means no check | #36 |
| 13 | Restoring a backup from before schema v11 left the equipment list empty, so swap suggestions offered only bodyweight alternatives; a backup with no equipment list now takes the fresh-install default (an empty list that is there stays empty) | #37 |
| 22 | The cloud backup is plaintext; by decision it stays unencrypted, and the cloud card and README now say so plainly before sign-in | #38 |
| — | Save on the Log screen pushed to the home screen 400 ms after *Saved ✓*, leaving a window where typed text was unsaved and anything opened in it was cut off; Save now stays on the screen | #39 |
| 10d | The exercise screen showed a mixed-rating window by its ratings, painting an artefact as a warning, hiding a real fall, and disagreeing with the dashboard; in such a window the number, headline, colour and best-in-window line now all go by the sets as logged (the warning's rule; since #59 the warning goes by them in every window), with the rated reading offered in a line of its own | #40 |
| 25, 27 | A dropped duplicate copy of a run could blank a good run's distance or the day's totals, and which of two same-window copies was kept depended on the order Health returned them; only a kept run's failure counts now, and ties go to the copy with a distance, then the longer, then the further | #42 |
| — | Health weight was shown unrounded and saved to a tenth; it is rounded to a tenth on read, as the other four values are | #42 |
| 29, 0000-01-01 | A restored backup's dates were checked only for being non-empty, and `0000-01-01` was accepted as a date; a restore now refuses any date that is not a real day from 1900 on, in daily entries and lifts alike (low enough that a reset phone clock, which logs 1970-01-01, still restores) | #43 |
| 13a | An equipment list of only names the app does not know read as bodyweight only; it is now unreadable and takes the default (an empty list is still bodyweight only) | #43 |
| — | The backup guard compared counts only; it also asks now when the stored backup holds a day (a logged day or a lift day) the phone does not have | #43 |
| 28 | A near-limit upload could fail every time on a weak signal at the 30 s limit; the upload gets 60 s | #43 |
| 10a | The pull-up ladder said "5 clean reps" though the reserve counts toward it; it now says "about 5 reps, counting what you had left" | #44 |
| 10c | A rating above the scale (0 to 4) was accepted on read, so a stored 11 turned 8 reps into a 12-rep estimate; ratings above 4 read as unrated | #44 |
| 11a | The floor hold covers maintenance and surplus trims too (largest trim 200 cal) | #44 |
| — | Exactly -0.5 lb/week for two weeks read as a stall to cut on; a fortnight whose weeks are within the band is now a stall only if it is not already averaging a loss of half a pound (so -0.5 and -0.5 is on pace, and every other pair is as it was), and the weekly changes are rounded to the hundredth first so floating-point noise cannot decide it | #44 |
| — | The review compared weekly changes at the hundredth while History shows them at a tenth, so a week History showed as -0.5 could count as outside the band; the review now reads each week as History shows it, to a tenth (-0.54 and -0.46 are both -0.5) | #50 |
| 26 | Health that was not there with sync on, and an access check that failed, read as an empty day, and the unreadable note had no retry; both are now listed as unreadable (after a failed check only the blank parts, since iOS answers a type it may not read with nothing), a failed check is asked again on the next read, and the note has a *Read Health again* button that asks before discarding anything typed. The `health-empty` developer fault still reads as empty, on purpose. The Health switch stays visible where Health is missing while sync is on, so a restored backup can turn it off. The note still blinks off during the reload | #52 |
| — | Five boundaries the review's mutation run found unpinned now have tests that fail when the comparison moves: the calorie floor flag at exactly 2200, `formatDuration` rounding (never `:60`), the chart's minimum range at 3.9 and 4 lb, the token-expiry skew at exactly the skew, and the 429 / 5xx mapping | #54 |
| 20a | The date stepper stuck on a day a timezone skipped (Samoa at 2011-12-31, Kiritimati at 1995-01-01), because adding a day to local midnight landed back on the same day; it now steps by the calendar, labels the day by its own date, and CI runs its tests in both zones | #55 |
| — | On the Log screen, coming back to the tab while a save or a clear was still writing reloaded the day under it, so a Health fill could look saved when the database held the older snapshot; the focus reload now waits for the write. (The wheel was already locked during a save. Its own finisher write is not covered by the guard: coming back from the finisher page inside that write could show no finisher until the next load, though nothing stored is wrong; the window is a fraction of a second.) | #56 |
| — | The backup guard compared days and counts only, so a second device editing a day the backup already held (same days, different contents) was replaced without a question; it also asks now when the stored backup is not the one this phone last backed up or restored (`lastBackupAt`; a cloud restore records the restored backup's time). Contents are still not compared, since any edit since the last backup differs. One side effect: the first backup after signing in again, or from a new phone, asks once | #64 |
| 30 | Saving one program on the Lifting screen deleted the same day's sets under another program: the day loads filtered by program, so a blank field is blank for that program only, but the blank-row delete matched date and exercise name alone; it now matches the program too (`deleteLiftEntry` takes it, required). A database test and a screen test pin it | #67 |
| 12a | The cloud backup repeated every field name on every row, which was most of a lift's bytes and put the 900 KB ceiling about three years away; rows are now arrays under one list of field names, about 2.4 times smaller for typical logging, and a backup in the earlier format is still read (the same checks run on both) | #60 |
| 12b | A launch where the database upgrade failed left its connection open, and every *Try Again* opened another (expo-sqlite's provider never closes a database whose init threw); the upgrade now closes it before reporting the failure | #62 |
| — | History opened only one of a day's two sessions (a program and a stretch, or two programs), and with a retired program name listed it offered none; each session the day holds that the Lifting screen can show now has its own link (*See the session*, or *See Mobility* and so on when there are several), and the row is still listed under the same program as before | #57 |
| 10e | The strength warning depended on how complete the ratings were: completing the last missing rating could switch it on or off for the same sets, and in an all-rated window a two-point drop in the *reported* reserve alone could fire it (1,211 of 200k random all-rated windows warned though the sets as logged did not fall). The warning now goes by the sets as logged whether or not they were rated, so a rating can neither raise nor hide it; the exercise screen still shows the rated reading, and says so when only the ratings read as a fall and the dashboard stays quiet, and a decline that shows only as the same reps felt harder no longer warns | #59 |
| — | History listed a day that had a Mobility or Core stretch written after its program as Mobility; a training program now outranks them (whichever was written last), and a day with only those is listed as the last of them | #47 |
| — | A second link or step while the "Discard what you typed?" prompt was up stacked another alert; one question at a time now | #47 |
| — | The Lifting screen did not use up the date/program link it followed, so the same link could not be followed again; it clears it as the Log screen does | #47 |
| — | On the Lifting screen, stepping the date or following a History link threw away sets you had typed without asking (the Log screen asks); both ask now, once at a time, and a link that names nothing real does not ask | #47 |
| — | On the Settings screen the cloud Restore could run while a Save was writing, a reminder switch showed a time before it was written (a failed write left the switch on and the database off), and Save never told the phone about the reminders; the card now stands still during a Save, the switch changes only once written, and every Save syncs the schedule | #45 |
| — | CI could not be started by hand; `workflow_dispatch` added. A docblock for `plannedSessionDays` sat detached above `WEEKDAY_NAMES`; moved back to its function. `expo-device` and `expo-system-ui` (no use anywhere) removed | #48 |
| 18, reminders | The daily "Log today" reminder fired even on a logged day, reminders were never reconciled at launch (a device-to-device restore brought the settings back without the notifications), and the iOS-blocked note lasted one screen; the daily reminder is planned a day at a time for 45 days with today's dropped once today has an entry, `ReminderKeeper` reconciles at launch and on foreground (never prompting), and Settings says reminders are blocked every time it loads | #46 |
| 14 | A stalled cloud request left the backup card busy for good; requests now give up after 30 s | #29 |
| 16 | Health values shown unrounded (steps, calories, protein and water in #23; weight in #42) | #23, #42 |
| 15 | A deload week trained on a single day was read at face value in the strength trend, though the app had called it a deload | #32 |
| 17 | *Reset all data* asked once and did not offer to export first; the confirmation now has a *Back up first* button | #31 |
| 19 | CSV export ran free text (notes, exercise names, reps and the like) starting with `=`, `+`, `-`, `@`, a tab or a return as a spreadsheet formula | #28 |
| 24 | A run total could be short with no failure (a GPS run plus a treadmill run with no distance); a total is now given only when every run has that measurement | #26 |
| 39 | *Reset all data* left `runDays`, `equipment`, `variations`, `trainingTime` and `trainingPlace` in the form, and the next Save wrote them back into the emptied database; it now reloads the form from the database after the wipe. A screen test pins it | #74 |

## Open: defects and risks

**12. The cloud backup has a hard size ceiling, about eight years of typical logging away.** One document, refused above `MAX_BACKUP_BYTES` (900,000) with a pointer to the file export. Since #60 rows are written as arrays under one list of field names (format 2; format 1 is still read), which halved the size. Measured on generated data (cloud-backup-test): a year of typical logging (the usual numbers daily, three sessions a week) is about 112 KB, so eight years fit (with about 1% to spare, so call it seven to eight) and nine do not; the heaviest year the app invites (every field, a note, a run, five sessions a week) is about 232 KB, so three years fit and four do not. When it is reached, *Back up now* is refused with a pointer to the file export, so the stored copy is left as it was and nothing is lost, but the cloud holds nothing newer, and the gap grows with every day logged. The way out is more than one document, which touches the Firestore rules (item 21); not built. The file export it points at cannot be restored by the app (item 44), so past the ceiling the only current copy is one the app cannot read back. A build older than #60 cannot read a format-2 backup and says so (*uses a format Regymin does not recognize*) rather than restoring part of it. *Measured on generated data; real use is unverified.*

**18a. The daily reminders run out after 45 days of not opening the app, and follow a timezone change only when it is opened.** A repeating daily notification cannot skip a day, so the daily reminder is one notification per day for the next 45 (`DAILY_HORIZON_DAYS`), refilled whenever the app is opened. Someone who stops opening the app gets reminders for six weeks and then none, which is when a nudge would matter most. They are also fixed instants, so after travelling to another timezone they fire at the old wall-clock time until the app is next brought forward (it then notices the changed UTC offset and reschedules); a calendar trigger would follow the phone's clock but its month numbering differs between two triggers in the library and cannot be checked without a device. Not verified on a device: the scheduling, the date triggers, and the pending list have only run against a fake scheduler. *Known: by design, accepted with the decision to skip logged days.*

**20. Two dependencies removed, five kept, none left to remove.** `expo-linking` is a required peer of `expo-router`, and `expo-font` is required by `expo` itself and by `expo-symbols` and `@expo/router-server`, so both stay (#48 removed only `expo-device` and `expo-system-ui`, which nothing needs). The other three are unreferenced by the app but are required peers, checked in `node_modules` on 2026-11-02: `react-native-screens` by `expo-router` (required), `react-native-gesture-handler` by `react-native-drawer-layout` (required; `expo-router` lists it as optional, but depends on the drawer package), and `react-native-nitro-modules` by `@kingstinct/react-native-healthkit` (required). All stay. *Known: read.*

**21. The Firestore rules live in the repo as a copy, not as the source of deployment.** `firestore.rules` and `firebase.json` hold the rules as shown in the Firebase console (screenshot from the owner, 2026-11-02; the starred version, which the owner confirmed is the deployed one). Nothing deploys them: the console is what runs, so an edit there can drift from the file, and a change here takes effect only with `firebase deploy --only firestore:rules`. The rules are `rules_version = '2'` with one match, `/backups/{uid}`, allowing read and write when `request.auth != null && request.auth.uid == uid`. So the backup is private to its owner and everything else is denied by default. Two consequences: the rule covers only that one document path, so a second document (a second generation, or a split backup past item 12's ceiling) needs a rules change, as a sibling `backups/{uid}_x` would not match and a subcollection under `backups/{uid}` is not covered without a recursive match; and the rules do not check size or shape, so the 900,000-byte ceiling is the app's alone. Still unchecked from here: the Apple provider setup and the API key's restrictions. The Firebase API key and project id are committed in `app.json` and documented as non-secret. *Known: read (console screenshot); the live configuration is unverified.*

**23. The fault menu ships in `preview` builds.** It is enabled by `EXPO_PUBLIC_FAULT_MENU=1`, set only on the `preview` EAS profile and pinned by a test, so it is not reachable in production; a `preview` build does carry the database fault patcher. *Known: read.*

**Smaller defects**
- On the Log screen, the button reads *Saved ✓* only until the next load: switching tabs and coming back reloads the day and it reads *Save* again though nothing is unsaved. Left as it is on purpose: the verb is not a claim, saving again rewrites the same row, and a button that stayed "Saved" across a reload would be claiming something the reload did not check. *review.*
- When the database cannot be opened the error boundary offers only *Try Again* (it now shows what failed, #47) and no export. A failed upgrade now closes its connection, so retrying no longer accumulates them. Not run against the native SQLite on a device. *review.*

**28. The cloud timeout is per request.** The 30 s limit (and 60 s for the upload, #43) applies to each request, so *Back up now* (token refresh, the guard's read, the write) can stay busy for two minutes in the worst case (30 s, 30 s and 60 s). A backup near the ceiling needs about 25 s at 400 kbit/s up and fits; below about 200 kbit/s it would still fail. `send` also replaces any signal a future caller passes. Left as it is on purpose: one deadline over the whole backup would have to be set at or above the 120 s the three requests can already take to leave the upload its 60 s, so it would shorten nothing worth shortening; the worst case is long but bounded and shows a busy button, not a hang. Revisit only if a real backup is seen to time out. *Known: review (the arithmetic is an estimate).*

## Open: found by the whole-project review, 2026-11-10

An independent review of the whole project at `ff352f3` (read the code, ran probe tests and 100 mutations; 1841 tests, `tsc` and lint were clean to begin with). Everything below is **review**: reported by that reviewer, with a probe test where it says *probe*, and not re-derived here. Nothing is fixed yet. It found no half-written database, and nothing new in security or privacy; the platform calls it checked against the SDK 57 docs matched.

Priority is the order to take them in: **P1** stores or deletes the wrong data, or gives a wrong number the user acts on, in ordinary use; **P2** is wrong in a narrower case, or a gap with a workaround; **P3** is limited in reach or likely to be rare. Within a priority, the order is the suggested one.

### P1

**31. Saving today freezes partial Health totals for good.** Save writes every field on screen, Health-filled ones included, and Health only fills blanks afterwards (`log.tsx:385-404`, `health.ts:395-413`). At 7am the form is pre-filled with 450 kcal, 30 g protein, 1200 steps; tap Save to log the weigh-in and the day keeps those numbers while Health reaches 2300, 190 and 9000. The day then reads as a protein miss and a calorie hit, feeds the weekly averages and the adherence gate in front of the cut suggestion, and saving removes today's reminder. *Probe.*

**32. A weigh-in on a scheduled day counts as a completed training session.** The workout chip defaults to the scheduled program and Save writes it; `workoutCompletion` counts any day tagged with one (`log.tsx:227`, `:397`; `calculations.ts:676-679`, `:814`). Mon/Wed/Fri schedule, weigh in on all three, never lift: the review shows "Training 3 of 3" and History labels each day "Full Body". Against *honest over flattering*. The deload clock is not affected (it reads lift rows). `log-screen-test.tsx:1154-1156` pins the default as intended. *Probe.*

**33. Log and Lifting stay on yesterday's date after midnight.** `date` is seeded from `today` once at mount (`log.tsx:97`, `lifting.tsx:96`); `useToday` updates on foreground but nothing moves `date`. Log at 10pm, leave the app suspended on that tab, open it at 7am: the header still says yesterday, and typing this morning's weight and saving overwrites yesterday and leaves today empty. Lifting does the same with a session. Only the dashboard's *Log today* passes the date. No test covers it. *Read.*

### P2

**30a. One exercise has one row per day, whichever program it is under.** The table is unique on `(date, exercise_name)`, so typing into an exercise that two programs share (ten do, and swap options can reach another program's exercises) under a second program moves that day's row to it, and the first program's numbers for it are overwritten (`upsertLiftEntry`'s `ON CONFLICT ... day_type = excluded.day_type`). Item 30 stopped the silent *delete*; this is the overwrite that remains, and it needs a schema change (unique on date, program and exercise) plus a migration and a look at every reader that assumes one row per exercise per day. *Review (2026-11-10), read.*

**34. Lifting text inputs stay editable during Save**, the defect #33 fixed on Log (`lifting.tsx:577`, `:595`, `:637` use `editable={!isLoading}` with no `isSaving`). Text typed while the transaction runs shows on screen, is not stored, and is then called saved. *Probe.*

**35. After a cloud restore or Reset, the Lifting tab keeps its pre-restore form**, and Save deletes rows the restore brought in (the effect at `lifting.tsx:197-234` has dependencies a restore does not change). New phone, open Lifting (blank), restore a backup holding today's session, return: still blank; Save issues a delete for each blank exercise of today's restored session. *Read.*

**36. A lift you stopped doing warns "Strength is drifting down" indefinitely.** The trend takes the last five estimable sessions per exercise with no recency bound (`strength.ts:196-206`, `index.tsx:153-154`). Bench 225×8,8,8 / 8,8,7 / 6,6,6 in January, then a variation: in November the cut warning still names Barbell Bench Press. Rotating variations is the intended use. *Probe.*

**37. The review suggests a cut "with solid adherence" when adherence is unknown.** `adherencePct == null` skips the gate and falls to the cut wording (`calculations.ts:1165`, `:1179-1181`, from `:885-891` and `:179`). Height or age unset, three flat weeks: *Flat for two straight weeks with solid adherence* beside Protein *No target set*. The floor check is skipped too (the target is null). Against *null is not zero*. *Probe.*

**38. The floating-point fix in #44 and #50 is incomplete.** Each week is rounded to a tenth, but the mean of the two is a float compared against ±0.5, -1.5, 0.2 and 1 (`calculations.ts:1106`). In a cut, -1.4 then +0.4 (exactly -0.5) reads as -0.49999999999999994, so *Hold, too close to call* instead of *Stay the course*; +1.4 and -0.4 miss the rising branch; in a surplus +0.7 and -0.3 (exactly 0.2) reads *Eat a little more*. 18 pairs within ±2.5 lb misclassify for -1.5, ±0.5 and 1, and the 0.2 pairs are extra. *Probe.*

**40. A negative deficit cannot be typed, so the surplus phase is unreachable.** Every Settings field uses `keyboardType="decimal-pad"`, which has no minus key on iPhone, while the hint at `settings.tsx:76` says "or negative to gain" (`:457`). *Read; not run on a device.*

**44. The database-file export cannot be put back on a phone**, and item 12 understates what that means. There is no import path (searched) and `app.json` sets no file-sharing keys; the device checklist calls the file "the only way back if the upgrade misbehaves". Past the 900 KB ceiling the only current backup is one the app cannot restore. *Read; not tried on a device.* Needs a decision: build an import, or stop pointing at the export as a recovery.

**45. No sanity bounds on typed measurements.** "2285" for 228.5 is stored and moves the weekly average by about 290 lb, which feeds the targets and the suggestion; with a comma-decimal region, `parseFloat("228,5")` stores 228 and drops the tenth the 0.5 lb band depends on (`log.tsx:387`, `calculations.ts:33-38`). *Read.*

### P3

**41. The Lifting screen never applies your schedule to its default program.** It uses `DEFAULT_TRAINING_DAYS` (`lifting.tsx:90`); the comment at `:86-89` says settings correct it, but that effect only sets equipment and variations. A Tue/Thu/Sat schedule opens Full Body on Thursday where the schedule says Posterior. *Read.*

**42. History omits days that have lifts but no daily entry** (`history.tsx:77`: the list is built from daily entries, and lifting writes no daily row). Lift on Monday and never open Log: Monday is not listed and its *See the session* link has nowhere to hang. *Read.*

**43. Settings Save is enabled while a cloud restore is writing** (`settings.tsx:465`; the card's busy state is not visible to the screen). A Save tapped during the row-at-a-time restore queues behind it and writes the pre-restore form over the restored settings; the comment at `:238-240` covers the period after the restore but not during. *Read.*

**46. Smaller.** A "just for today" swap on the Lifting screen survives stepping to another date (`lifting.tsx:309`; *read*). Quantity queries are not `strictStartDate`, so a step sample spanning midnight counts whole on both days (`health-source.ts:193`; needs a device). A token response without `expiresIn` gives a NaN `expiresAt` that `isSessionExpired` never treats as expired, and a 401 then shows *Sign in again* while the card offers only Sign out (`firebase-rest.ts:127`, `:138`; plausible). Reads are not serialized, so a focus reload or `ReminderKeeper` read during a restore can see half-restored rows until the next focus (plausible, transient).

### Test gaps

The screen tests mock `@/db/queries` wholesale and the database tests never drive a screen, so behaviour that spans the two is unobserved; items 30 to 33 all sit there. Of 100 mutations 89 were killed; two survivors are equivalent. Of the nine real survivors, eight remain (the lift DELETE is pinned since #67); each wants a test that fails when it moves:

| Mutation | Location | What is unpinned |
|---|---|---|
| `local.days < was.days \|\| local.lifts < was.lifts` to days only | `cloud-sync.ts:150` | the fewer-lifts half of the backup guard |
| 404 treated as missing on every request | `firebase-rest.ts:280` | a 404 on the upload would read as success |
| `dates.length < 2` to `<= 2` | `deload.ts:127` | `deloadDates` agreeing with `deloadStatus` at exactly two lift days |
| maintain `<= -0.5` to `<` | `calculations.ts:943` | the maintenance boundary at exactly -0.5 |
| maintain `>= 0.5` to `>` | `calculations.ts:951` | the maintenance boundary at exactly +0.5 |
| surplus `>= 1` to `>` | `calculations.ts:971` | the surplus ceiling at exactly 1 |
| `under = target < 2200` to `<=` | `calculations.ts:141` | "already under" at exactly 2200 |
| `atFloor` `<` to `<=` | `calculations.ts:1146` | the wording of the adherence hold |

Suggested sequence: 30 is done (#67); next 31, 32, 33 and 34 (they share the Log and Lifting screens), then 36, 37 and 38 together (the number rules), then the rest by number. 44 and 45 need a decision before work.

## Open: unverified, and untested on a device

[`device-checklist.md`](device-checklist.md) lists what to try on a build. None of this has run on a real phone or against real services. What has run is the app in Expo Go on an iOS simulator: it boots, the whole migration chain ran through the real `expo-sqlite`, and the Log, History and Lifting navigation was exercised by deep link. Expo Go cannot run HealthKit, notifications or Sign in with Apple, and no EAS build has been made for this work.

- **Health reads.** The permission sheet (including the one that now appears after a restore), that a Watch's runs come back through the workout query, how iOS 18 reports a workout's stored distance (nil or 0; both fall back to the distance statistic), whether `duration` excludes paused time.
- **Step and nutrition totals.** The shared-out estimate in `sumQuantity` has not been compared with the Health app's own total for a real day. It is fixed Watch-first where the Health app uses the order of the user's Data Sources, and it can **over**-count when a lower-priority source records the same walk over a much wider window (a Watch's 3000 over an hour with a phone's 3200 over four hours including it totals 5400). A dietary sample *with* a duration is spread evenly, which is a guess for nutrition. A single reading is judged only against samples ordered before it. The alternative is `HKStatisticsQuery` with a cumulative sum, which would match the Health app by construction and needs a build.
- **Cloud backup and restore.** Verified only against faked network and REST layers with the real backup format. Not run against Firestore; not seen on a screen; Sign in with Apple does not work in Expo Go.
- **Notifications.** Scheduling, delivery and the permission flow are verified against a faked scheduler. Reading expo-notifications' source says scheduling without permission neither throws nor fires and delivers if permission is granted later; not seen on a device.
- **Migrations.** The rollback path after a killed process was verified on Node's SQLite (including a real `kill -9` mid-transaction) but not with `expo-sqlite`'s native module; only the happy path ran on the simulator.
- **Hermes.** `instanceof` on the custom error classes was checked through the Babel class transform, not the engine.
- **Real data.** Mobility and Core no longer count as training (#19), so a user with four or more recent mostly-Mobility weeks moves from "Deload week" to "week 1" and past reviews read lower. That has not been checked against real history.

## Open: decisions

- **A second backup generation.** The real safety net against a confirmed-but-mistaken replace. It changes the Firestore layout and its security rules.
- **A safety copy of the database file before an upgrade.** Where, how large, when pruned. #20 makes a failed upgrade roll back, so this guards against a different failure.
- **`fetchBackupDocument` returns empty JSON as the sentinel for "exists but unreadable".** It works because `JSON.parse('')` throws; a discriminated result type would be harder to misuse.
- **Weekly-suggestion choices.** Offsetting swings are classed by their net drift; a week needs at least three weigh-ins (`MIN_WEIGH_INS_PER_WEEK`) and the protective fast-loss rule sits behind that too.
- **CI.** Only Node 24 runs. It can now be started by hand (`workflow_dispatch`, #48); one master push (the #18 merge) never got a CI run for reasons not found.

## Open: code health

- `calculations.ts` is about 1,150 lines mixing dates, targets, the schedule, run helpers, adherence and the suggestion engine.
- Unused outside tests: `parseTimeOfDay`, `formatTimeOfDay`'s `clock24` option, `suggestedTrainingDays`, `missingEquipment`, `sessionProgress`, `components/ui/collapsible.tsx`; `reminderTriggers` takes a `dailyMin` it ignores; `external-link.tsx`, `app-tabs.web.tsx`, `animated-icon.web.tsx` and the android blocks in `app.json` and `eas.json` serve platforms the app does not ship on; the comment at `cloud-backup.ts:67-68` ("Serialized rather than nested") is stale, variations go out as an object. *Review (2026-11-10).*
- `db/queries.ts` imports a type from `lib/cloud-backup`, and four `lib` files (`export-file`, `health-source`, `firebase-rest`, `reminder-source`) import `@/dev/faults`, so production code depends on the dev module (a no-op in production).
