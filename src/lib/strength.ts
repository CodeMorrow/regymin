import { differenceInCalendarDays, parseISO } from 'date-fns';

import type { TrainingPhase } from '@/lib/calculations';

/**
 * Estimated one-rep max, and whether it is going anywhere.
 *
 * This exists because the app recorded the number and never interpreted it. Weight, waist,
 * sleep, energy, steps and protein all fed something; the working weight of every lift fed
 * nothing but a "last time" line.
 *
 * That matters most during a cut, and for a reason that is easy to miss: **strength is the
 * readout for muscle retention.** Bodyweight is confounded by water, glycogen and sodium for
 * weeks at a time, so a downward strength trend is the earliest and most specific signal
 * that the deficit has gone too far -- it arrives before the scale can say anything useful.
 * After the cut it stops being an early warning and becomes the entire scoreboard, because
 * the whole point of maintenance is that the scale does not move.
 */

/**
 * The part of a logged set an estimate can be drawn from.
 *
 * Structural rather than `LiftEntry`, like `LoggedWork` in session.ts: the dashboard reads
 * every set ever logged to build these trends, and it has no business fetching the notes
 * column, the day type or the row id to do it. A full `LiftEntry` satisfies this.
 */
export interface StrengthSet {
  date: string;
  exerciseName: string;
  weight: number | null;
  loadLabel: string | null;
  reps: string | null;
  assisted: boolean;
  /** Reps left at the end of the last set, or null for a session that was never rated. */
  rir: number | null;
}

/** Epley's formula is fitted to low-rep work and drifts badly above about a dozen reps. A
 *  set of twenty says a great deal about endurance and almost nothing about a single. */
export const E1RM_REP_CEILING = 12;

/** Sessions in the window a trend is drawn through. Fewer is a line through noise. */
export const MIN_TREND_SESSIONS = 3;

/** Below this a change is sleep, caffeine and how the bar felt. A warning that fires most
 *  weeks is a warning nobody reads. */
export const MEANINGFUL_STRENGTH_CHANGE_PCT = 3;

/** How many recent sessions a trend looks at. A lift that fell for a month and has climbed
 *  since is climbing; averaged over a year it would read as flat forever. */
const DEFAULT_TREND_WINDOW = 5;

/**
 * The reps of one session, as numbers.
 *
 * Null for anything that is not whole reps, which is the important half: `reps` also holds
 * "45s" for a timed hold and "40yd" for a carry, and any lenient reader turns "45s" into 45
 * reps and an estimated max of two and a half times the working weight.
 */
export function parseRepList(reps: string | null): number[] | null {
  if (reps == null) return null;
  const parts = reps.split(',').map((part) => part.trim());
  if (parts.length === 0) return null;
  const numbers: number[] = [];
  for (const part of parts) {
    // Digits only. Number('45s') is NaN but Number('') is 0 and parseInt('45s') is 45, so
    // the shape is checked before anything is converted.
    if (!/^\d+$/.test(part)) return null;
    const value = Number(part);
    // A zero-rep set is a set that did not happen -- skipped rather than fatal, because a
    // trailing empty set is a normal thing to leave in the field.
    if (value > 0) numbers.push(value);
  }
  return numbers.length > 0 ? numbers : null;
}

/** Epley. Returns null rather than a bad number for inputs it cannot estimate from. */
export function estimate1RM(weight: number, reps: number): number | null {
  if (!Number.isFinite(weight) || weight <= 0) return null;
  if (!Number.isInteger(reps) || reps <= 0 || reps > E1RM_REP_CEILING) return null;
  // Epley returns 1.033x the weight at one rep, which is wrong by construction: a single
  // *is* the max for that day, and nothing should be extrapolated from it.
  if (reps === 1) return weight;
  return weight * (1 + reps / 30);
}

