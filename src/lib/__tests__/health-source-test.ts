import { buildAuthRequest } from '@/lib/health';

/**
 * The HealthKit boundary.
 *
 * `health.ts` has the arithmetic and its own tests. What this covers is the part those tests
 * cannot: that the native module is never touched where it does not exist (Expo Go, Android,
 * web -- where touching it is a render error, not a caught exception), and that what comes
 * back from HealthKit is asked for and translated correctly before it reaches that arithmetic.
 *
 * `health-source` caches the module in a closure, so every test loads a fresh copy.
 */

type Sample = Record<string, unknown>;

interface FakeHealthKit {
  isHealthDataAvailable: jest.Mock;
  requestAuthorization: jest.Mock;
  queryQuantitySamples: jest.Mock;
  queryCategorySamples: jest.Mock;
  queryWorkoutSamples: jest.Mock;
  getRequestStatusForAuthorization: jest.Mock;
  saveQuantitySample: jest.Mock;
  deleteObjects: jest.Mock;
}

function fakeHealthKit(overrides: Partial<FakeHealthKit> = {}): FakeHealthKit {
  return {
    isHealthDataAvailable: jest.fn(() => true),
    requestAuthorization: jest.fn(async () => true),
    queryQuantitySamples: jest.fn(async () => []),
    queryCategorySamples: jest.fn(async () => []),
    queryWorkoutSamples: jest.fn(async () => []),
    // 2 is HKAuthorizationRequestStatus.unnecessary: already asked about every type.
    getRequestStatusForAuthorization: jest.fn(async () => 2),
    saveQuantitySample: jest.fn(async () => ({ uuid: 'drink-1' })),
    deleteObjects: jest.fn(async () => 1),
    ...overrides,
  };
}

interface LoadOptions {
  os?: string;
  environment?: string;
  /** What `require('@kingstinct/react-native-healthkit')` yields; a function to throw. */
  healthKit?: FakeHealthKit | (() => never);
}

function load({ os = 'ios', environment = 'standalone', healthKit = fakeHealthKit() }: LoadOptions = {}) {
  jest.resetModules();
  const required = jest.fn();
  const platform = { OS: os };

  jest.doMock('expo-constants', () => ({
    __esModule: true,
    default: { executionEnvironment: environment },
    ExecutionEnvironment: { StoreClient: 'storeClient', Standalone: 'standalone', Bare: 'bare' },
  }));
  jest.doMock('react-native', () => ({ Platform: platform }));
  jest.doMock('@kingstinct/react-native-healthkit', () => {
    required();
    if (typeof healthKit === 'function') return healthKit();
    return healthKit;
  });

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const source = require('@/lib/health-source') as typeof import('@/lib/health-source');
  return { source, required, healthKit, platform };
}

const quantity = (overrides: Sample = {}): Sample => ({
  quantity: 1,
  startDate: new Date('2026-03-10T08:00:00'),
  endDate: new Date('2026-03-10T09:00:00'),
  sourceRevision: { source: { bundleIdentifier: 'com.apple.health' }, productType: 'iPhone15,2' },
  ...overrides,
});

const sleep = (value: number, start: string, end: string): Sample => ({
  value,
  startDate: new Date(start),
  endDate: new Date(end),
});

/** Answers a quantity query by identifier, so one fake serves all five types. */
function quantitiesBy(byIdentifier: Record<string, Sample[] | Error>) {
  return jest.fn(async (identifier: string) => {
    const result = byIdentifier[identifier] ?? [];
    if (result instanceof Error) throw result;
    return result;
  });
}

const BODY_MASS = 'HKQuantityTypeIdentifierBodyMass';
const STEPS = 'HKQuantityTypeIdentifierStepCount';
const ENERGY = 'HKQuantityTypeIdentifierDietaryEnergyConsumed';
const PROTEIN = 'HKQuantityTypeIdentifierDietaryProtein';
const WATER = 'HKQuantityTypeIdentifierDietaryWater';

const ALL_PARTS = ['weight', 'steps', 'calories', 'protein', 'water', 'sleep', 'runs', 'run distance'];

const NOTHING = {
  weightLb: null,
  steps: null,
  sleepHours: null,
  calories: null,
  proteinG: null,
  waterOz: null,
  runDistanceMi: null,
  runDurationSec: null,
};

/** HKWorkoutActivityType.running. A number for the same reason sleep stages are. */
const RUNNING = 37;

/** An Apple Watch run: 5 km in 27 minutes, by default. HealthKit hands back its distance in
 *  meters and its time in seconds, each labelled. */
