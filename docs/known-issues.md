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
| 14 | A stalled cloud request left the backup card busy for good; requests now give up after 30 s | #29 |
| 16 | Health values shown unrounded (*partly*: steps, calories, protein and water are rounded; **weight is not**, see below) | #23 |
| 15 | A deload week trained on a single day was read at face value in the strength trend, though the app had called it a deload | #32 |
| 17 | *Reset all data* asked once and did not offer to export first; the confirmation now has a *Back up first* button | #31 |
| 19 | CSV export ran free text (notes, exercise names, reps and the like) starting with `=`, `+`, `-`, `@`, a tab or a return as a spreadsheet formula | #28 |
| 24 | A run total could be short with no failure (a GPS run plus a treadmill run with no distance); a total is now given only when every run has that measurement | #26 |

## Open: defects and risks

**10a. The reserve still counts toward "5 clean reps".** One set of 3 unassisted reps with 2 in reserve reads 5 and shows "You are off the assistance", so the reserve counts toward a target the screen calls "5 clean reps". That follows from crediting the reserve (#34); the wording or the rule could change if it misleads in practice. *Known: review (#34).*

**10d. The exercise screen still shows a mixed window's drop as a fall.** For three identical sessions with only the first rated, the screen reads "Down 5.0% across 3 sessions" in the warning colour; the basis line says the readings are mixed, but nothing says the drop may come from the ratings and not the lifting. The dashboard warning no longer fires on it (#35). *Known: review (#35).*

**10e. The strength warning depends on how complete the ratings are, and an all-rated window leans on self-report.** Completing the last missing rating, or an unrated session aging out of the five-session window, can switch the warning on or off for the same sets (`[2,2,none]` does not warn, `[2,2,0]` does; `[2,none,0]` does not). And in an all-rated window at one weight, a drop of two in the *reported* reserve at 8 reps is about 5% and fires the cut warning, so it rests on reps-in-reserve reports that are commonly a rep or two off (1,211 of 200k random all-rated windows warned although the sets as logged did not fall). Not new in #35. Revisit the threshold, or require agreement with the sets as logged, if false cut warnings show up in practice. *Known: review (#35), reproduced.*

**10c. Any whole-number rating is accepted on read.** `validRir` takes any integer of 0 or more, so a hand-edited row or restored backup with 11 left reads as 12 reps (1.4 x the weight). The UI offers 0 to 4 only. Same as before #34. *Known: review.*

**11a. The maintain and surplus rules are not checked against the calorie floor.** The floor hold (#36) covers the cut phase only. `steadyStateSuggestion` can still suggest trimming 100 to 200 cal ("Trim it back a little", and the surplus "Gaining faster...") from a target already under 2200, for example someone at maintenance whose TDEE is around 2150. Needs a decision on whether a person at maintenance below the floor should ever be told to trim. *Known: review (#36).*

**12. The cloud backup has a hard size ceiling.** One document, refused above `MAX_BACKUP_BYTES` (900,000) with a pointer to the file export. How many years of logging that is has **not been measured**; the review estimated roughly 130-200 KB a year, which would be about four years. *Known: read (the limit); the growth rate is unverified.*

**13a. An equipment list that parses to nothing is read as empty.** A list that is there but holds only names the app does not know (a future kit rename, say `['resistance bands']`) parses to `[]`, which means "bodyweight only", in the restore parser and in the local column read alike. Under "unreadable is not empty" it arguably should take the default too. Not part of the decision made for #37. *Known: review (#37).*

**18. The daily "Log today" reminder fires even when today is already logged.** It is a fixed repeating local notification and cannot be made conditional. *Known: review.* This is also consistent with the no-guilt rule: it says what is waiting, never what was missed.

**20. Dependencies nothing references.** `expo-device`, `expo-font`, `expo-linking` and `expo-system-ui` have no import in `src` and no mention in `app.json`. `react-native-gesture-handler`, `react-native-screens` and `react-native-nitro-modules` are also unreferenced but are plausibly peer or native requirements of other packages and should not be removed without checking. *Known: read.*

**21. The Firestore rules are not in the repo.** There is no `firestore.rules` or `firebase.json`, so the rule that keeps `backups/{uid}` private to its owner, the Apple provider setup and the API key's restrictions cannot be checked from here. The Firebase API key and project id are committed in `app.json` and documented as non-secret. *Known: read (absence); the live configuration is unverified.*

**23. The fault menu ships in `preview` builds.** It is enabled by `EXPO_PUBLIC_FAULT_MENU=1`, set only on the `preview` EAS profile and pinned by a test, so it is not reachable in production; a `preview` build does carry the database fault patcher. *Known: read.*

**Boundary values still not pinned by tests** (from the review's mutation run; those it found in the weekly engine, the strength thresholds and the unassisted target were closed in #16): `isBelowFloor` at exactly 2200; `formatDuration`'s rounding; the chart's minimum range; the cloud token expiry comparison; the 429 mapping. *Known: review.*

**Smaller defects**
- `listLiftDays` takes the `day_type` of the highest-`id` row, so a day with a program *and* a Mobility session can read as "Mobility" in History if that row was written last (predates #19). *read.*
- On the Settings screen: the cloud *Restore* button is not disabled while a *Save* runs; `applyReminder` sets its state before its database write; *Save* never re-syncs the reminder schedule. *review.*
- On the Log screen, the button reads *Saved ✓* only until the next load: switching tabs and coming back reloads the day and it reads *Save* again though nothing is unsaved (the verb is not a claim, and saving again rewrites the same row). Staying on the screen after Save (#39) makes this more common. *review.*
- On the Log screen, the finisher link and the wheel's buttons stay enabled during a save (nothing cuts them off any more now that Save stays on the screen, #39). Separately, saving an unedited form and returning to the tab inside the write can run the focus reload before the write lands, so a Health fill can show as saved when the database holds the older snapshot. Needs a tab round-trip within a sub-second write. *review.*
- Following a link while the "Discard what you typed?" prompt is already up would stack a second alert; no code path in the app produces that link. `0000-01-01` is accepted as a date. `lifting.tsx` still re-syncs its date link without clearing it (it validates it since #30). *review.*
- When the database cannot be opened the error boundary offers only *Try Again*: no detail and no export, and each retry opens another connection that is never closed. *review.*

**25. A failed copy of a run can blank a good total.** `failed` in `readHealthDay` is filled before duplicates are dropped, so when an overlapping copy (say another app writing a run back to Health) fails to read, the kept Watch run's distance, or both totals, are blanked. Errs toward blank and the note is accurate, but the fill is lost. Fix would tag the failure on the workout and check it after dedupe. *Known: review.*

**26. The Health note's retry line is slightly overclaimed, and still-silent failures remain.** "It tries again when you come back to this screen or change day" is untrue while the form has unsaved typing (the reload is skipped). The note also blinks off briefly during a focus reload. And three cases still read as an empty day with no `unreadable`: a failed access check (`ensureAccess`, logged and cached for the app run), Health unavailable with sync on, and the `health-empty` developer fault (on purpose). No retry button exists although GOALS.md says a failed read offers one. *Known: review.*

**27. Choosing between two copies of a run can depend on input order.** `preferredFirst` breaks ties on `quantity`, which runs do not have, so two copies from the same source with the same window but different figures give one or the other depending on the order Health returned them. Rare (needs one source writing two overlapping runs). *Known: review.* Related and unreachable today: a run with *nothing* readable (`null` for both) blanks the day's totals rather than being dropped, a guard only; HealthKit always sends a duration in seconds.

**28. The cloud timeout is per request, and a large backup can exceed it.** The 30 s limit (`REQUEST_TIMEOUT_MS`) applies to each request, so *Back up now* (token refresh, the guard's read, the write) can stay busy for about 90 s. The upload is roughly 1 MB near the size ceiling, which would time out below about 300 kbit/s upload; it fails cleanly with a retry message. A longer limit for the write alone would help. `send` also replaces any signal a future caller passes. *Known: review (the arithmetic is an estimate).*

**29. A restored backup's dates are checked only for being non-empty.** `cloud-backup.ts` accepts any non-empty string as a daily or lift `date`, and the lifts and daily CSVs write `date` as it stands (not through `csvText`), so a restored bad date would reach the database and the export, and History's *See the session* link for that row would open today. Needs a crafted or corrupted backup in the owner's own account. A check with `linkedDay` on restore would close it. *Known: review.*

## Open: unverified, and untested on a device

None of this has run on a real phone or against real services. What has run is the app in Expo Go on an iOS simulator: it boots, the whole migration chain ran through the real `expo-sqlite`, and the Log, History and Lifting navigation was exercised by deep link. Expo Go cannot run HealthKit, notifications or Sign in with Apple, and no EAS build has been made for this work.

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
- **Reminders are not reconciled at launch** (details in GOALS.md under *Known gaps*), and a restore that iOS blocked notifications for leaves the switches on with a note that lasts one screen.
- **The guard on backups tests counts, not content.** A phone with *more* days or lifts than the stored backup but different data (a reset phone that has since logged more, or two devices on one account) is not caught, nor is same-size different data. Any deletion that lowers a count asks once.
- **`fetchBackupDocument` returns empty JSON as the sentinel for "exists but unreadable".** It works because `JSON.parse('')` throws; a discriminated result type would be harder to misuse.
- **Health weight is not rounded.** A kg to lb conversion can give a long decimal that the Log field would show raw and Save would round to one decimal. The same show-versus-save mismatch #23 fixed for the other four values.
- **Weekly-suggestion choices.** Two weeks at exactly -0.5 lb each still read as a stall to cut on (the existing definition of flat, documented at the constant); offsetting swings are classed by their net drift; a week needs at least three weigh-ins (`MIN_WEIGH_INS_PER_WEEK`) and the protective fast-loss rule sits behind that too.
- **CI.** Only Node 24 runs; there is no manual trigger (`workflow_dispatch`), and one master push (the #18 merge) never got a CI run for reasons not found.

## Open: code health

- `calculations.ts` is about 1,150 lines mixing dates, targets, the schedule, run helpers, adherence and the suggestion engine.
- `db/queries.ts` imports a type from `lib/cloud-backup`, and four `lib` files (`export-file`, `health-source`, `firebase-rest`, `reminder-source`) import `@/dev/faults`, so production code depends on the dev module (a no-op in production).
- A docblock describing `plannedSessionDays` sits above `WEEKDAY_NAMES` in `calculations.ts`, detached from its function.
- The rationale for `TRAINING_SESSION` is repeated across three comments.
