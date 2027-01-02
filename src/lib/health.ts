import type { DailyEntry } from '@/db/schema';
import { roundMeasurement } from '@/lib/calculations';

/**
 * A day's worth of values read from Apple Health, already aggregated.
 *
 * Null means "Health had nothing for this day", which is deliberately distinct from zero.
 * iOS never reports whether *read* permission was denied -- a refused type returns no
 * samples, exactly like a day you genuinely did not record -- so null is also what a
 * denied permission looks like, and nothing downstream may treat it as a real zero.
 */
/** What `readHealthDay` can fail to read, by the name the person knows it by. */
export type HealthPart = 'weight' | 'steps' | 'calories' | 'protein' | 'water' | 'sleep' | 'runs' | 'run distance';

/** "steps", "steps and sleep", "weight, steps and sleep" -- for saying what could not be read. */
export function describeUnreadable(parts: readonly HealthPart[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export interface HealthDay {
  weightLb: number | null;
  steps: number | null;
  sleepHours: number | null;
  calories: number | null;
  proteinG: number | null;
  waterOz: number | null;
  /** The day's running, from workouts. See `runFromWorkouts`. */
  runDistanceMi: number | null;
  runDurationSec: number | null;
  /**
   * What could not be read, because the read failed -- not because there was nothing there.
   * A failed read used to come back as no samples, which is what an empty day looks like, so a
   * blank field could mean either. Absent when everything that was asked for was read.
   */
  unreadable?: HealthPart[];
}

/** The sentence the "Check Health now" button shows: what Health returned for the day, and what
 *  it could not read. A failed read looks like an empty day, so the two are said separately. */
export function describeHealthCheck(day: HealthDay): string {
  const found = Object.entries({
    weight: day.weightLb,
    steps: day.steps,
    sleep: day.sleepHours,
    cal: day.calories,
    protein: day.proteinG,
    water: day.waterOz,
    'run mi': day.runDistanceMi,
    'run sec': day.runDurationSec,
  })
    .filter(([, v]) => v != null)
    .map(([k, v]) => `${k} ${v}`);
  const missed = day.unreadable?.length ? describeUnreadable(day.unreadable) : '';
  const parts = [
    found.length ? `Today: ${found.join(', ')}` : missed ? 'Today' : 'Today: Health returned nothing',
    missed && `${found.length ? 'Could' : 'could'} not read ${missed}`,
  ].filter(Boolean);
  return parts.join(found.length ? '. ' : ': ');
}

/** The types read. MyFitnessPal, your scale and the Watch own this data, and a second writer
 *  would create duplicate entries in Health, so water is the only type written (below). */
export const HEALTH_READ_TYPES = [
  'HKQuantityTypeIdentifierBodyMass',
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierDietaryEnergyConsumed',
  'HKQuantityTypeIdentifierDietaryProtein',
  'HKQuantityTypeIdentifierDietaryWater',
  'HKCategoryTypeIdentifierSleepAnalysis',
  // Runs. The workout carries its own distance and time, and the distance type is asked for
  // as well because newer iOS computes a workout's distance from it rather than storing it.
  'HKWorkoutTypeIdentifier',
  'HKQuantityTypeIdentifierDistanceWalkingRunning',
] as const;

/** Written only for a drink confirmed by a tap in the app. */
const HEALTH_WRITE_TYPES = ['HKQuantityTypeIdentifierDietaryWater'] as const;

/**
 * The argument for HealthKit's authorization request.
 *
 * A named struct, never a bare array -- the native side expects `{ toShare?, toRead? }`,
 * and passing an array crashed the app outright rather than throwing. Asking for `toShare`
 * without NSHealthUpdateUsageDescription (app.json) is itself a crash.
 */
export function buildAuthRequest() {
  return { toRead: HEALTH_READ_TYPES, toShare: HEALTH_WRITE_TYPES };
}

export interface QuantitySample {
  quantity: number;
  /** ISO. The window the sample covers -- needed to tell a duplicate from a second walk. */
  start: string;
  end: string;
  /** Stable identifier for the app or device that recorded it. */
  source: string;
  /** True when an Apple Watch recorded it. */
  fromWatch: boolean;
}

export interface DatedQuantitySample extends QuantitySample {
  date: string;
}

/**
 * The window a night's sleep is read from, for a given wake date.
 *
 * Not midnight-to-midnight: you fall asleep the evening *before* the day you wake, so a
 * calendar-day window would miss most of the night. Noon-to-noon captures one night and
 * attributes it to the day you woke, which is how the Health app presents it too.
 */
export function sleepWindowFor(date: string): { from: Date; to: Date } {
  const to = new Date(`${date}T12:00:00`);
  const from = new Date(to);
  from.setDate(from.getDate() - 1);
  return { from, to };
}

export interface SleepSample {
  start: string;
  end: string;
  /** True for the asleep stages; false for "in bed" and "awake". Mapped by the caller so
   *  this module stays independent of HealthKit's category value constants. */
  asleep: boolean;
}

/**
 * Cuts each sample to the window, with the share of its quantity that falls inside, as if spread evenly over
 * its duration. A query returns anything that overlaps a day, so a sample over midnight would count on both.
 */
export function clipToWindow(samples: readonly QuantitySample[], from: Date, to: Date): QuantitySample[] {
  return samples.flatMap((s) => {
    const start = Date.parse(s.start);
    const end = Date.parse(s.end);
    const inFrom = Math.max(start, from.getTime());
    const inTo = Math.min(end, to.getTime());
    // No length, or no readable one: nothing to share out.
    if (!(end > start) || (inFrom === start && inTo === end)) return s;
    // Only touching the window: nothing of it belongs to this day, which is not the same as 0.
    if (inTo <= inFrom) return [];
    return {
      ...s,
      quantity: (s.quantity * (inTo - inFrom)) / (end - start),
      start: new Date(inFrom).toISOString(),
      end: new Date(inTo).toISOString(),
    };
  });
}

/**
 * Daily total for a cumulative type (steps, dietary energy, protein, water).
 *
 * Each moment is counted once. Wearing a Watch while carrying the phone records the same walk twice,
 * and a naive sum reported 15,405 steps for a day the Health app showed as 8,206. `totalSleepHours`
 * has always applied the same idea to overlapping sleep samples; this is that idea, for counts.
 *
 * Where samples overlap, the preferred source wins the stretch they share and the other counts only
 * for the rest of its window -- its quantity shared out evenly over its duration, since nothing says
 * how it was spread. That is the idea of the Health app's own per-source priority, applied to what
 * the samples say; it is an estimate and has not been checked against the app on a device.
 *
 * Its cost is the opposite failure to the one it replaces: where the lower-priority source recorded
 * the same walk over a much wider window, the part outside the preferred sample counts as steps that
 * were never taken (a Watch's 3000 over an hour and a phone's 3200 over four hours including it total
 * 5400, not 3000). Phone and Watch step samples are normally short, so this should be rare; it is the
 * assumption that the quantity is spread evenly that makes it possible. Dropping the whole of a sample for
 * overlapping at all lost most of a long phone sample to a short Watch one inside it: 3000 steps over
 * an hour and 150 over fifteen minutes of it totalled 150, where three quarters of that hour has
 * only the phone in it. The shared-out quantity is an estimate, so the totals can be fractional;
 * the caller rounds to what the entry stores.
 *
 * The Watch wins a contested window because it is the one actually on you. Where no Watch is
 * involved the winner is whichever source sorts first by name -- arbitrary, but stable, and a total
 * that flickered between reads would be worse than one that is merely a guess.
 *
 * A reading with no duration (a meal logged at a moment) cannot be shared out, so it counts whole
 * unless a preferred sample's window strictly contains its instant. A sample whose times cannot be
 * read counts whole too. Samples that do not overlap are all kept, whatever the source: an hour the
 * Watch spent on the charger is real, and two meals logged an hour apart by two apps are two meals.
 */
export function sumQuantity(samples: readonly QuantitySample[]): number | null {
  if (samples.length === 0) return null;

  // What has already been counted, as separate stretches of time in order, so that each later sample
  // is judged against all of it and not only against the sample that happened to be first.
  let counted: { start: number; end: number }[] = [];
  let total = 0;
  for (const s of [...samples].sort(preferredFirst)) {
    const start = Date.parse(s.start);
    const end = Date.parse(s.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      total += s.quantity;
    } else if (end > start) {
      total += s.quantity * (1 - coveredMs(counted, start, end) / (end - start));
      counted = withInterval(counted, start, end);
    } else if (!counted.some((c) => start < c.end && start > c.start)) {
      total += s.quantity;
    }
  }
  return total;
}

/** How much of [start, end] the stretches in `counted` (disjoint, in order) already cover. */
function coveredMs(counted: readonly { start: number; end: number }[], start: number, end: number): number {
  let covered = 0;
  for (const c of counted) covered += Math.max(0, Math.min(end, c.end) - Math.max(start, c.start));
  return covered;
}

/** `counted` with [start, end] added, merged so the stretches stay disjoint and in order. */
function withInterval(counted: readonly { start: number; end: number }[], start: number, end: number) {
  const merged: { start: number; end: number }[] = [];
  let next = { start, end };
  for (const c of counted) {
    if (c.end < next.start) merged.push(c);
    else if (c.start > next.end) {
      merged.push(next);
      next = c;
    } else next = { start: Math.min(c.start, next.start), end: Math.max(c.end, next.end) };
  }
  merged.push(next);
  return merged;
}

/**
 * Preferred sources first, so they are the ones already counted when a later sample is judged
 * against them. Ties that remain -- one source, the same start -- are broken by the end and then
 * the quantity, so that the order samples arrive in never decides the total.
 */
const preferredFirst = (a: Windowed & { quantity?: number }, b: Windowed & { quantity?: number }) =>
  Number(b.fromWatch) - Number(a.fromWatch) ||
  a.source.localeCompare(b.source) ||
  a.start.localeCompare(b.start) ||
  a.end.localeCompare(b.end) ||
  (b.quantity ?? 0) - (a.quantity ?? 0);

/** What `withoutOverlaps` needs to know about a sample: where it sits in time and who made it. */
interface Windowed {
  start: string;
  end: string;
  source: string;
  fromWatch: boolean;
}

/**
 * The samples left once any that overlap a preferred one are dropped, whole. Which source is
 * preferred is the same as in `sumQuantity`, which shares a partly covered sample out instead;
 * that is for quantities that accumulate over a window. Here the thing is a discrete item -- a
 * run -- that cannot be divided, so it is kept or it is not.
 *
 * Its own function so that anything made of several numbers -- a run is a distance and a time
 * -- can decide once which samples are real and then add each number up, instead of deciding
 * separately per number and keeping a duplicate for one and dropping it for the other.
 */
function withoutOverlaps<T extends Windowed>(samples: readonly T[], compare: (a: T, b: T) => number = preferredFirst): T[] {
  const ordered = [...samples].sort(compare);

  const taken: { start: number; end: number }[] = [];
  const kept: T[] = [];
  for (const s of ordered) {
    const start = Date.parse(s.start);
    const end = Date.parse(s.end);
    const dated = Number.isFinite(start) && Number.isFinite(end);
    // Strict comparisons, so 8-9 and 9-10 are consecutive rather than overlapping.
    if (dated && taken.some((t) => start < t.end && end > t.start)) continue;
    if (dated) taken.push({ start, end });
    kept.push(s);
  }
  return kept;
}

const METERS_PER_MILE = 1609.344;

/**
 * A distance HealthKit reported, in miles.
 *
 * HealthKit labels what it hands back, and a workout's distance arrives in meters. The unit is
 * read rather than assumed, and one that is not recognised gives null: converting as though it
 * were meters would put a plausible-looking wrong number in the entry.
 */
export function distanceInMiles(distance: { unit: string; quantity: number } | null | undefined): number | null {
  if (!distance || !Number.isFinite(distance.quantity)) return null;
  switch (distance.unit) {
    case 'meters':
    case 'm':
      return distance.quantity / METERS_PER_MILE;
    case 'mi':
      return distance.quantity;
    default:
      return null;
  }
}

/** A duration HealthKit reported, in seconds. Read by unit, like `distanceInMiles`: a workout's
 *  time arrives labelled, and one that is not recognised is blank rather than a guess. */
export function durationInSeconds(duration: { unit: string; quantity: number } | null | undefined): number | null {
  if (!duration || !Number.isFinite(duration.quantity)) return null;
  switch (duration.unit) {
    case 's':
      return duration.quantity;
    case 'min':
      return duration.quantity * 60;
    default:
      return null;
  }
}

/** One running workout. Distance is null for a run that measured none, such as a treadmill
 *  that was never calibrated. */
export interface RunWorkout extends Windowed {
  distanceMi: number | null;
  durationSec: number | null;
  /** The distance lookup for this workout failed, as opposed to the workout having none. Only
   *  matters if the workout is one of those kept: a dropped copy's failure says nothing about the day. */
  distanceUnreadable?: boolean;
}

const isMeasured = (v: number | null): v is number => v != null && Number.isFinite(v) && v > 0;

/** Adds up `values` when every one is a real measurement, or null when any is not. Zero and below
 *  are not measurements: a workout stopped the moment it began records 0, and no run was run.
 *  All or nothing, because a sum that leaves a run out is short, not a smaller true figure. */
function sumMeasured(values: readonly (number | null)[]): number | null {
  if (values.length === 0 || !values.every(isMeasured)) return null;
  return values.reduce((total, v) => total + v, 0);
}

/**
 * Copies of one run that nothing else separates (same source, same window) are told apart by how
 * much they hold: one with a distance, then the longer, then the further. Without this the order
 * Health returned them in decided which was kept.
 */
const mostCompleteFirst = (a: RunWorkout, b: RunWorkout) =>
  preferredFirst(a, b) ||
  Number(isMeasured(b.distanceMi)) - Number(isMeasured(a.distanceMi)) ||
  (b.durationSec ?? 0) - (a.durationSec ?? 0) ||
  (b.distanceMi ?? 0) - (a.distanceMi ?? 0) ||
  // Last, so two otherwise identical copies report the same whatever order they came in: the one whose
  // distance could not be read goes first, and the day says so.
  Number(b.distanceUnreadable ?? false) - Number(a.distanceUnreadable ?? false);

/** The runs that count: those that recorded something, with a duplicate copy dropped for the preferred one. */
export function keptRuns(workouts: readonly RunWorkout[]): RunWorkout[] {
  // Runs that recorded nothing are removed first, so one cannot win the duplicate check over a real
  // copy and take it down with it. Only a recorded zero counts: null or NaN is unreadable, not empty.
  const wasRun = (w: RunWorkout) =>
    isMeasured(w.distanceMi) || isMeasured(w.durationSec) || (w.distanceMi !== 0 && w.durationSec !== 0);
  return withoutOverlaps(workouts.filter(wasRun), mostCompleteFirst);
}

/**
 * The day's running, from its running workouts.
 *
 * Every run counts, because the volume is the point -- one run per day is how the entry
 * stores it, not how a day goes. A run recorded twice (the Watch, and another app writing a
 * copy back to Health) is counted once, with the Watch preferred. Unlike steps, which are
 * shared out where two sources only partly overlap, a run is a single item and is kept or dropped.
 *
 * Distance and time are added up separately, so a run with no distance still contributes its
 * time, and the distance stays blank rather than becoming a zero-mile run. A total is given only
 * when every run has that measurement: 3 mi beside the time of two runs is half the real pace,
 * and Save would keep it. A run that recorded a zero and measured nothing (a workout stopped as it
 * began) was not a run, and is left out of both -- before duplicates are chosen, so an empty copy
 * cannot displace a real one. A run with nothing readable at all is not that: it is a run we cannot
 * see, so it blanks both totals rather than leaving them short.
 *
 * A run overlapping another at all is treated as the same run, and only the preferred one is
 * kept -- whole. Telling a copy from a second run by how much they overlap would be a guess,
 * and one runner rarely has two runs overlapping; the cost is that a genuine run overlapping
 * another by a few minutes is dropped. Whole, because mixing the Watch's time with another
 * app's distance would describe a run neither recorded: if the preferred copy has no distance,
 * the distance stays blank for you to fill.
 *
 * Rounded once, at the end, to what the rest of the app stores -- one decimal for distance,
 * as `parseNumberInput` does on save, and whole seconds -- so a day of short runs is not
 * skewed by rounding each one, and what the Log screen shows is what it saves.
 */
export function runFromWorkouts(workouts: readonly RunWorkout[]): {
  distanceMi: number | null;
  durationSec: number | null;
} {
  const kept = keptRuns(workouts);
  const distance = sumMeasured(kept.map((w) => w.distanceMi));
  const duration = sumMeasured(kept.map((w) => w.durationSec));
  return {
    distanceMi: distance === null ? null : roundMeasurement(distance),
    durationSec: duration === null ? null : Math.round(duration),
  };
}

/** Most recent sample of a discrete type (body mass), rather than a sum or average.
 *
 *  Takes only what it reads, rather than a full `DatedQuantitySample`: a discrete type has
 *  no duplicate-source problem to solve -- the latest reading is the latest reading, whether
 *  it came from a scale or a watch -- so the source and window are none of its business. */
export function latestQuantity(samples: readonly { quantity: number; date: string }[]): number | null {
  if (samples.length === 0) return null;
  return samples.reduce((latest, s) => (s.date > latest.date ? s : latest)).quantity;
}

const MS_PER_HOUR = 1000 * 60 * 60;

/**
 * Hours actually asleep, from HealthKit's sleep samples.
 *
 * Two rules do the work. "In bed" is excluded, or reading before sleep inflates the night.
 * And overlapping samples are merged rather than summed -- a Watch and a phone both
 * recording the same night is normal, and adding them would report 12 hours for 7.
 */
export function totalSleepHours(samples: readonly SleepSample[]): number | null {
  const asleep = samples
    .filter((s) => s.asleep)
    .map((s) => ({ start: Date.parse(s.start), end: Date.parse(s.end) }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .sort((a, b) => a.start - b.start);

  if (asleep.length === 0) return null;

  let total = 0;
  let { start, end } = asleep[0];
  for (const s of asleep.slice(1)) {
    if (s.start <= end) {
      // Overlapping or touching -- extend the current stretch instead of counting twice.
      end = Math.max(end, s.end);
    } else {
      total += end - start;
      ({ start, end } = s);
    }
  }
  total += end - start;

  return Math.round((total / MS_PER_HOUR) * 10) / 10;
}

/**
 * Fills blank fields of a stored entry from Health, leaving anything you entered alone.
 *
 * Health is a convenience, not an authority: if you corrected a bad scale reading or typed
 * a calorie total by hand, that value stands. Only null -- never zero -- counts as blank,
 * so "0 oz of water" remains a statement you made rather than a gap to be filled.
 */
export function mergeHealthIntoEntry(stored: DailyEntry, health: HealthDay): DailyEntry {
  const fill = (mine: number | null, theirs: number | null) => (mine != null ? mine : theirs);

  return {
    ...stored,
    weight: fill(stored.weight, health.weightLb),
    calories: fill(stored.calories, health.calories),
    protein: fill(stored.protein, health.proteinG),
    water: fill(stored.water, health.waterOz),
    sleepHours: fill(stored.sleepHours, health.sleepHours),
    steps: fill(stored.steps, health.steps),
    runDistanceMi: fill(stored.runDistanceMi, health.runDistanceMi),
    runDurationSec: fill(stored.runDurationSec, health.runDurationSec),
    // energyRating, sleepQuality, waistInches, workoutType and notes are never sourced
    // from Health -- they only ever come from you. Sleep *hours* can arrive from a watch;
    // how well you slept cannot. Likewise a run's distance and time arrive, but what you
    // called the day (workoutType) does not.
  };
}