const workout = (overrides: Sample = {}): Sample => ({
  workoutActivityType: RUNNING,
  startDate: new Date('2026-03-10T07:00:00'),
  endDate: new Date('2026-03-10T07:27:00'),
  duration: { unit: 's', quantity: 1620 },
  totalDistance: { unit: 'meters', quantity: 5000 },
  sourceRevision: { source: { bundleIdentifier: 'com.apple.health' }, productType: 'Watch6,1' },
  getStatistic: jest.fn(async () => undefined),
  ...overrides,
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('isHealthAvailable', () => {
  it('is true on an iOS build where Health reports available', () => {
    expect(load().source.isHealthAvailable()).toBe(true);
  });

  it('is false on Android, without loading the module at all', () => {
    const { source, required } = load({ os: 'android' });

    expect(source.isHealthAvailable()).toBe(false);
    expect(required).not.toHaveBeenCalled();
  });

  it('is false on web, without loading the module at all', () => {
    const { source, required } = load({ os: 'web' });

    expect(source.isHealthAvailable()).toBe(false);
    expect(required).not.toHaveBeenCalled();
  });

  it('is false in Expo Go, without loading the module at all', () => {
    // The module resolves there and then throws from a getter, which no try/catch around the
    // require can catch. The environment has to be ruled out before the require happens.
    const { source, required } = load({ environment: 'storeClient' });

    expect(source.isHealthAvailable()).toBe(false);
    expect(required).not.toHaveBeenCalled();
  });

  it('is false when the build has no native module compiled in', () => {
    const { source } = load({
      healthKit: () => {
        throw new Error('Cannot find native module');
      },
    });

    expect(source.isHealthAvailable()).toBe(false);
  });

  it('is false when Health says this device cannot serve data', () => {
    const { source } = load({ healthKit: fakeHealthKit({ isHealthDataAvailable: jest.fn(() => false) }) });

    expect(source.isHealthAvailable()).toBe(false);
  });

  it('is false, not a crash, when asking Health throws', () => {
    const { source } = load({
      healthKit: fakeHealthKit({
        isHealthDataAvailable: jest.fn(() => {
          throw new Error('native');
        }),
      }),
    });

    expect(source.isHealthAvailable()).toBe(false);
  });

  it('decides once whether the module is there, and keeps that answer', () => {
    // Re-deciding on every call would re-run the environment check on each render.
    const { source, platform } = load({ os: 'android' });

    expect(source.isHealthAvailable()).toBe(false);
    platform.OS = 'ios';
    expect(source.isHealthAvailable()).toBe(false);
  });
});

describe('requestHealthAccess', () => {
  it('asks for exactly the read access the app declares', async () => {
    const { source, healthKit } = load();

    expect(await source.requestHealthAccess()).toBe(true);
    expect((healthKit as FakeHealthKit).requestAuthorization).toHaveBeenCalledWith(buildAuthRequest());
  });

  it('does nothing where Health is not there', async () => {
    const { source, required } = load({ os: 'android' });

    expect(await source.requestHealthAccess()).toBe(false);
    expect(required).not.toHaveBeenCalled();
  });

  it('reports a failed prompt as false rather than throwing', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { source } = load({
      healthKit: fakeHealthKit({ requestAuthorization: jest.fn().mockRejectedValue(new Error('denied')) }),
    });

    expect(await source.requestHealthAccess()).toBe(false);
  });
});

describe('readHealthDay', () => {
  it('returns a day of nulls, not zeros, where Health is not there', async () => {
    const { source, required } = load({ os: 'android' });

    // Asked only with sync on, so "not there" is a failure to read, not an empty day.
    expect(await source.readHealthDay('2026-03-10')).toEqual({ ...NOTHING, unreadable: ALL_PARTS });
    expect(required).not.toHaveBeenCalled();
  });

  it('returns a day of nulls when the device reports Health unavailable, and says nothing could be read', async () => {
    const healthKit = fakeHealthKit({ isHealthDataAvailable: jest.fn(() => false) });
    const { source } = load({ healthKit });

    expect(await source.readHealthDay('2026-03-10')).toEqual({ ...NOTHING, unreadable: ALL_PARTS });
    expect(healthKit.queryQuantitySamples).not.toHaveBeenCalled();
  });

  it('returns nulls, not zeros, for a day with no samples', async () => {
    expect(await load().source.readHealthDay('2026-03-10')).toEqual(NOTHING);
  });

  it('asks for each type in the unit the app stores it in', async () => {
    const healthKit = fakeHealthKit();
    await load({ healthKit }).source.readHealthDay('2026-03-10');

    const units = Object.fromEntries(
      healthKit.queryQuantitySamples.mock.calls.map(([identifier, options]) => [identifier, options.unit])
    );
    expect(units).toEqual({
      [BODY_MASS]: 'lb',
      [STEPS]: 'count',
      [ENERGY]: 'kcal',
      [PROTEIN]: 'g',
      [WATER]: 'fl_oz_us',
    });
  });

  it('reads quantities across the local calendar day, with no sample limit', async () => {
    const healthKit = fakeHealthKit();
    await load({ healthKit }).source.readHealthDay('2026-03-10');

    for (const [, options] of healthKit.queryQuantitySamples.mock.calls) {
      expect(options.filter.date.startDate).toEqual(new Date('2026-03-10T00:00:00'));
      expect(options.filter.date.endDate).toEqual(new Date('2026-03-11T00:00:00'));
      // A non-positive limit means "all samples"; a positive one would silently truncate.
      expect(options.limit).toBeLessThanOrEqual(0);
    }
  });

  it('reads sleep across the night before, noon to noon', async () => {
    const healthKit = fakeHealthKit();
    await load({ healthKit }).source.readHealthDay('2026-03-10');

    const [identifier, options] = healthKit.queryCategorySamples.mock.calls[0];
    expect(identifier).toBe('HKCategoryTypeIdentifierSleepAnalysis');
    expect(options.filter.date.startDate).toEqual(new Date('2026-03-09T12:00:00'));
    expect(options.filter.date.endDate).toEqual(new Date('2026-03-10T12:00:00'));
    expect(options.limit).toBeLessThanOrEqual(0);
  });

  it('rounds the weight to a tenth, as the entry stores it, so what is shown is what is saved', async () => {
    // A kilogram reading converted to pounds is a long decimal; the Log field would show it raw and
    // Save would round it to a tenth.
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({ [BODY_MASS]: [quantity({ quantity: 227.64281234 })] }),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).weightLb).toBe(227.6);
  });

  it('takes the most recent weight, not a sum or an average', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [BODY_MASS]: [
          quantity({ quantity: 201.4, endDate: new Date('2026-03-10T07:00:00') }),
          quantity({ quantity: 200.2, endDate: new Date('2026-03-10T21:00:00') }),
          quantity({ quantity: 202.0, endDate: new Date('2026-03-10T12:00:00') }),
        ],
      }),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).weightLb).toBe(200.2);
  });

  it('adds up steps taken in separate hours', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [
          quantity({ quantity: 1200, startDate: new Date('2026-03-10T08:00:00'), endDate: new Date('2026-03-10T09:00:00') }),
          quantity({ quantity: 800, startDate: new Date('2026-03-10T09:00:00'), endDate: new Date('2026-03-10T10:00:00') }),
        ],
      }),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).steps).toBe(2000);
  });

  it('counts a walk once when a Watch and a phone both recorded it', async () => {
    // The bug this guards: 15,405 steps reported for a day Health showed as 8,206. It only
    // works if the window, the source and the Watch flag all survive the translation.
    const window = {
      startDate: new Date('2026-03-10T08:00:00'),
      endDate: new Date('2026-03-10T09:00:00'),
    };
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [
          quantity({
            ...window,
            quantity: 900,
            sourceRevision: { source: { bundleIdentifier: 'com.apple.health.phone' }, productType: 'iPhone15,2' },
          }),
          quantity({
            ...window,
            quantity: 1000,
            sourceRevision: { source: { bundleIdentifier: 'com.apple.health.watch' }, productType: 'Watch6,1' },
          }),
        ],
      }),
    });

    // The Watch wins the contested hour, because it is the one on the wrist.
    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).steps).toBe(1000);
  });

  it('counts the part of a phone sample a Watch sample only partly covers, as a whole number of steps', async () => {
    // 1001 over the hour from the phone, 150 from the Watch for the middle quarter: the phone adds
    // three quarters of 1001 = 750.75, so the day is 900.75 -- and the Log screen stores whole steps.
    const watch = { source: { bundleIdentifier: 'com.apple.health.watch' }, productType: 'Watch6,1' };
    const phone = { source: { bundleIdentifier: 'com.apple.health.phone' }, productType: 'iPhone15,2' };
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [
          quantity({
            startDate: new Date('2026-03-10T08:00:00'),
            endDate: new Date('2026-03-10T09:00:00'),
            quantity: 1001,
            sourceRevision: phone,
          }),
          quantity({
            startDate: new Date('2026-03-10T08:30:00'),
            endDate: new Date('2026-03-10T08:45:00'),
            quantity: 150,
            sourceRevision: watch,
          }),
        ],
      }),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).steps).toBe(901);
  });

  it.each([
    ['2026-03-09', 300],
    ['2026-03-10', 100],
  ])('shares a step sample spanning midnight between the days, not whole to each (%s)', async (date, steps) => {
    // Three quarters of an hour before midnight, a quarter after.
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [quantity({ quantity: 400, startDate: new Date('2026-03-09T23:15:00'), endDate: new Date('2026-03-10T00:15:00') })],
      }),
    });

    expect((await load({ healthKit }).source.readHealthDay(date)).steps).toBe(steps);
  });

  it('sets a Watch against a phone on the earlier day by the cut window', async () => {
    const watch = { source: { bundleIdentifier: 'com.apple.health.watch' }, productType: 'Watch6,1' };
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [
          quantity({ quantity: 400, startDate: new Date('2026-03-09T23:00:00'), endDate: new Date('2026-03-10T01:00:00') }),
          quantity({ quantity: 50, startDate: new Date('2026-03-09T23:30:00'), endDate: new Date('2026-03-10T00:00:00'), sourceRevision: watch }),
        ],
      }),
    });

    // The phone's 200 before midnight, half of it under the Watch's 50.
    expect((await load({ healthKit }).source.readHealthDay('2026-03-09')).steps).toBe(150);
  });

  it('is blank, not zero, when the only sample just touches the day', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [quantity({ quantity: 400, startDate: new Date('2026-03-09T23:00:00'), endDate: new Date('2026-03-10T00:00:00') })],
      }),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).steps).toBeNull();
  });

  it('shares it before setting a Watch against a phone, and leaves a sample with no length alone', async () => {
    const watch = { source: { bundleIdentifier: 'com.apple.health.watch' }, productType: 'Watch6,1' };
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [
          quantity({ quantity: 400, startDate: new Date('2026-03-09T23:00:00'), endDate: new Date('2026-03-10T01:00:00') }),
          quantity({ quantity: 50, startDate: new Date('2026-03-10T00:00:00'), endDate: new Date('2026-03-10T00:30:00'), sourceRevision: watch }),
          quantity({ quantity: 7, startDate: new Date('2026-03-10T12:00:00'), endDate: new Date('2026-03-10T12:00:00') }),
        ],
      }),
    });

    // The phone's 200 after midnight, half of it under the Watch's 50, and the 7.
    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).steps).toBe(157);
  });

  it('hands over whole calories, protein and steps, and water to the tenth, as the entry stores them', async () => {
    // What the Log screen shows is what Save writes: parseIntInput for the first three, one decimal
    // for water. A fractional figure from Health would be shown as one number and saved as another.
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [quantity({ quantity: 4000.6 })],
        [ENERGY]: [quantity({ quantity: 2345.67 })],
        [PROTEIN]: [quantity({ quantity: 181.5 })],
        [WATER]: [quantity({ quantity: 64.26 })],
      }),
    });

    expect(await load({ healthKit }).source.readHealthDay('2026-03-10')).toMatchObject({
      steps: 4001,
      calories: 2346,
      proteinG: 182,
      waterOz: 64.3,
    });
  });

  it('rounds down as well as up, to the nearest figure', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [quantity({ quantity: 4000.4 })],
        [ENERGY]: [quantity({ quantity: 2345.2 })],
        [PROTEIN]: [quantity({ quantity: 181.4 })],
        [WATER]: [quantity({ quantity: 64.24 })],
      }),
    });

    expect(await load({ healthKit }).source.readHealthDay('2026-03-10')).toMatchObject({
      steps: 4000,
      calories: 2345,
      proteinG: 181,
      waterOz: 64.2,
    });
  });

  it('keeps a day with no steps as nothing, not as zero, when rounding', async () => {
    expect((await load().source.readHealthDay('2026-03-10')).steps).toBeNull();
  });

  it('still counts a sample that arrives with no source information', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({ [STEPS]: [quantity({ quantity: 640, sourceRevision: undefined })] }),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).steps).toBe(640);
  });

  it('sums calories, protein and water, each into its own field', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [ENERGY]: [
          quantity({ quantity: 500, startDate: new Date('2026-03-10T08:00:00'), endDate: new Date('2026-03-10T08:30:00') }),
          quantity({ quantity: 700, startDate: new Date('2026-03-10T12:00:00'), endDate: new Date('2026-03-10T12:30:00') }),
        ],
        [PROTEIN]: [quantity({ quantity: 42 })],
        [WATER]: [quantity({ quantity: 64 })],
      }),
    });

    const day = await load({ healthKit }).source.readHealthDay('2026-03-10');

    expect(day).toMatchObject({ calories: 1200, proteinG: 42, waterOz: 64 });
  });

  it('counts the asleep stages and nothing else', async () => {
    // Stages arrive as integers. Compared against names they all read as "not asleep", and
    // sleep was null for every night. 0 is in bed and 2 is awake; neither is sleep.
    const healthKit = fakeHealthKit({
      queryCategorySamples: jest.fn(async () => [
        sleep(0, '2026-03-09T22:00:00', '2026-03-10T07:00:00'),
        sleep(3, '2026-03-09T23:00:00', '2026-03-10T03:00:00'),
        sleep(2, '2026-03-10T03:00:00', '2026-03-10T04:00:00'),
        sleep(5, '2026-03-10T04:00:00', '2026-03-10T06:00:00'),
        sleep(4, '2026-03-10T06:00:00', '2026-03-10T07:00:00'),
      ]),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).sleepHours).toBe(7);
  });

  it('counts unspecified sleep as sleep', async () => {
    const healthKit = fakeHealthKit({
      queryCategorySamples: jest.fn(async () => [sleep(1, '2026-03-09T23:00:00', '2026-03-10T06:00:00')]),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).sleepHours).toBe(7);
  });

  it('reports a night spent only in bed as no sleep, not as zero', async () => {
    const healthKit = fakeHealthKit({
      queryCategorySamples: jest.fn(async () => [sleep(0, '2026-03-09T22:00:00', '2026-03-10T07:00:00')]),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).sleepHours).toBeNull();
  });

  it('loses only the type that failed, never the rest of the day', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [BODY_MASS]: new Error('not authorized'),
        [STEPS]: [quantity({ quantity: 4000 })],
        [WATER]: new Error('not authorized'),
      }),
      queryCategorySamples: jest.fn().mockRejectedValue(new Error('not authorized')),
    });

    const day = await load({ healthKit }).source.readHealthDay('2026-03-10');

    expect(day).toEqual({ ...NOTHING, steps: 4000, unreadable: ['weight', 'water', 'sleep'] });
  });
});

