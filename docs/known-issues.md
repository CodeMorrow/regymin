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
| 12a | The cloud backup repeated every field name on every row, which was most of a lift's bytes and put the 900 KB ceiling about three years away; rows are now arrays under one list of field names, about 2.4 times smaller for typical logging, and a backup in the earlier format is still read (the same checks run on both) | #60 |
| 12b | A launch where the database upgrade failed left its connection open, and every *Try Again* opened another (expo-sqlite's provider never closes a database whose init threw); the upgrade now closes it before reporting the failure | this PR |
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

## Open: defects and risks

**12. The cloud backup has a hard size ceiling, about eight years of typical logging away.** One document, refused above `MAX_BACKUP_BYTES` (900,000) with a pointer to the file export. Since #60 rows are written as arrays under one list of field names (format 2; format 1 is still read), which halved the size. Measured on generated data (cloud-backup-test): a year of typical logging (the usual numbers daily, three sessions a week) is about 112 KB, so eight years fit (with about 1% to spare, so call it seven to eight) and nine do not; the heaviest year the app invites (every field, a note, a run, five sessions a week) is about 232 KB, so three years fit and four do not. When it is reached, *Back up now* is refused with a pointer to the file export, so the stored copy is left as it was and nothing is lost, but the cloud holds nothing newer, and the gap grows with every day logged. The way out is more than one document, which touches the Firestore rules (item 21); not built. A build older than #60 cannot read a format-2 backup and says so (*uses a format Regymin does not recognize*) rather than restoring part of it. *Measured on generated data; real use is unverified.*

**18a. The daily reminders run out after 45 days of not opening the app, and follow a timezone change only when it is opened.** A repeating daily notification cannot skip a day, so the daily reminder is one notification per day for the next 45 (`DAILY_HORIZON_DAYS`), refilled whenever the app is opened. Someone who stops opening the app gets reminders for six weeks and then none, which is when a nudge would matter most. They are also fixed instants, so after travelling to another timezone they fire at the old wall-clock time until the app is next brought forward (it then notices the changed UTC offset and reschedules); a calendar trigger would follow the phone's clock but its month numbering differs between two triggers in the library and cannot be checked without a device. Not verified on a device: the scheduling, the date triggers, and the pending list have only run against a fake scheduler. *Known: by design, accepted with the decision to skip logged days.*

**20. Two dependencies removed, five kept.** `expo-linking` is a required peer of `expo-router`, and `expo-font` is required by `expo` itself and by `expo-symbols` and `@expo/router-server`, so both stay (#48 removed only `expo-device` and `expo-system-ui`, which nothing needs). `react-native-gesture-handler`, `react-native-screens` and `react-native-nitro-modules` are unreferenced but plausibly native peers of other packages, and have not been checked. Removing a native module changes the app only at the next EAS build, which has not been run. *Known: read.*

**21. The Firestore rules are not in the repo.** There is no `firestore.rules` or `firebase.json`, so the rule that keeps `backups/{uid}` private to its owner, the Apple provider setup and the API key's restrictions cannot be checked from here. The Firebase API key and project id are committed in `app.json` and documented as non-secret. *Known: read (absence); the live configuration is unverified.*

**23. The fault menu ships in `preview` builds.** It is enabled by `EXPO_PUBLIC_FAULT_MENU=1`, set only on the `preview` EAS profile and pinned by a test, so it is not reachable in production; a `preview` build does carry the database fault patcher. *Known: read.*

**Smaller defects**
- On the Log screen, the button reads *Saved ✓* only until the next load: switching tabs and coming back reloads the day and it reads *Save* again though nothing is unsaved. Left as it is on purpose: the verb is not a claim, saving again rewrites the same row, and a button that stayed "Saved" across a reload would be claiming something the reload did not check. *review.*
- When the database cannot be opened the error boundary offers only *Try Again* (it now shows what failed, #47) and no export. A failed upgrade now closes its connection, so retrying no longer accumulates them. Not run against the native SQLite on a device. *review.*

**28. The cloud timeout is per request.** The 30 s limit (and 60 s for the upload, #43) applies to each request, so *Back up now* (token refresh, the guard's read, the write) can stay busy for two minutes in the worst case (30 s, 30 s and 60 s). A backup near the ceiling needs about 25 s at 400 kbit/s up and fits; below about 200 kbit/s it would still fail. `send` also replaces any signal a future caller passes. Left as it is on purpose: one deadline over the whole backup would have to be set at or above the 120 s the three requests can already take to leave the upload its 60 s, so it would shorten nothing worth shortening; the worst case is long but bounded and shows a busy button, not a hang. Revisit only if a real backup is seen to time out. *Known: review (the arithmetic is an estimate).*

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
- **The guard on backups tests days, not contents.** It asks when the stored backup holds a day the phone lacks, or the phone has fewer days or lifts; the same days with different data (two devices editing the same day) are not caught.
- **`fetchBackupDocument` returns empty JSON as the sentinel for "exists but unreadable".** It works because `JSON.parse('')` throws; a discriminated result type would be harder to misuse.
- **Weekly-suggestion choices.** Offsetting swings are classed by their net drift; a week needs at least three weigh-ins (`MIN_WEIGH_INS_PER_WEEK`) and the protective fast-loss rule sits behind that too.
- **CI.** Only Node 24 runs. It can now be started by hand (`workflow_dispatch`, #48); one master push (the #18 merge) never got a CI run for reasons not found.

## Open: code health

- `calculations.ts` is about 1,150 lines mixing dates, targets, the schedule, run helpers, adherence and the suggestion engine.
- `db/queries.ts` imports a type from `lib/cloud-backup`, and four `lib` files (`export-file`, `health-source`, `firebase-rest`, `reminder-source`) import `@/dev/faults`, so production code depends on the dev module (a no-op in production).
