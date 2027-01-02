import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

import { takeFault } from '@/dev/faults';
import { roundMeasurement } from '@/lib/calculations';
import {
  buildAuthRequest,
  distanceInMiles,
  durationInSeconds,
  keptRuns,
  latestQuantity,
  runFromWorkouts,
  sleepWindowFor,
  mergeHealthIntoEntry,
  clipToWindow,
  sumQuantity,
  totalSleepHours,
  type HealthDay,
  type HealthPart,
  type RunWorkout,
  type SleepSample,
} from '@/lib/health';

export { mergeHealthIntoEntry };
export type { HealthDay };

/**
 * Sleep stages that count as actually asleep, as HealthKit's numeric category values:
 * 1 asleepUnspecified, 3 asleepCore, 4 asleepDeep, 5 asleepREM.
 *
 * Numbers, not names. These arrive as integers, and comparing them against strings --
 * which is what this did originally -- silently classified every sample as not-asleep, so
 * sleep always read as null. Excluded on purpose: 0 in bed and 2 awake.
 */
const ASLEEP_VALUES = new Set([1, 3, 4, 5]);

/** HKAuthorizationRequestStatus.shouldRequest: some type we read has not been asked about yet. */
const SHOULD_REQUEST = 1;

/** HKWorkoutActivityType.running -- a number, as the sleep stages are. Treadmill and outdoor
 *  runs are both this type; walks, hikes and lifts are other values and are not runs. */
const RUNNING_ACTIVITY = 37;

/**
 * Loaded lazily and defensively.
 *
 * HealthKit is a native module, so it is absent in Expo Go, on Android and on web. Every
 * entry point below feature-detects, which keeps the whole app working exactly as before
 * wherever Health isn't available -- including the Expo Go dev loop.
 */
type HealthKitModule = typeof import('@kingstinct/react-native-healthkit');
type QuantityTypeIdentifier = Parameters<HealthKitModule['queryQuantitySamples']>[0];
let cached: HealthKitModule | null | undefined;

function loadModule(): HealthKitModule | null {
  if (cached !== undefined) return cached;

  // Checked before requiring, not by catching. The module resolves fine in Expo Go and
  // then throws from a property getter when its native side is missing ("Failed to get
  // NitroModules"), which escapes a try/catch around the require and surfaces as a render
  // error. Detecting the environment first means the module is never touched there.
  if (Platform.OS !== 'ios' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    cached = null;
    return cached;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('@kingstinct/react-native-healthkit') as HealthKitModule;
  } catch {
    // Any other build without the native module compiled in.
    cached = null;
  }
  return cached;
}

/** True when this device can actually serve Health data. */
export function isHealthAvailable(): boolean {
  const hk = loadModule();
  if (!hk) return false;
  try {
    return hk.isHealthDataAvailable();
  } catch {
    return false;
  }
}

/**
 * Prompts for access: the reads, and writing water.
 *
 * The boolean means "the prompt completed", NOT "you granted access". iOS deliberately
 * never reveals whether a *read* permission was denied -- a refused type simply returns no
 * samples. Nothing may present this as "connected".
 */
export async function requestHealthAccess(): Promise<boolean> {
  const hk = loadModule();
  if (!hk) return false;
  try {
    await hk.requestAuthorization(buildAuthRequest());
    return true;
  } catch (error) {
    console.error('HealthKit authorization failed:', error);
    return false;
  }
}

/** A HealthKit quantity sample as `sumQuantity` and `latestQuantity` read it. */
function toSample(s: Awaited<ReturnType<HealthKitModule['queryQuantitySamples']>>[number]) {
  return {
    quantity: s.quantity,
    date: new Date(s.endDate).toISOString(),
    // The window and the source are what let sumQuantity tell a duplicate apart from a
    // second walk. Without them a Watch and a phone recording the same steps are added.
    start: new Date(s.startDate).toISOString(),
    end: new Date(s.endDate).toISOString(),
    source: s.sourceRevision?.source?.bundleIdentifier ?? 'unknown',
    // productType is "Watch6,1" and the like. Checked by prefix rather than by name,
    // which is user-editable and localised.
    fromWatch: (s.sourceRevision?.productType ?? '').startsWith('Watch'),
  };
}

/** Local midnight-to-midnight bounds for a YYYY-MM-DD date. */
function dayBounds(date: string): { from: Date; to: Date } {
  const from = new Date(`${date}T00:00:00`);
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  return { from, to };
}

/** What can fail to be read, in the order it is reported. */
const READ_ORDER: HealthPart[] = ['weight', 'steps', 'calories', 'protein', 'water', 'sleep', 'runs', 'run distance'];

let accessCheck: Promise<boolean> | null = null;