describe('readHealthDay: telling a failed read from an empty day', () => {
  // Unreadable is not empty. A read that failed used to come back as no samples, which is exactly
  // what a day with nothing recorded looks like, so the screen showed blank fields and said nothing
  // about which of the two it was. A refused permission is still silent -- iOS never says -- and is
  // not a failure here; this is only for reads that threw.
  const read = (healthKit: FakeHealthKit) => load({ healthKit }).source.readHealthDay('2026-03-10');

  it.each([
    ['weight', BODY_MASS],
    ['steps', STEPS],
    ['calories', ENERGY],
    ['protein', PROTEIN],
    ['water', WATER],
  ])('says %s could not be read, by the name the person knows it by', async (label, identifier) => {
    const healthKit = fakeHealthKit({ queryQuantitySamples: quantitiesBy({ [identifier]: new Error('locked') }) });

    expect((await read(healthKit)).unreadable).toEqual([label]);
  });

  it('says sleep could not be read', async () => {
    const healthKit = fakeHealthKit({ queryCategorySamples: jest.fn().mockRejectedValue(new Error('locked')) });

    expect((await read(healthKit)).unreadable).toEqual(['sleep']);
  });

  it('lists everything that failed, in the order it was read, once each', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({ [WATER]: new Error('x'), [STEPS]: new Error('x'), [BODY_MASS]: new Error('x') }),
      queryCategorySamples: jest.fn().mockRejectedValue(new Error('x')),
      queryWorkoutSamples: jest.fn().mockRejectedValue(new Error('x')),
    });

    expect((await read(healthKit)).unreadable).toEqual(['weight', 'steps', 'water', 'sleep', 'runs']);
  });

  it('lists them in read order even when they fail out of order', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: jest.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error('slow');
      }),
      queryCategorySamples: jest.fn().mockRejectedValue(new Error('fast')),
    });

    expect((await read(healthKit)).unreadable).toEqual(['weight', 'steps', 'calories', 'protein', 'water', 'sleep']);
  });

  it('still hands back everything it could read alongside what it could not', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [STEPS]: [quantity({ quantity: 4000 })],
        [WATER]: new Error('locked'),
      }),
    });

    expect(await read(healthKit)).toEqual({ ...NOTHING, steps: 4000, unreadable: ['water'] });
  });

  it('says nothing failed when a day simply has no samples', async () => {
    const day = await read(fakeHealthKit());

    expect(day).toEqual(NOTHING);
    expect(day).not.toHaveProperty('unreadable');
  });

  it('says nothing failed when every read worked', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({ [STEPS]: [quantity({ quantity: 4000 })], [WATER]: [quantity({ quantity: 64 })] }),
    });

    expect(await read(healthKit)).not.toHaveProperty('unreadable');
  });
});