/**
 * The strongest set of one session, as an estimated max.
 *
 * Null for everything the estimate does not apply to, and that list is most of the library:
 * bands carry a label rather than a number, bodyweight movements carry no load at all, and
 * an assisted set's number depends entirely on how much help was used -- including it would
 * drag the trend around according to the height of the chair.
 *
 * Where the session was rated, the reserve is credited to the *last* set. Two things are going
 * on there. Epley answers "what is your max" from a set taken to failure, so a set with reps to
 * spare is evidence of a bigger max than its rep count suggests -- 185 x 8 with two left is the
 * same evidence as 185 x 10 to failure. And the rating describes the last set, because "how many
 * did you have left" is a question about where you stopped; crediting the first set of the
 * session with that reserve would claim it was as fresh at the end as at the start.
 *
 * The session then reads as the better of that and what was actually done. A rating is a claim
 * about the last set; it must not make the session read as weaker than its own best set, or
 * filling it in would be penalised and the estimate would mean less the more it was rated.
 * That also keeps a set taken to failure (a rating of zero) reading exactly as an unrated one.
 *
 * Where it was not rated, nothing changes. Null is not zero: an unrated set makes no claim,
 * and reading it at face value is exactly what this has always done.
 */
export function bestSetE1RM(entry: StrengthSet): number | null {
  if (entry.assisted) return null;
  if (entry.weight == null) return null;
  const reps = parseRepList(entry.reps);
  if (!reps) return null;

  const rir = validRir(entry.rir);
  // The reserve credited to the last set, where there is a rating; the estimates of what was done
  // are always in the running, so a rating can add to a session but never take from it.
  // Capped at the ceiling, as "at least this": past it the formula cannot read the count, and dropping
  // it would make more reserve score lower than less. Only for a last set the formula can read itself --
  // a set of twenty stays unreadable, rated or not, rather than being made up into twelve.
  const last = reps[reps.length - 1];
  const counts = rir != null ? [...reps, Math.min(last + rir, Math.max(last, E1RM_REP_CEILING))] : reps;
  const estimates = counts
    .map((count) => estimate1RM(entry.weight as number, count))
    .filter((value): value is number => value != null);
  // Every set that day shares one weight, so the most reps is the strongest set -- but a
  // session logged entirely above the rep ceiling leaves nothing to take a max of.
  return estimates.length > 0 ? Math.max(...estimates) : null;
}

/** The top of the scale the screen offers (0 to 4). Past it the set was a warm-up, and a stored 11 would turn 8 reps into a 12-rep estimate. */
export const MAX_RIR = 4;

/** A rating that is actually a count of reps. Anything else degrades to unrated rather than
 *  moving the estimate by a nonsense amount -- nothing in the app writes these, but a
 *  hand-edited row or a restored backup can carry anything. */
export function validRir(rir: number | null): number | null {
  if (rir == null) return null;
  return Number.isInteger(rir) && rir >= 0 && rir <= MAX_RIR ? rir : null;
}

export interface LiftTrend {
  exerciseName: string;
  /** Estimated max from the most recent session in the window. */
  current: number;
  /** The best in the window, which is not always the latest -- the gap between the two is
   *  the thing worth seeing during a cut. */
  best: number;
  /** Change from the window's first session to its last, as a percentage. */
  changePct: number;
  /** The date of the window's last session. */
  lastDate: string;
  sessions: number;
  /** How many of those sessions carried an effort rating. A rated session credits the reps left
   *  over to its last set (and never reads below its best set); an unrated one is read at face
   *  value, so a window that mixes the two is not comparing quite like with like -- and the
   *  screen says so. Counts ratings the estimate can read, so a restored row with a nonsense
   *  rating is neither read as rated nor counted as rated. */
  rated: number;
  direction: 'up' | 'flat' | 'down';
  /** The direction judged from the sets as logged, every reserve ignored. What the warning goes
   *  by, rated or not. See `regressingLifts`. */
  loggedDirection: 'up' | 'flat' | 'down';
  /** The same window read with every reserve ignored: its latest, its best, and its change. What a
   *  window that mixes rated and unrated sessions is shown by (`shownTrend`). */
  loggedCurrent: number;
  loggedBest: number;
  loggedChangePct: number;
  /** One estimate per session in the window, oldest first: the line on the exercise screen. */
  series: number[];
  loggedSeries: number[];
}

function directionOf(changePct: number): LiftTrend['direction'] {
  return changePct >= MEANINGFUL_STRENGTH_CHANGE_PCT ? 'up' : changePct <= -MEANINGFUL_STRENGTH_CHANGE_PCT ? 'down' : 'flat';
}