/**
 * Asks for access if iOS has a type it has not been asked about, once per run of the app.
 *
 * Needed because the prompt otherwise appears only when the Settings switch is turned on. Sync
 * that was turned on before a type was added to what is read would never be asked for it, and
 * iOS answers a type it was never allowed to read with no samples -- exactly what a day with
 * nothing recorded looks like. iOS shows the sheet only for the types still undecided, and the
 * status check keeps this from asking at all when there is nothing new.
 *
 * One shared promise, not a flag: the sheet taking focus away and handing it back is when the
 * Log screen reloads, and a second read that started before the answer was in would read empty
 * and then replace the first. Every read waits for the same sheet.
 *
 * Resolves to whether the check completed. A failure is logged and the read goes on, but the
 * caller must not call what comes back blank "empty": the types may simply never have been
 * allowed. A failed check is not remembered, so the next read asks again.
 */
function ensureAccess(hk: HealthKitModule): Promise<boolean> {
  if (accessCheck) return accessCheck;
  const check = (async () => {
    try {
      const status = await hk.getRequestStatusForAuthorization(buildAuthRequest());
      if ((status as number) === SHOULD_REQUEST) await hk.requestAuthorization(buildAuthRequest());
      return true;
    } catch (error) {
      console.error('HealthKit access check failed:', error);
      return false;
    }
  })();
  accessCheck = check;
  // After it is stored: a call that throws before its first await fails before there is anything to clear.
  void check.then((ok) => {
    if (!ok && accessCheck === check) accessCheck = null;
  });
  return check;
}

const whole = (n: number | null) => (n === null ? null : Math.round(n));
const tenths = (n: number | null) => (n === null ? null : roundMeasurement(n));

/**
 * Reads one day's values from Health.
 *
 * Every field independently resolves to null when unavailable, so a single denied or
 * empty type never takes the rest of the day down with it.
 */