describe('readHealthDay: asking for access', () => {
  const SHOULD_REQUEST = 1;
  const UNNECESSARY = 2;

  it('asks when iOS says a type has not been asked about, before it reads anything', async () => {
    // The case this exists for: sync was turned on before runs were read, so workouts were
    // never requested and iOS returns none -- which looks exactly like a day with no run.
    const healthKit = fakeHealthKit({ getRequestStatusForAuthorization: jest.fn(async () => SHOULD_REQUEST) });
    await load({ healthKit }).source.readHealthDay('2026-03-10');

    expect(healthKit.requestAuthorization).toHaveBeenCalledWith(buildAuthRequest());
    const asked = healthKit.requestAuthorization.mock.invocationCallOrder[0];
    expect(asked).toBeLessThan(healthKit.queryWorkoutSamples.mock.invocationCallOrder[0]);
    expect(asked).toBeLessThan(healthKit.queryQuantitySamples.mock.invocationCallOrder[0]);
  });

  it('checks against the types it reads, and writes none', async () => {
    const healthKit = fakeHealthKit();
    await load({ healthKit }).source.readHealthDay('2026-03-10');

    expect(healthKit.getRequestStatusForAuthorization).toHaveBeenCalledWith(buildAuthRequest());
  });

  it('does not prompt when there is nothing new to ask', async () => {
    const healthKit = fakeHealthKit({ getRequestStatusForAuthorization: jest.fn(async () => UNNECESSARY) });
    await load({ healthKit }).source.readHealthDay('2026-03-10');

    expect(healthKit.requestAuthorization).not.toHaveBeenCalled();
  });

  it('checks once for the life of the app, however many days are read', async () => {
    const healthKit = fakeHealthKit({ getRequestStatusForAuthorization: jest.fn(async () => SHOULD_REQUEST) });
    const { source } = load({ healthKit });
    await source.readHealthDay('2026-03-10');
    await source.readHealthDay('2026-03-11');

    expect(healthKit.getRequestStatusForAuthorization).toHaveBeenCalledTimes(1);
    expect(healthKit.requestAuthorization).toHaveBeenCalledTimes(1);
  });

  it('still reads the day when the check itself fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const healthKit = fakeHealthKit({
      getRequestStatusForAuthorization: jest.fn().mockRejectedValue(new Error('unavailable')),
      queryQuantitySamples: quantitiesBy({ [STEPS]: [quantity({ quantity: 4000 })] }),
    });

    expect((await load({ healthKit }).source.readHealthDay('2026-03-10')).steps).toBe(4000);
  });

  it('asks again after a check that throws at once, not only after one that rejects', async () => {
    // The check starts running as soon as it is created, so a native call that throws before its first await
    // fails before the result is stored; that failure must not be the one remembered.
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const healthKit = fakeHealthKit({
      getRequestStatusForAuthorization: jest
        .fn()
        .mockImplementationOnce(() => {
          throw new Error('not ready');
        })
        .mockResolvedValue(2),
    });
    const { source } = load({ healthKit });

    expect((await source.readHealthDay('2026-03-10')).unreadable).toBeDefined();
    expect(await source.readHealthDay('2026-03-10')).toEqual(NOTHING);
    expect(healthKit.getRequestStatusForAuthorization).toHaveBeenCalledTimes(2);
  });

  it('does not call a blank empty when the check failed: iOS answers a type it was never allowed to read with nothing', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const healthKit = fakeHealthKit({
      getRequestStatusForAuthorization: jest.fn().mockRejectedValue(new Error('unavailable')),
      queryQuantitySamples: quantitiesBy({ [STEPS]: [quantity({ quantity: 4000 })] }),
    });

    const day = await load({ healthKit }).source.readHealthDay('2026-03-10');

    // What came back is kept; what is blank might be a refusal, so it says so.
    expect(day.steps).toBe(4000);
    expect(day.unreadable).toEqual(['weight', 'calories', 'protein', 'water', 'sleep', 'runs']);
  });

  it('asks again on the next read after a failed check, rather than staying unsure until the app restarts', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const healthKit = fakeHealthKit({
      getRequestStatusForAuthorization: jest.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(2),
    });
    const { source } = load({ healthKit });

    expect((await source.readHealthDay('2026-03-10')).unreadable).toBeDefined();
    expect(await source.readHealthDay('2026-03-10')).toEqual(NOTHING);
    expect(healthKit.getRequestStatusForAuthorization).toHaveBeenCalledTimes(2);
  });

  it('makes a read that starts while the sheet is open wait for it, rather than read empty', async () => {
    // The Log screen reloads on focus, and the sheet taking focus away and handing it back is
    // exactly when a second read begins. Reading before the answer is in returns nothing.
    let release!: () => void;
    const sheet = new Promise<boolean>((resolve) => {
      release = () => resolve(true);
    });
    const healthKit = fakeHealthKit({
      getRequestStatusForAuthorization: jest.fn(async () => SHOULD_REQUEST),
      requestAuthorization: jest.fn(() => sheet),
    });
    const { source } = load({ healthKit });

    const first = source.readHealthDay('2026-03-10');
    const second = source.readHealthDay('2026-03-10');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(healthKit.queryQuantitySamples).not.toHaveBeenCalled();

    release();
    await Promise.all([first, second]);
    expect(healthKit.queryQuantitySamples).toHaveBeenCalled();
    expect(healthKit.requestAuthorization).toHaveBeenCalledTimes(1);
  });

  it('does not ask for access on a device that reports Health unavailable', async () => {
    const healthKit = fakeHealthKit({ isHealthDataAvailable: jest.fn(() => false) });
    await load({ healthKit }).source.readHealthDay('2026-03-10');

    expect(healthKit.getRequestStatusForAuthorization).not.toHaveBeenCalled();
  });

  it('never goes near the permission machinery where Health is not there', async () => {
    const { source, required } = load({ os: 'android' });
    await source.readHealthDay('2026-03-10');

    expect(required).not.toHaveBeenCalled();
  });
});

