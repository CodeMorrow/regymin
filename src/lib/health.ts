import type { DailyEntry } from '@/db/schema';

/**
 * A day's worth of values read from Apple Health, already aggregated.
 *
 * Null means "Health had nothing for this day", which is deliberately distinct from zero.
 * iOS never reports whether *read* permission was denied -- a refused type returns no
 * samples, exactly like a day you genuinely did not record -- so null is also what a
 * denied permission looks like, and nothing downstream may treat it as a real zero.
 */
export interface HealthDay {
  weightLb: number | null;
  steps: number | null;
  sleepHours: number | null;
  calories: number | null;
  proteinG: number | null;
  waterOz: number | null;
}

/** The types read. Read-only by design: MyFitnessPal, your scale and the Watch own this
 *  data, and a second writer would create duplicate entries in Health. */
export const HEALTH_READ_TYPES = [
  'HKQuantityTypeIdentifierBodyMass',
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierDietaryEnergyConsumed',
  'HKQuantityTypeIdentifierDietaryProtein',
  'HKQuantityTypeIdentifierDietaryWater',
  'HKCategoryTypeIdentifierSleepAnalysis',
] as const;

/**
 * The argument for HealthKit's authorization request.
 *
 * A named struct, never a bare array -- the native side expects `{ toShare?, toRead? }`,
 * and passing an array crashed the app outright rather than throwing. `toShare` is omitted
 * because we never write, and asking for share access without NSHealthUpdateUsageDescription
 * is itself a crash.
 */
export function buildAuthRequest() {
  return { toRead: HEALTH_READ_TYPES };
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
 * Daily total for a cumulative type (steps, dietary energy, protein, water).
 *
 * Overlapping samples from different sources are counted once, not added. Wearing a Watch
 * while carrying the phone records the same walk twice, and a naive sum reported 15,405
 * steps for a day the Health app showed as 8,206. `totalSleepHours` has always applied the
 * same rule to overlapping sleep samples; this is that rule, for counts.
 *
 * The Watch wins a contested window because it is the one actually on you. Where no Watch
 * is involved the winner is whichever source sorts first by name -- arbitrary, but stable,
 * and a total that flickered between reads would be worse than one that is merely a guess.
 *
 * Non-overlapping samples are all kept, whatever the source: an hour the Watch spent on the
 * charger is real, and two meals logged an hour apart by two apps are two meals.
 */
export function sumQuantity(samples: readonly QuantitySample[]): number | null {
  if (samples.length === 0) return null;

  const ordered = [...samples].sort(
    (a, b) =>
      // Preferred sources first, so they are the ones already accepted when a duplicate
      // is tested against them.
      Number(b.fromWatch) - Number(a.fromWatch) || a.source.localeCompare(b.source) || a.start.localeCompare(b.start)
  );

  const taken: { start: number; end: number }[] = [];
  let total = 0;
  for (const s of ordered) {
    const start = Date.parse(s.start);
    const end = Date.parse(s.end);
    const dated = Number.isFinite(start) && Number.isFinite(end);
    // Strict comparisons, so 8-9 and 9-10 are consecutive rather than overlapping.
    if (dated && taken.some((t) => start < t.end && end > t.start)) continue;
    if (dated) taken.push({ start, end });
    total += s.quantity;
  }
  return total;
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
    // energyRating, sleepQuality, waistInches, workoutType and notes are never sourced
    // from Health -- they only ever come from you. Sleep *hours* can arrive from a watch;
    // how well you slept cannot.
  };
}