/**
 * Every day a lift's estimated max, in whole pounds, beat all its earlier days; oldest first, and on one
 * day the biggest jump last. Worked out from history, so a best stays one however the lift goes after.
 * Read from the sets as logged: a rating left in the tank is a claim, not a lift.
 */
export function newBests(lifts: readonly StrengthSet[]): { date: string; exerciseName: string; lb: number }[] {
  const days = new Map<string, Map<string, number>>();
  for (const lift of lifts) {
    const estimate = bestSetE1RM({ ...lift, rir: null });
    if (estimate == null) continue;
    const day = days.get(lift.date) ?? new Map<string, number>();
    day.set(lift.exerciseName, Math.max(day.get(lift.exerciseName) ?? 0, Math.round(estimate)));
    days.set(lift.date, day);
  }
  const best = new Map<string, number>();
  const found: { date: string; exerciseName: string; lb: number }[] = [];
  for (const date of [...days.keys()].sort()) {
    const jumps: { exerciseName: string; lb: number; gain: number }[] = [];
    for (const [exerciseName, lb] of days.get(date)!) {
      const before = best.get(exerciseName);
      if (before != null && lb > before) jumps.push({ exerciseName, lb, gain: lb / before });
      best.set(exerciseName, Math.max(before ?? 0, lb));
    }
    jumps.sort((a, b) => a.gain - b.gain);
    for (const { exerciseName, lb } of jumps) found.push({ date, exerciseName, lb });
  }
  return found;
}

/**
 * A trend per exercise, most concerning first.
 *
 * Falling lifts sort to the top because they are the ones to act on; a list that opened
 * with everything going well would bury the one line worth reading.
 */
export function strengthTrends(
  lifts: readonly StrengthSet[],
  options: { window?: number; excludeDates?: ReadonlySet<string> } = {}
): LiftTrend[] {
  const window = options.window ?? DEFAULT_TREND_WINDOW;
  const excluded = options.excludeDates;
  const byExercise = new Map<string, StrengthSet[]>();
  for (const lift of lifts) {
    // Deload sessions are lighter because the app said so. Reading one at face value puts
    // a 5% drop in the trend and fires the warning that a deficit has gone too far -- the
    // app alarmed by its own prescription. See `deloadDates`.
    if (excluded?.has(lift.date)) continue;
    const list = byExercise.get(lift.exerciseName) ?? [];
    list.push(lift);
    byExercise.set(lift.exerciseName, list);
  }

  const trends: LiftTrend[] = [];
  for (const [exerciseName, entries] of byExercise) {
    // Sorted here rather than trusting the caller: the query returns newest first, the
    // tests build oldest first, and the arithmetic below depends on knowing which is which.
    // One session per date, however many programs logged the lift that day (item 30a): the best
    // reading with ratings, and separately the best as logged, which may come from another row.
    const byDate = new Map<string, { date: string; e1rm: number; logged: number; rated: boolean }>();
    for (const entry of entries) {
      const e1rm = bestSetE1RM(entry);
      if (e1rm == null) continue;
      // The same reading with the reserve ignored. Never null where the rated one is a number.
      const logged = bestSetE1RM({ ...entry, rir: null }) as number;
      const rated = validRir(entry.rir) != null;
      const best = byDate.get(entry.date);
      byDate.set(entry.date, {
        date: entry.date,
        e1rm: Math.max(e1rm, best?.e1rm ?? e1rm),
        logged: Math.max(logged, best?.logged ?? logged),
        rated: !best || e1rm > best.e1rm ? rated : best.rated || (e1rm === best.e1rm && rated),
      });
    }
    const estimable = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-window);
    const estimates = estimable.map((session) => session.e1rm);

    if (estimates.length < MIN_TREND_SESSIONS) continue;

    const first = estimates[0];
    const current = estimates[estimates.length - 1];
    const changePct = ((current - first) / first) * 100;
    // The same window read with every reserve ignored.
    const logged = estimable.map((session) => session.logged);
    const loggedChangePct = ((logged[logged.length - 1] - logged[0]) / logged[0]) * 100;
    trends.push({
      exerciseName,
      current,
      best: Math.max(...estimates),
      changePct,
      lastDate: estimable[estimable.length - 1].date,
      sessions: estimates.length,
      rated: estimable.filter((session) => session.rated).length,
      direction: directionOf(changePct),
      loggedDirection: directionOf(loggedChangePct),
      loggedCurrent: logged[logged.length - 1],
      loggedBest: Math.max(...logged),
      loggedChangePct,
      series: estimates,
      loggedSeries: logged,
    });
  }

  const order = { down: 0, flat: 1, up: 2 };
  return trends.sort(
    (a, b) => order[a.direction] - order[b.direction] || a.exerciseName.localeCompare(b.exerciseName)
  );
}