describe('readHealthDay: runs', () => {
  const read = (healthKit: FakeHealthKit) => load({ healthKit }).source.readHealthDay('2026-03-10');

  it('asks for running workouts only, across the local day, with no limit', async () => {
    const healthKit = fakeHealthKit();
    await read(healthKit);

    expect(healthKit.queryWorkoutSamples).toHaveBeenCalledTimes(1);
    const [options] = healthKit.queryWorkoutSamples.mock.calls[0];
    // A walk or a lift is not a run, and the entry's run fields are for runs.
    expect(options.filter.workoutActivityType).toBe(RUNNING);
    expect(options.filter.date.startDate).toEqual(new Date('2026-03-10T00:00:00'));
    expect(options.filter.date.endDate).toEqual(new Date('2026-03-11T00:00:00'));
    expect(options.limit).toBeLessThanOrEqual(0);
  });

  it('attributes a run to the day it started, so one across midnight is not counted on both', async () => {
    // Without a strict start HealthKit returns anything that overlaps the day, and a 23:40-00:20
    // run would be added to yesterday and to today.
    const healthKit = fakeHealthKit();
    await read(healthKit);

    const [options] = healthKit.queryWorkoutSamples.mock.calls[0];
    expect(options.filter.date.strictStartDate).toBe(true);
  });

  it('reads a run as miles and seconds', async () => {
    const healthKit = fakeHealthKit({ queryWorkoutSamples: jest.fn(async () => [workout()]) });

    expect(await read(healthKit)).toEqual({ ...NOTHING, runDistanceMi: 3.1, runDurationSec: 1620 });
  });

  it('adds up two runs in a day', async () => {
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [
        workout(),
        workout({
          startDate: new Date('2026-03-10T18:00:00'),
          endDate: new Date('2026-03-10T18:10:00'),
          duration: { unit: 's', quantity: 600 },
          totalDistance: { unit: 'meters', quantity: 1609.344 },
        }),
      ]),
    });

    expect(await read(healthKit)).toMatchObject({ runDistanceMi: 4.1, runDurationSec: 2220 });
  });

  describe('a copy of a run whose distance could not be read', () => {
    // Another app writes a copy of the Watch's run back to Health. If the copy's distance lookup fails but
    // the copy is the one dropped as a duplicate, nothing about the day was unreadable.
    const copyWithBrokenDistance = () =>
      workout({
        totalDistance: undefined,
        getStatistic: jest.fn().mockRejectedValue(new Error('not authorized')),
        sourceRevision: { source: { bundleIdentifier: 'com.aaa.copy' }, productType: 'iPhone15,2' },
      });

    it('does not blank a good run, or say anything was unreadable, when it is the copy that is dropped', async () => {
      const healthKit = fakeHealthKit({ queryWorkoutSamples: jest.fn(async () => [copyWithBrokenDistance(), workout()]) });

      expect(await read(healthKit)).toEqual({ ...NOTHING, runDistanceMi: 3.1, runDurationSec: 1620 });
    });

    it('still says the distance could not be read when it is the run that is kept', async () => {
      const brokenWatchRun = workout({
        totalDistance: undefined,
        getStatistic: jest.fn().mockRejectedValue(new Error('not authorized')),
      });
      const phoneCopy = workout({
        sourceRevision: { source: { bundleIdentifier: 'com.aaa.copy' }, productType: 'iPhone15,2' },
      });
      const healthKit = fakeHealthKit({ queryWorkoutSamples: jest.fn(async () => [phoneCopy, brokenWatchRun]) });

      expect(await read(healthKit)).toEqual({ ...NOTHING, runDurationSec: 1620, unreadable: ['run distance'] });
    });
  });

  it('treats a workout that was stopped as it began as recorded nothing, even if its distance lookup failed', async () => {
    // Nothing was run, so there is nothing whose distance is unreadable, and it must not blank the real run.
    const stopped = workout({
      totalDistance: undefined,
      duration: { unit: 's', quantity: 0 },
      getStatistic: jest.fn().mockRejectedValue(new Error('not authorized')),
      startDate: new Date('2026-03-10T18:00:00'),
      endDate: new Date('2026-03-10T18:00:00'),
    });
    const healthKit = fakeHealthKit({ queryWorkoutSamples: jest.fn(async () => [workout(), stopped]) });

    expect(await read(healthKit)).toEqual({ ...NOTHING, runDistanceMi: 3.1, runDurationSec: 1620 });
  });

  it('counts a run once when another app wrote a copy, and keeps the Watch version', async () => {
    const copy = workout({
      totalDistance: { unit: 'meters', quantity: 5200 },
      duration: { unit: 's', quantity: 1700 },
      // Sorts before the Watch's id on purpose: were the Watch only winning by name, this would
      // pass by accident, and the preference for the Watch would go untested.
      sourceRevision: { source: { bundleIdentifier: 'com.aaa.copy' }, productType: 'iPhone15,2' },
    });
    const healthKit = fakeHealthKit({ queryWorkoutSamples: jest.fn(async () => [copy, workout()]) });

    expect(await read(healthKit)).toMatchObject({ runDistanceMi: 3.1, runDurationSec: 1620 });
  });

  it('asks the workout for its distance when it carries none of its own', async () => {
    // Newer iOS stops storing a total on the workout and derives it from the distance samples.
    const getStatistic = jest.fn(async () => ({ sumQuantity: { unit: 'mi', quantity: 3.1 } }));
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [workout({ totalDistance: undefined, getStatistic })]),
    });

    expect(await read(healthKit)).toMatchObject({ runDistanceMi: 3.1, runDurationSec: 1620 });
    expect(getStatistic).toHaveBeenCalledWith('HKQuantityTypeIdentifierDistanceWalkingRunning', 'mi');
  });

  it('keeps the time of a run with no distance anywhere, and leaves distance blank', async () => {
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [workout({ totalDistance: undefined })]),
    });

    expect(await read(healthKit)).toEqual({ ...NOTHING, runDurationSec: 1620 });
  });

  it('leaves a run alone whose distance is in a unit it does not know', async () => {
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [workout({ totalDistance: { unit: 'furlongs', quantity: 25 } })]),
    });

    expect(await read(healthKit)).toEqual({ ...NOTHING, runDurationSec: 1620 });
  });

  it.each([
    ['a total of zero', { unit: 'meters', quantity: 0 }],
    ['a total that is null', null],
    ['a total in a unit it does not know', { unit: 'furlongs', quantity: 25 }],
    ['a total that is not a number', { unit: 'meters', quantity: NaN }],
  ])('asks the workout for its distance when it has %s', async (_name, totalDistance) => {
    // Any of these means the workout's own figure cannot be used, and the distance samples
    // can still answer -- zero in particular is what a workout reports when it kept no total.
    const getStatistic = jest.fn(async () => ({ sumQuantity: { unit: 'mi', quantity: 3.1 } }));
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [workout({ totalDistance, getStatistic })]),
    });

    expect(await read(healthKit)).toMatchObject({ runDistanceMi: 3.1, runDurationSec: 1620 });
  });

  it('gives no run total when a workout is malformed, since the total would be short', async () => {
    // A workout that cannot be dated cannot be placed in the day, so it is left out -- and a total
    // that leaves a run out is not the day's total. Showing it, and having Save keep it, would
    // make a short figure permanent, since Health only ever fills blanks.
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [workout({ startDate: new Date('not a date') }), workout()]),
    });

    expect(await read(healthKit)).toEqual({ ...NOTHING, unreadable: ['runs'] });
  });

  it('survives a distance lookup that throws, keeping the run', async () => {
    const getStatistic = jest.fn().mockRejectedValue(new Error('not authorized'));
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [workout({ totalDistance: undefined, getStatistic })]),
    });

    // The run still happened and keeps its time; it is the distance that could not be read.
    expect(await read(healthKit)).toEqual({ ...NOTHING, runDurationSec: 1620, unreadable: ['run distance'] });
  });

  it('gives no distance, only the time, when one of two runs has no readable distance', async () => {
    // 3.1 mi over 54 minutes would be half the real pace, and Save would keep it.
    const getStatistic = jest.fn().mockRejectedValue(new Error('not authorized'));
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [
        workout(),
        workout({
          totalDistance: undefined,
          getStatistic,
          startDate: new Date('2026-03-10T18:00:00'),
          endDate: new Date('2026-03-10T18:20:00'),
        }),
      ]),
    });

    expect(await read(healthKit)).toEqual({ ...NOTHING, runDurationSec: 3240, unreadable: ['run distance'] });
  });

  it('says the distance could not be read once, however many runs it failed for', async () => {
    const getStatistic = jest.fn().mockRejectedValue(new Error('not authorized'));
    const healthKit = fakeHealthKit({
      queryWorkoutSamples: jest.fn(async () => [
        workout({ totalDistance: undefined, getStatistic }),
        workout({
          totalDistance: undefined,
          getStatistic,
          startDate: new Date('2026-03-10T18:00:00'),
          endDate: new Date('2026-03-10T18:20:00'),
        }),
      ]),
    });

    expect((await read(healthKit)).unreadable).toEqual(['run distance']);
  });

  it('loses only the runs when the workout query fails, never the rest of the day', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({ [STEPS]: [quantity({ quantity: 4000 })] }),
      queryWorkoutSamples: jest.fn().mockRejectedValue(new Error('not authorized')),
    });

    expect(await read(healthKit)).toEqual({ ...NOTHING, steps: 4000, unreadable: ['runs'] });
  });
});