export async function readHealthDay(date: string): Promise<HealthDay> {
  const empty: HealthDay = {
    weightLb: null,
    steps: null,
    sleepHours: null,
    calories: null,
    proteinG: null,
    waterOz: null,
    runDistanceMi: null,
    runDurationSec: null,
  };

  const hk = loadModule();
  // Asked only with sync on, so Health not being there is a failure to read, not a day with nothing in it.
  if (!hk || !isHealthAvailable()) return { ...empty, unreadable: [...READ_ORDER] };
  // The developer menu: Health that answers with nothing, which is how a refused permission looks. After the
  // test above, so it is only used up on a device that could have answered.
  if (takeFault('health-empty')) return empty;

  const accessChecked = await ensureAccess(hk);

  // What failed, as opposed to what came back empty. Kept as a set and reported in the order
  // below, since the reads finish in any order.
  const failed = new Set<HealthPart>();

  const { from, to } = dayBounds(date);
  // The date range nests under `filter.date`, and `limit` is required -- a non-positive
  // value means "all samples". Both were wrong before and hidden by a cast.
  const options = { filter: { date: { startDate: from, endDate: to } }, limit: -1 } as const;

  const quantity = async (part: HealthPart, identifier: QuantityTypeIdentifier, unit: string) => {
    try {
      const samples = await hk.queryQuantitySamples(identifier, { ...options, unit });
      return samples.map(toSample);
    } catch {
      failed.add(part);
      return [];
    }
  };

  const runs = async (): Promise<RunWorkout[]> => {
    try {
      const workouts = await hk.queryWorkoutSamples({
        // Strict start, so a run is the day it began on. Without it HealthKit returns anything
        // that overlaps the day, and a run across midnight would be added to both.
        filter: {
          workoutActivityType: RUNNING_ACTIVITY,
          date: { ...options.filter.date, strictStartDate: true },
        },
        limit: -1,
      });
      const found = await Promise.all(
        workouts.map(async (w): Promise<RunWorkout | null> => {
          try {
            // The workout's own total first. Newer iOS no longer stores one and derives it from
            // the distance samples instead, so when it is missing, unusable or zero the workout
            // is asked -- zero being what a workout reports when it kept no total.
            let distanceUnreadable = false;
            let distanceMi = distanceInMiles(w.totalDistance);
            if (distanceMi === null || distanceMi <= 0) {
              try {
                const stat = await w.getStatistic('HKQuantityTypeIdentifierDistanceWalkingRunning', 'mi');
                distanceMi = distanceInMiles(stat?.sumQuantity);
              } catch {
                // A run whose distance cannot be read still happened, and still has a time.
                distanceMi = null;
                distanceUnreadable = true;
              }
            }
            return {
              distanceMi,
              durationSec: durationInSeconds(w.duration),
              start: new Date(w.startDate).toISOString(),
              end: new Date(w.endDate).toISOString(),
              source: w.sourceRevision?.source?.bundleIdentifier ?? 'unknown',
              fromWatch: (w.sourceRevision?.productType ?? '').startsWith('Watch'),
              distanceUnreadable,
            };
          } catch {
            // One workout that cannot be read or dated is left out; it does not take the rest of
            // the day's runs with it.
            failed.add('runs');
            return null;
          }
        })
      );
      return found.filter((r): r is RunWorkout => r !== null);
    } catch {
      failed.add('runs');
      return [];
    }
  };

  const [weight, steps, energy, protein, water, sleep, running] = await Promise.all([
    quantity('weight', 'HKQuantityTypeIdentifierBodyMass', 'lb'),
    quantity('steps', 'HKQuantityTypeIdentifierStepCount', 'count'),
    quantity('calories', 'HKQuantityTypeIdentifierDietaryEnergyConsumed', 'kcal'),
    quantity('protein', 'HKQuantityTypeIdentifierDietaryProtein', 'g'),
    quantity('water', 'HKQuantityTypeIdentifierDietaryWater', 'fl_oz_us'),
    (async (): Promise<SleepSample[]> => {
      try {
        const night = sleepWindowFor(date);
        const samples = await hk.queryCategorySamples('HKCategoryTypeIdentifierSleepAnalysis', {
          filter: { date: { startDate: night.from, endDate: night.to } },
          limit: -1,
        });
        return samples.map((s) => ({
          start: new Date(s.startDate).toISOString(),
          end: new Date(s.endDate).toISOString(),
          asleep: ASLEEP_VALUES.has(Number(s.value)),
        }));
      } catch {
        failed.add('sleep');
        return [];
      }
    })(),
    runs(),
  ]);

  // After a check that failed, nothing blank can be told from a type iOS was never allowed to read.
  if (!accessChecked) {
    const blank: [HealthPart, unknown[]][] = [
      ['weight', weight], ['steps', steps], ['calories', energy], ['protein', protein],
      ['water', water], ['sleep', sleep], ['runs', running],
    ];
    for (const [part, samples] of blank) if (samples.length === 0) failed.add(part);
  }

  // A total that leaves a run out is short rather than blank -- and Save would keep it, since Health
  // only fills blanks. So it is blank, and the note says why. (A kept run whose distance could not be
  // read already has none, which blanks the distance total without anything more here.)
  // Only a run that is kept can make the day's distance unreadable: a duplicate copy that was dropped
  // for the preferred one took its failed lookup with it.
  if (keptRuns(running).some((w) => w.distanceUnreadable)) failed.add('run distance');
  const run = runFromWorkouts(running);
  if (failed.has('runs')) {
    run.distanceMi = null;
    run.durationSec = null;
  }
  const unreadable = READ_ORDER.filter((p) => failed.has(p));

  return {
    weightLb: tenths(latestQuantity(weight)),
    // As the entry stores them -- whole steps, calories and grams, water to a tenth -- so what the
    // Log screen shows is what Save writes. Totals are fractional once samples are shared out.
    steps: whole(sumQuantity(clipToWindow(steps, from, to))),
    calories: whole(sumQuantity(energy)),
    proteinG: whole(sumQuantity(protein)),
    waterOz: tenths(sumQuantity(water)),
    sleepHours: totalSleepHours(sleep),
    runDistanceMi: run.distanceMi,
    runDurationSec: run.durationSec,
    ...(unreadable.length > 0 && { unreadable }),
  };
}

const WATER = 'HKQuantityTypeIdentifierDietaryWater';

/** A day's water in Health, to a tenth; null for none. Throws when it cannot be read. */
export async function readWaterOz(date: string): Promise<number | null> {
  const hk = loadModule();
  if (!hk) throw new Error('Health is not available');
  const accessChecked = await ensureAccess(hk);
  const { from, to } = dayBounds(date);
  const samples = await hk.queryQuantitySamples(WATER, {
    filter: { date: { startDate: from, endDate: to } },
    limit: -1,
    unit: 'fl_oz_us',
  });
  // After a check that failed, nothing cannot be told from a type iOS was never allowed to read.
  if (!accessChecked && samples.length === 0) throw new Error('Health access could not be checked');
  return tenths(sumQuantity(samples.map(toSample)));
}

/** Writes one drink and returns its id, for undo. Throws when Health does not take it. */
export async function saveWater(oz: number, at: Date): Promise<string> {
  const hk = loadModule();
  if (!hk) throw new Error('Health is not available');
  await ensureAccess(hk);
  const saved = await hk.saveQuantitySample(WATER, 'fl_oz_us', oz, at, at);
  if (!saved) throw new Error('Health did not save the sample');
  return saved.uuid;
}

/** Removes a drink this app wrote. HealthKit lets an app delete only its own samples. */
export async function deleteWater(uuid: string): Promise<void> {
  const hk = loadModule();
  if (!hk) throw new Error('Health is not available');
  if ((await hk.deleteObjects(WATER, { uuid })) < 1) throw new Error('Health deleted nothing');
}
