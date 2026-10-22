import { addDays, parseISO, startOfWeek, subDays } from 'date-fns';

import { hasVariations, type ProgramEntry, type ProgramName } from '@/constants/exercises';
import { toDateKey } from '@/lib/calculations';

/**
 * The planned lighter week.
 *
 * Fatigue accumulates faster in a deficit, because recovery capacity is what the deficit
 * takes first. Without a lighter week scheduled, the deload still happens -- it just
 * arrives unplanned, as a stalled lift, a tweaked back, or a fortnight of not going.
 *
 * Everything here is pure, and nothing is stored. There is no "I deloaded" flag for the
 * same reason there is no stored session-complete flag: a flag could disagree with the
 * sets, and nothing would say which was right. The cycle is read out of the training you
 * actually logged.
 */

/** Four hard weeks, then a lighter fifth. */
export const DELOAD_EVERY_WEEKS = 5;

/**
 * Lifting days that make a week count as a hard one.
 *
 * Below this the week was already light, and it resets the cycle rather than advancing it.
 * That is both physiologically right -- a week with one session, or none, is the recovery
 * the deload would have prescribed -- and the only reading compatible with no guilt
 * mechanics: a week you mostly missed must not then earn you a *second* week of being told
 * to go easy, as though the app were docking you for it.
 */
export const HARD_WEEK_MIN_LIFT_DAYS = 2;

/** Sets kept on a deload week. Two thirds, so 3 becomes 2 and 4 becomes 3. */
const DELOAD_SET_FACTOR = 2 / 3;

export interface DeloadStatus {
  /** 1 through DELOAD_EVERY_WEEKS. The week you are in now, not the last one you trained. */
  weekInCycle: number;
  isDeloadWeek: boolean;
  /** 0 when this week is the deload. */
  weeksUntilDeload: number;
  /** Consecutive hard weeks behind the current one. What the copy counts back over. */
  hardWeeks: number;
}

/**
 * Where you are in the cycle, from the weeks you actually trained.
 *
 * Only lifting dates count. Runs are deliberately not part of this and are not reduced on
 * a deload week: the fatigue a deload clears is the loaded, joint-and-connective-tissue
 * kind that comes off the bar, and easy miles do not accumulate it in the same way.
 *
 * The current week is read from the weeks *behind* it, never from its own sessions. A
 * deload you can only identify halfway through is a deload you already blew the first two
 * sessions of -- and on Monday, when the decision actually gets made, it would still look
 * like any other week.
 */
export function deloadStatus(liftDates: readonly string[], asOfDate: string): DeloadStatus {
  const dates = new Set(liftDates);
  let hardWeeks = 0;
  let weekStart = startOfWeek(parseISO(asOfDate), { weekStartsOn: 1 });

  // Walks back one week at a time and stops at the first week that was not hard, so it
  // terminates on the first gap rather than scanning all of history.
  for (;;) {
    weekStart = subDays(weekStart, 7);
    const start = toDateKey(weekStart);
    const end = toDateKey(addDays(weekStart, 6));
    let liftDays = 0;
    for (const date of dates) {
      if (date >= start && date <= end) liftDays++;
    }
    if (liftDays < HARD_WEEK_MIN_LIFT_DAYS) break;
    hardWeeks++;
  }

  // Modulo rather than a running count, so the cycle keeps repeating without anything
  // needing to be reset: the deload week is itself a trained week, which is what carries
  // the count over into the next block.
  const weekInCycle = (hardWeeks % DELOAD_EVERY_WEEKS) + 1;
  return {
    weekInCycle,
    isDeloadWeek: weekInCycle === DELOAD_EVERY_WEEKS,
    weeksUntilDeload: DELOAD_EVERY_WEEKS - weekInCycle,
    hardWeeks,
  };
}

/**
 * The lifting dates that fall inside a deload week, across the whole history.
 *
 * Exists because the estimated 1RM reads a session at face value, and a deload session is
 * lighter *by instruction*: same weight, fewer sets, stopping short of failure. Left in the
 * trend it reads as roughly a 5% drop, which is past the threshold that says "strength is
 * drifting down -- during a deficit that is the earliest sign it has gone too far". The app
 * would be warning about the consequences of its own prescription, in the same words it
 * would use if the deficit really had gone too far.
 *
 * `deloadStatus` only answers for the week you are in, so this walks the history instead:
 * every run of consecutive hard weeks, with every fifth week of a run marked -- whatever that
 * fifth week itself held, since it is the hard weeks before it that make it a deload.
 */