describe('injected faults', () => {
  // The developer menu can make Health come back empty, which is exactly how a refused
  // permission looks, so the "nothing came back" paths can be seen on a real phone.
  const arm = (mode: 'on' | 'once') =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/dev/faults') as typeof import('@/dev/faults')).setFault('health-empty', mode);

  it('returns a day of nulls, without asking Health at all', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({ [STEPS]: [quantity({ quantity: 4000 })] }),
    });
    const { source } = load({ healthKit });
    arm('on');

    expect(await source.readHealthDay('2026-03-10')).toEqual(NOTHING);
    expect(healthKit.queryQuantitySamples).not.toHaveBeenCalled();
  });

  it('returns the real day once a one-shot has been used', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({ [STEPS]: [quantity({ quantity: 4000 })] }),
    });
    const { source } = load({ healthKit });
    arm('once');

    expect(await source.readHealthDay('2026-03-10')).toEqual(NOTHING);
    expect((await source.readHealthDay('2026-03-10')).steps).toBe(4000);
  });

  it('does not ask for access while Health is being made to answer with nothing', async () => {
    const healthKit = fakeHealthKit({ getRequestStatusForAuthorization: jest.fn(async () => 1) });
    const { source } = load({ healthKit });
    arm('on');

    await source.readHealthDay('2026-03-10');

    expect(healthKit.getRequestStatusForAuthorization).not.toHaveBeenCalled();
    expect(healthKit.requestAuthorization).not.toHaveBeenCalled();
  });

  it('does not use up a fault on a device that has no Health, where it would change nothing', async () => {
    const { source } = load({ os: 'android' });
    arm('once');

    await source.readHealthDay('2026-03-10');

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    expect((require('@/dev/faults') as typeof import('@/dev/faults')).getFault('health-empty')).toBe('once');
  });

  it('leaves availability alone, so the Health card is still there to press', async () => {
    const { source } = load();
    arm('on');

    expect(source.isHealthAvailable()).toBe(true);
  });
});

