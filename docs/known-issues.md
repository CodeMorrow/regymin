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
| — | History listed a day that had a Mobility or Core stretch written after its program as Mobility; a training program now outranks them (whichever was written last), and a day with only those is listed as the last of them | #47 |
| — | A second link or step while the "Discard what you typed?" prompt was up stacked another alert; one question at a time now | #47 |
| — | The Lifting screen did not use up the date/program link it followed, so the same link could not be followed again; it clears it as the Log screen does | #47 |
| — | On the Lifting screen, stepping the date or following a History link threw away sets you had typed without asking (the Log screen asks); both ask now, once at a time, and a link that names nothing real does not ask | #47 |
| — | On the Settings screen the cloud Restore could run while a Save was writing, a reminder switch showed a time before it was written (a failed write left the switch on and the database off), and Save never told the phone about the reminders; the card now stands still during a Save, the switch changes only once written, and every Save syncs the schedule | #45 |
| — | CI could not be started by hand; `workflow_dispatch` added. A docblock for `plannedSessionDays` sat detached above `WEEKDAY_NAMES`; moved back to its function. `expo-device` and `expo-system-ui` (no use anywhere) removed | #48 |
| 14 | A stalled cloud request left the backup card busy for good; requests now give up after 30 s | #29 |
| 16 | Health values shown unrounded (steps, calories, protein and water in #23; weight in #42) | #23, #42 |
| 15 | A deload week trained on a single day was read at face value in the strength trend, though the app had called it a deload | #32 |
| 17 | *Reset all data* asked once and did not offer to export first; the confirmation now has a *Back up first* button | #31 |
| 19 | CSV export ran free text (notes, exercise names, reps and the like) starting with `=`, `+`, `-`, `@`, a tab or a return as a spreadsheet formula | #28 |
| 24 | A run total could be short with no failure (a GPS run plus a treadmill run with no distance); a total is now given only when every run has that measurement | #26 |

## Open: defects and risks

**10e. The strength warning depends on how complete the ratings are, and an all-rated window leans on self-report.** Completing the last missing rating, or an unrated session aging out of the five-session window, can switch the warning on or off for the same sets (`[2,2,none]` does not warn, `[2,2,0]` does; `[2,none,0]` does not). And in an all-rated window at one weight, a drop of two in the *reported* reserve at 8 reps is about 5% and fires the cut warning, so it rests on reps-in-reserve reports that are commonly a rep or two off (1,211 of 200k random all-rated windows warned although the sets as logged did not fall). Not new in #35. Revisit the threshold, or require agreement with the sets as logged, if false cut warnings show up in practice. *Known: review (#35), reproduced.*

**12. The cloud backup has a hard size ceiling.** One document, refused above `MAX_BACKUP_BYTES` (900,000) with a pointer to the file export. How many years of logging that is has **not been measured**; the review estimated roughly 130-200 KB a year, which would be about four years. *Known: read (the limit); the growth rate is unverified.*

**18. The daily "Log today" reminder fires even when today is already logged.** It is a fixed repeating local notification and cannot be made conditional. *Known: review.* This is also consistent with the no-guilt rule: it says what is waiting, never what was missed.

**20a. The date stepper can stick on a day a timezone skipped.** In Pacific/Kiritimati it stops at 1995-01-01 and in Pacific/Apia at 2011-12-31, because "Previous day" lands on a date that did not exist there and returns the same day. Thousands of taps away, and it does not affect backup or restore. Found by review of #43. *Known: review.*

**20. Two dependencies removed, five kept.** `expo-linking` is a required peer of `expo-router`, and `expo-font` is required by `expo` itself and by `expo-symbols` and `@expo/router-server`, so both stay (#48 removed only `expo-device` and `expo-system-ui`, which nothing needs). `react-native-gesture-handler`, `react-native-screens` and `react-native-nitro-modules` are unreferenced but plausibly native peers of other packages, and have not been checked. Removing a native module changes the app only at the next EAS build, which has not been run. *Known: read.*

**21. The Firestore rules are not in the repo.** There is no `firestore.rules` or `firebase.json`, so the rule that keeps `backups/{uid}` private to its owner, the Apple provider setup and the API key's restrictions cannot be checked from here. The Firebase API key and project id are committed in `app.json` and documented as non-secret. *Known: read (absence); the live configuration is unverified.*

**23. The fault menu ships in `preview` builds.** It is enabled by `EXPO_PUBLIC_FAULT_MENU=1`, set only on the `preview` EAS profile and pinned by a test, so it is not reachable in production; a `preview` build does carry the database fault patcher. *Known: read.*

**Boundary values still not pinned by tests** (from the review's mutation run; those it found in the weekly engine, the strength thresholds and the unassisted target were closed in #16): `isBelowFloor` at exactly 2200; `formatDuration`'s rounding; the chart's minimum range; the cloud token expiry comparison; the 429 mapping. *Known: review.*

**Smaller defects**
- History can open only one of a day's two sessions (the program, now that it outranks a Mobility or Core stretch, #47); the other is still reachable from Lifting by date and program. A day with a retired program name (`Upper 1`) plus a later stretch lists the program, which History cannot open (`canOpenSession`), so "See the session" does not appear. *review.*