/**
 * The lifts that are going backwards, for the warning that says so.
 *
 * Judged by the sets as logged, with every reserve ignored, whether or not the sessions were rated. A
 * reserve is a guess that is commonly a rep or two off, and the trend compares the first session with the
 * last: a rating that credits a reserve makes a session read higher than the same sets unrated, so letting
 * ratings decide would let filling one in (or the last missing one) raise or hide the warning for the very
 * same sets, and in an all-rated window a two-point drop in reported reserve alone could fire it. The trend
 * itself, and what the exercise screen shows, still say what the ratings measured.
 */
export function regressingLifts(trends: readonly LiftTrend[]): LiftTrend[] {
  return trends.filter((trend) => warnedDirection(trend) === 'down');
}

/** Whether some, but not all, of the window's sessions were rated: readings that do not compare. */
export function isMixedWindow(trend: Pick<LiftTrend, 'rated' | 'sessions'>): boolean {
  return trend.rated > 0 && trend.rated < trend.sessions;
}

/**
 * What a lift's trend is shown by: the sets as logged in a mixed window, whose rated and unrated sessions do
 * not compare, and the trend's own reading otherwise. The warning does not follow it (`warnedDirection`): an
 * all-rated window can show a fall that only the ratings produce, and the screen says what it measured.
 */
export function shownTrend(trend: LiftTrend): Pick<LiftTrend, 'current' | 'best' | 'changePct' | 'direction' | 'series'> {
  return isMixedWindow(trend)
    ? { current: trend.loggedCurrent, best: trend.loggedBest, changePct: trend.loggedChangePct, direction: trend.loggedDirection, series: trend.loggedSeries }
    : { current: trend.current, best: trend.best, changePct: trend.changePct, direction: trend.direction, series: trend.series };
}

/** What the warning goes by: always the sets as logged. */
export function warnedDirection(trend: LiftTrend): LiftTrend['direction'] {
  return trend.loggedDirection;
}

/** How recently a lift must have been done for the drift warning to name it: four weeks (owner, 2026-11-30). */
export const WARNING_RECENCY_DAYS = 28;

export interface StrengthSignal {
  headline: string;
  rationale: string;
  /** The lifts that are actually falling, so the message can name them. */
  lifts: string[];
}

/**
 * What a falling lift means, which depends entirely on the phase.
 *
 * During a cut the calories are the first suspect and the message says so. At maintenance
 * they are not -- the food is deliberately level -- so pointing at the deficit would send
 * you to fix something that is not broken.
 */
export function strengthSignal(trends: readonly LiftTrend[], phase: TrainingPhase, asOfDate: string): StrengthSignal | null {
  // A lift you stopped doing keeps its last trend for good, and rotating variations is the intended use.
  // Only one done in the last four weeks says anything about now.
  const falling = regressingLifts(trends).filter(
    (trend) => differenceInCalendarDays(parseISO(asOfDate), parseISO(trend.lastDate)) <= WARNING_RECENCY_DAYS
  );
  if (falling.length === 0) return null;
  const lifts = falling.map((trend) => trend.exerciseName);
  const named = lifts.join(', ');

  if (phase === 'cut') {
    return {
      headline: 'Strength is drifting down',
      rationale: `${named} ${lifts.length === 1 ? 'is' : 'are'} below where the window started. During a deficit that is the earliest sign it has gone too far — before the scale can tell you, since weight is confounded by water for weeks. Check protein first, then whether the deficit wants easing.`,
      lifts,
    };
  }

  return {
    headline: 'Strength is drifting down',
    rationale: `${named} ${lifts.length === 1 ? 'is' : 'are'} below where the window started. The food is level, so this is a training or recovery question: sleep, accumulated fatigue, or a week lighter than usual.`,
    lifts,
  };
}
