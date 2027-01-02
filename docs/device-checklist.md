# Device checklist

Everything here has only run against fakes (a faked Health, a faked scheduler, a faked cloud, Node's SQLite). One
`preview` build on a real iPhone can answer most of it. The `preview` profile turns the fault menu on (bottom of
Settings), which lets you simulate a refusal or an outage without breaking anything for real.

Tick a box only for what you saw, and write down anything that surprised you, even if it passed. A surprise is
a finding; put it in `known-issues.md` with the build it came from.

## Simulator smoke test (automated)

`npm run e2e:ios` builds the app for the iPhone 17 Pro simulator and runs `.maestro/smoke.yml` against it. It is not
part of CI or jest, and takes about ten minutes the first time. Run it before merging a bump to a native package
(`expo-sqlite`, `expo-router`, `expo-sharing`, `expo-modules-core`) and before an EAS preview build. It needs Xcode
and the Maestro CLI from mobile.dev (docs.maestro.dev; the Homebrew cask named `maestro` is a different app).

What a pass shows, on a fresh install: the database opens (the Today screen renders, with no load-failure card), each
tab opens its own screen, and *Back up database* opens the iOS share sheet. What it does not show: an upgrade over
existing data (that is the first-launch section below), the sheet's file contents, or anything on a real iPhone.
The script regenerates `ios/` (`expo prebuild`) when it is missing or older than `package-lock.json` or `app.json`, so
after a native bump it rebuilds with the new pods. Prebuild can warn about the uncommitted tree and may rewrite the
`ios` and `android` lines of the `package.json` scripts; check `git diff package.json` afterwards.
If a step fails after a UI rename, the string it looks for is named in a comment beside it in the flow.

## Before the first launch

- [ ] **Back up the database file** with *Back up database* in Settings (in *Backup and export* on the new build), from the build you have now, and send it
      somewhere off the phone. The new build also saves its own copy before upgrading, but that has never run on a
      phone, so do not rely on it.
- [ ] Note your day and lift counts (History, Lifting) so you can tell if anything went missing.

## First launch over your existing data

- [ ] SDK 58 (new native build): the app opens from cold and from a water reminder's button, and Settings' pushed
      screens have a back button and title that read correctly with the new iOS header.
- [ ] The app opens, with your days and lifts as before (migration ran and did not lose rows).
- [ ] Log an exercise two programs share under both on one day: both keep their numbers.
- [ ] The theme is dark and stays dark with the phone set to light mode. (`expo-system-ui` was removed; the dark pin
      should come from `userInterfaceStyle`.)
- [ ] Settings > *Backup and export* shows *Export copy from before last update*. Export it and keep the file off the
      phone. Choose it in *Restore from file* and check the counts, then **cancel**: restoring would drop anything logged
      since the upgrade.
- [ ] Kill the app mid-open once (swipe away during the splash) and reopen. It should still open.

## Health

- [ ] Settings > Apple Health > turn on *Sync from Apple Health*. The permission sheet appears. Grant everything.
- [ ] Log screen, a day with data: weight, steps, calories, protein, water, sleep and a run fill in, each marked
      *From Health*. Compare two or three against the Health app.
- [ ] Steps are not doubled when a Watch and the phone both recorded them.
- [ ] A run from the Watch shows a distance and a time.
- [ ] *Check Health now* in Settings > Apple Health lists what came back.
- [ ] Turn Health off for one type in iOS Settings > Privacy > Health > Regymin. That field stays blank. (iOS does
      not say it was denied; this is why the note exists.)
- [ ] Fault menu: *Health returns nothing*. The day reads empty, with no note (that fault is on purpose).
- [ ] A failed read: harder to cause on purpose. If you ever see *Couldn't read ... from Health*, tap *Read Health
      again*; with something typed it should ask before discarding.

- [ ] Today shows a *Water* card with today's total. iOS asks once to allow writing Water.
- [ ] Log 12 oz: it appears in the Health app once, and the total goes up by 12. *Undo* removes it from both.
- [ ] Save today on Log with a water figure, then log a drink: Log and History include it.
- [ ] Deny writing Water in iOS Settings, then *Log water*: it says the water was not logged.
- [ ] Type a water goal and turn on *Water reminders*: one arrives at the next 8:00 / 9:30 / … / 8:00 PM time.
- [ ] Press and hold it: *Drank N oz* and *Drank half* are there. With the app closed, each opens it, the drink is in
      Health once, and Today shows *Undo*. Again with the app in the background on another tab.
- [ ] Close the app after a button and reopen it: the drink is not logged a second time.
- [ ] Reach the goal: no more water reminders that day, and they are back the next.
- [ ] See whether the buttons show on the Watch and what they do there.
- [ ] Turn off the old water Shortcut, so nothing is logged twice.

## Reminders

- [ ] Turn the daily reminder on. iOS asks for notification permission once.
- [ ] Set it a few minutes ahead. It arrives, as a banner with no sound and no badge.
- [ ] Log today on the Log screen, then set the time a few minutes ahead again: today's does **not** arrive, tomorrow's
      still does.
- [ ] Clear today's entry: today's reminder comes back.
- [ ] Spin the finisher wheel without logging anything: today's reminder still arrives (a spin is not a logged day).
- [ ] Finisher sheet, from both Lifting and Log: spin, and once it lands the sheet closes onto the circuit. *Not today* and *Back* close it. With VoiceOver on, the wheel names its circuits.
- [ ] Weekly review reminder arrives on the chosen day.
- [ ] Switch both off: nothing arrives.
- [ ] Deny notifications in iOS Settings, then reopen the app: Settings > Reminders shows the blocked note, and the switches do
      not pretend it worked.
- [ ] Change the phone's timezone (Settings > General > Date & Time, turn off *Set Automatically*), reopen the app,
      and check the next reminder arrives at your chosen wall-clock time in the new zone.
- [ ] Leave the app closed overnight with reminders on. The evening one still arrives.
- [ ] On a second iPhone, restored from an iCloud or Finder backup of the phone with a reminder on (the app's own
      restores ask for permission themselves): Today shows *Reminders are off on this
      phone*. *Turn on* asks once, the card goes, and the reminder arrives. Before tapping it,
      Settings > Reminders says the phone has not been asked and has its own *Turn on*.
- [ ] Fault menu: *Notifications refused*, then switch a reminder on: the switch should stay off with a note.

## Cloud backup

- [ ] Sign in (Apple), *Back up now*. It reports the day and lift counts.
- [ ] *Back up now* again with nothing changed: fine, no warning.
- [ ] Delete a day, *Back up now*: it asks first, because the phone now holds less than the cloud copy.
- [ ] *Restore from cloud* shows what is in the backup and asks before replacing anything. After it, your data matches the
      backup and the reminders still work.
- [ ] *Delete cloud backup* asks first. After it, the card says *Nothing backed up yet*, *Restore from cloud* finds no
      backup, and the next *Back up now* makes one without asking.
- [ ] Fault menu: *No connection* then *Back up now*: a clear message, nothing changed. Also try *Sign-in expired*,
      *Service down* and *Unreadable backup*.
- [ ] *Sign-in expired*: back up once, then arm it and *Back up now*. No Apple sheet opens by itself. Tap
      *Sign in again*: the sheet opens, the buttons come back, and the next backup does not ask about another device.
      Repeat straight after a launch (the fault then hits the token refresh): the same.
- [ ] Airplane mode mid-backup: it gives up (30 s per request, 60 s for the upload) rather than spinning forever.
- [ ] Time a backup of your real data and write down its size if the app shows one. The 900 KB ceiling has only been
      measured on generated data (known-issues 12).
- [ ] If you backed up from the build before this one, *Restore from cloud* reads that older backup too.

## Training, weigh-ins and the weekly review

- [ ] With two or more run days, a run day shows the suggested distance on Today and on today's Log run card.
- [ ] Log a week of weights (or use existing ones) and open the dashboard review. What it says matches History's
      weekly change to a tenth.
- [ ] Lifting: tick some sets, step the date: it asks before discarding.
- [ ] Open an exercise screen: the estimated max and trend read sensibly.
- [ ] Log, a run day: tap Hard, save, reopen: it is still chosen. A hard run dated the day before a scheduled Posterior day makes
      Today, on that day, say *Hard run yesterday, Posterior today* (if the long-run notice also applies, its headline
      wins and it ends *You marked it hard*). *Export daily
      log* has it under *Run effort*.
- [ ] Today with a goal weight set: *Next: N lb, X to go* names the next 5 lb step, and with a starting weight also
      set, *N of M steps done* matches what you would count. VoiceOver reads both with the goal card. Both need recent
      weigh-ins, and *Next* goes away once the next step would be the goal.
- [ ] With a step passed since a weigh-in or average at the starting weight, Today names it and its date under the goal bar; VoiceOver reads it with the rest of the bar.
- [ ] A scheduled Posterior day, with yesterday's run more than 30% longer than your average (needs two runs with a
      distance in the 28 days before yesterday's, deload weeks left out): Today says *Long run yesterday, Posterior today*.
- [ ] A completed week with over 30% more run miles than the average of the four before it (at least two of them with
      runs, each run with a distance): the review of that week says *Running X mi, up from a Y mi
      average*.
- [ ] The review's *Total load* card shows five counts with a four-week average under each, fits without clipping at
  large text sizes, and VoiceOver reads each as one item.
- [ ] With two weeks of run distances, a *next week* mileage line sits under those counts.

## Typing and saving

- [ ] Log: a weight of 2285 is refused, naming the field, and nothing is saved. `228,5` saves as 228.5 (paste it if the keypad has no comma).
- [ ] Log: type an out-of-range waist, close *More*, tap Save: it is refused and *More* opens to show it.
- [ ] Settings > Body and targets: Age has the number pad. Type something, switch tabs and come back: it is still there.
      Back discards it.

## Everything else

- [ ] *Export daily log* and *Export lifts* open the share sheet.
- [ ] *Restore from file*: *Back up database* to Files, change a day, then restore that file. The picker lets you
      choose the `.db`, the counts in the question are right, the day is back, and reminders still match Settings.
- [ ] Rotate, background and foreground the app a few times on the Log screen with something typed. Nothing is lost.
- [ ] Hermes: after the fault menu's *render crash*, the error screen appears and says what failed; *Try Again* works.

## Accessibility

- [ ] VoiceOver: a cloud or export result, a water goal error, *Check Health now*, a logged drink, a failed load and
      *Saved* are each spoken, and not cut off by what VoiceOver says next.
- [ ] Settings > Reminders and Health: with the larger − and + buttons, each reminder's label and hint still read well.
- [ ] Today and Reminders and Health: the water field is not hidden by the keyboard.

## Last of all: Reset

Only once a fresh *Back up database* file is off the phone.

- [ ] *Reset all data*: *Export copy from before last update* is gone. Then *Restore from file* with that backup brings
      your data back.

## After the pass

Record what failed or surprised you in `known-issues.md`, move what is confirmed to Fixed, and delete the checked items
from *Open: unverified* there.