describe('writing water', () => {
  const at = new Date('2026-03-10T09:30:00');

  it('saves the ounces as one sample at that moment and hands back its id', async () => {
    const { source, healthKit } = load();

    expect(await source.saveWater(12, at)).toBe('drink-1');
    expect((healthKit as FakeHealthKit).saveQuantitySample).toHaveBeenCalledWith(WATER, 'fl_oz_us', 12, at, at);
  });

  it('asks for access before the first write', async () => {
    const healthKit = fakeHealthKit({ getRequestStatusForAuthorization: jest.fn(async () => 1) });
    const { source } = load({ healthKit });

    await source.saveWater(12, at);
    expect(healthKit.requestAuthorization).toHaveBeenCalledWith(buildAuthRequest());
    expect(healthKit.requestAuthorization.mock.invocationCallOrder[0]).toBeLessThan(
      healthKit.saveQuantitySample.mock.invocationCallOrder[0]
    );
  });

  it('throws when Health does not take the sample', async () => {
    const { source } = load({ healthKit: fakeHealthKit({ saveQuantitySample: jest.fn(async () => undefined) }) });

    await expect(source.saveWater(12, at)).rejects.toThrow('Health did not save');
  });

  it('throws where there is no Health', async () => {
    const { source } = load({ os: 'android' });

    await expect(source.saveWater(12, at)).rejects.toThrow();
    await expect(source.deleteWater('drink-1')).rejects.toThrow();
  });

  it('deletes only the sample it is given', async () => {
    const { source, healthKit } = load();

    await source.deleteWater('drink-1');
    expect((healthKit as FakeHealthKit).deleteObjects).toHaveBeenCalledWith(WATER, { uuid: 'drink-1' });
  });

  it('throws when nothing was deleted', async () => {
    const { source } = load({ healthKit: fakeHealthKit({ deleteObjects: jest.fn(async () => 0) }) });

    await expect(source.deleteWater('drink-1')).rejects.toThrow();
  });
});