export function deloadDates(liftDates: readonly string[]): Set<string> {
  const byWeek = new Map<string, string[]>();
  for (const date of new Set(liftDates)) {
    const weekStart = toDateKey(startOfWeek(parseISO(date), { weekStartsOn: 1 }));
    const dates = byWeek.get(weekStart) ?? [];
    dates.push(date);
    byWeek.set(weekStart, dates);
  }

  const deloaded = new Set<string>();
  let run = 0;
  let previousWeek: string | null = null;
  for (const weekStart of [...byWeek.keys()].sort()) {
    const dates = byWeek.get(weekStart)!;
    // A week following a gap starts its own run, exactly as deloadStatus resets the cycle:
    // the missed week was itself the recovery.
    const consecutive = previousWeek != null && weekStart === toDateKey(addDays(parseISO(previousWeek), 7));
    previousWeek = weekStart;
    // Decided by the hard weeks behind it, as deloadStatus does, never by its own sessions: a
    // deload week trained on a single day is still the week the app said to go easy, and that
    // one lighter session must not read as strength drifting down.
    if (consecutive && run % DELOAD_EVERY_WEEKS === DELOAD_EVERY_WEEKS - 1) {
      for (const date of dates) deloaded.add(date);
    }
    if (dates.length < HARD_WEEK_MIN_LIFT_DAYS) {
      run = 0;
      continue;
    }
    run = consecutive ? run + 1 : 1;
  }
  return deloaded;
}

/**
 * Roughly a third of the sets off. Three becomes two, four becomes three.
 *
 * The floor of one is a backstop rather than live logic: at two thirds nothing in the
 * library rounds to zero. It is there so that changing the factor cannot silently
 * prescribe a lift with no sets, which would read as a week off from that movement rather
 * than a lighter week of it.
 */
export function deloadSets(sets: number): number {
  return Math.max(1, Math.round(sets * DELOAD_SET_FACTOR));
}

/**
 * The rep target for a deload week.
 *
 * Unchanged for almost everything, and that is the prescription rather than an omission:
 * volume is the lever, so the weight and the reps stay put while the number of sets drops.
 * AMRAP is the one target that contradicts a lighter week outright -- "as many as possible"
 * is a maximal effort by definition -- so it becomes a bounded one.
 */
export function deloadReps(reps: string): string {
  return reps.trim().toUpperCase() === 'AMRAP' ? 'stop 2 short' : reps;
}

/**
 * A session's exercises as prescribed for a deload week.
 *
 * Mobility and Core come back untouched. Neither is what accumulated the fatigue, and half
 * a mobility flow is not a recovery week -- it is just a shorter stretch.
 *
 * Names are never altered, because they are the join key for every set already logged.
 */
export function deloadedExercises(program: ProgramName, entries: readonly ProgramEntry[]): ProgramEntry[] {
  if (!hasVariations(program)) return [...entries];
  return entries.map((entry) => ({
    ...entry,
    targetSets: deloadSets(entry.targetSets),
    targetReps: deloadReps(entry.targetReps),
  }));
}

export interface DeloadPlan {
  headline: string;
  rationale: string;
  /** What actually changes this week, one line each. */
  changes: string[];
}

/**
 * What to say on a deload week, or null on every other week.
 *
 * Held to the same copy rule as the reminders: this is a week the plan asked for, not a
 * week you are being let off. Nothing here may read as an excuse or an accusation, because
 * a scheduled lighter week that sounds like a failure is one you will train through.
 */
export function deloadPlan(status: DeloadStatus): DeloadPlan | null {
  if (!status.isDeloadWeek) return null;
  return {
    headline: 'Deload week',
    rationale: `Week ${status.weekInCycle} of ${DELOAD_EVERY_WEEKS}, after ${status.hardWeeks} hard ones. A deficit takes recovery capacity first, so fatigue stacks up faster than usual — a lighter week now is what keeps the next four productive.`,
    changes: [
      'Same lifts, same weights. Two thirds of the sets.',
      'Stop every set well short of failure. Nothing to failure this week, AMRAP sets included.',
      'Runs are unchanged. This clears the fatigue that comes off the bar, not off the road.',
      'Finishers are worth sitting out this week, but the wheel is there if you want it.',
    ],
  };
}
