import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

import {
  latestQuantity,
  mergeHealthIntoEntry,
  sumQuantity,
  totalSleepHours,
  type HealthDay,
  type SleepSample,
} from '@/lib/health';

export { mergeHealthIntoEntry };
export type { HealthDay };

/** The types read. Read-only by design: MyFitnessPal, your scale and the Watch own this
 *  data, and a second writer would create duplicate entries in Health. */
const READ_TYPES = [
  'HKQuantityTypeIdentifierBodyMass',
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierDietaryEnergyConsumed',
  'HKQuantityTypeIdentifierDietaryProtein',
  'HKQuantityTypeIdentifierDietaryWater',
  'HKCategoryTypeIdentifierSleepAnalysis',
] as const;

/** Sleep stages that count as actually asleep. HealthKit also records "in bed" and
 *  "awake", which must not be counted -- see totalSleepHours. */
const ASLEEP_VALUES = new Set(['asleepUnspecified', 'asleepCore', 'asleepDeep', 'asleepREM']);

/**
 * Loaded lazily and defensively.
 *
 * HealthKit is a native module, so it is absent in Expo Go, on Android and on web. Every
 * entry point below feature-detects, which keeps the whole app working exactly as before
 * wherever Health isn't available -- including the Expo Go dev loop.
 */
type HealthKitModule = typeof import('@kingstinct/react-native-healthkit');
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
 * Prompts for read access.
 *
 * The boolean means "the prompt completed", NOT "you granted access". iOS deliberately
 * never reveals whether a *read* permission was denied -- a refused type simply returns no
 * samples. Nothing may present this as "connected".
 */
export async function requestHealthAccess(): Promise<boolean> {
  const hk = loadModule();
  if (!hk) return false;
  try {
    await hk.requestAuthorization(READ_TYPES as unknown as Parameters<typeof hk.requestAuthorization>[0]);
    return true;
  } catch (error) {
    console.error('HealthKit authorization failed:', error);
    return false;
  }
}

/** Local midnight-to-midnight bounds for a YYYY-MM-DD date. */
function dayBounds(date: string): { from: Date; to: Date } {
  const from = new Date(`${date}T00:00:00`);
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  return { from, to };
}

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
  };

  const hk = loadModule();
  if (!hk || !isHealthAvailable()) return empty;

  const { from, to } = dayBounds(date);
  const filter = { filter: { startDate: from, endDate: to } };

  const quantity = async (identifier: string, unit: string) => {
    try {
      const samples = await hk.queryQuantitySamples(identifier as never, { ...filter, unit } as never);
      return samples.map((s) => ({ quantity: s.quantity, date: new Date(s.endDate).toISOString() }));
    } catch {
      return [];
    }
  };

  const [weight, steps, energy, protein, water, sleep] = await Promise.all([
    quantity('HKQuantityTypeIdentifierBodyMass', 'lb'),
    quantity('HKQuantityTypeIdentifierStepCount', 'count'),
    quantity('HKQuantityTypeIdentifierDietaryEnergyConsumed', 'kcal'),
    quantity('HKQuantityTypeIdentifierDietaryProtein', 'g'),
    quantity('HKQuantityTypeIdentifierDietaryWater', 'fl_oz_us'),
    (async (): Promise<SleepSample[]> => {
      try {
        const samples = await hk.queryCategorySamples('HKCategoryTypeIdentifierSleepAnalysis' as never, filter as never);
        return samples.map((s) => ({
          start: new Date(s.startDate).toISOString(),
          end: new Date(s.endDate).toISOString(),
          asleep: ASLEEP_VALUES.has(String((s as { categoryValue?: unknown }).categoryValue)),
        }));
      } catch {
        return [];
      }
    })(),
  ]);

  return {
    weightLb: latestQuantity(weight),
    steps: sumQuantity(steps),
    calories: sumQuantity(energy),
    proteinG: sumQuantity(protein),
    waterOz: sumQuantity(water),
    sleepHours: totalSleepHours(sleep),
  };
}