describe('readWaterOz', () => {
  it('totals that day of water and reads nothing else', async () => {
    const healthKit = fakeHealthKit({
      queryQuantitySamples: quantitiesBy({
        [WATER]: [
          quantity({ quantity: 8.04, startDate: new Date('2026-03-10T08:00:00'), endDate: new Date('2026-03-10T08:00:00') }),
          quantity({ quantity: 12, startDate: new Date('2026-03-10T11:00:00'), endDate: new Date('2026-03-10T11:00:00') }),
        ],
      }),
    });
    const { source } = load({ healthKit });

    expect(await source.readWaterOz('2026-03-10')).toBe(20);
    expect(healthKit.queryQuantitySamples).toHaveBeenCalledTimes(1);
    expect(healthKit.queryQuantitySamples).toHaveBeenCalledWith(WATER, {
      filter: { date: { startDate: new Date('2026-03-10T00:00:00'), endDate: new Date('2026-03-11T00:00:00') } },
      limit: -1,
      unit: 'fl_oz_us',
    });
  });

  it('is null for a day with none', async () => {
    expect(await load().source.readWaterOz('2026-03-10')).toBeNull();
  });

  it('does not call it none when access could not be checked', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const healthKit = fakeHealthKit({
      getRequestStatusForAuthorization: jest.fn(async () => {
        throw new Error('native');
      }),
    });

    await expect(load({ healthKit }).source.readWaterOz('2026-03-10')).rejects.toThrow('could not be checked');
  });

  it('throws on a failed read, which is not the same as none', async () => {
    const { source } = load({ healthKit: fakeHealthKit({ queryQuantitySamples: quantitiesBy({ [WATER]: new Error('locked') }) }) });

    await expect(source.readWaterOz('2026-03-10')).rejects.toThrow();
  });
});
