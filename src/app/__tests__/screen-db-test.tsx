import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { addDays } from 'date-fns';
import { Alert } from 'react-native';

import LiftingScreen from '@/app/(tabs)/lifting';
import LogScreen from '@/app/(tabs)/log';
import type { ProgramName } from '@/constants/exercises';
import { bumpDataGeneration } from '@/db/data-generation';
import { createTestDb } from '@/db/__tests__/test-db';
import { getDailyEntry, getSettings, serializeWrite, setFinisher, setHealthSyncEnabled, updateSettings, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { formatDay, toDateKey } from '@/lib/calculations';
import { readHealthDay } from '@/lib/health-source';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { logDrink, undoDrink } from '@/lib/water';

/**
 * The Log and Lifting screens over a real, migrated database.
 *
 * The other screen tests mock `@/db/queries` and the database tests never drive a screen, so what
 * a screen leaves in the database, and reads back, was observed by neither. Only the platform is
 * faked here: the router, Health, reminders, the finisher wheel and which day `useToday` says it is.
 */

let mockDb: ReturnType<typeof createTestDb>;
let mockToday = '';
const mockRouter = { push: jest.fn(), setParams: jest.fn() };
const mockParams = {};

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
  },
}));
jest.mock('@/components/finisher-wheel', () => ({ FinisherWheel: () => null }));
jest.mock('@/lib/health-source', () => ({
  ...jest.requireActual<typeof import('@/lib/health-source')>('@/lib/health-source'),
  readHealthDay: jest.fn(),
  saveWater: jest.fn(async () => 'drink-1'),
  deleteWater: jest.fn(async () => {}),
}));
jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: jest.fn(async () => {}) }));
jest.mock('@/hooks/use-today', () => ({ useToday: () => mockToday }));

const TODAY = toDateKey(new Date());

beforeEach(async () => {
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  mockToday = TODAY;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

const rows = (sql: string) => mockDb.__raw.prepare(sql).all().map((row) => ({ ...row }));
const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(field(label), text);

/** Save is disabled while a load runs, so waiting for it is waiting for the screen to be readable. */
const ready = () => waitFor(() => expect(screen.getByRole('button', { name: /^Saved?$/ })).toBeEnabled());
const save = async () => {
  await fireEvent.press(screen.getByRole('button', { name: /^Saved?$/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved' })).toBeEnabled());
};
/** A new screen on the same database, which is what reopening the app shows. */
const reopen = async (ui: React.ReactElement) => {
  await cleanup();
  await render(ui);
  await ready();
};

describe('Log', () => {
  const open = async () => {
    await render(<LogScreen />);
    await ready();
  };
  const day = () => getDailyEntry(mockDb, TODAY);

  it('stores what was typed and shows it again when reopened', async () => {
    await open();
    await type('Weight in lb', '229.5');
    await type('Calories in kcal', '2100');
    await save();

    expect(await day()).toMatchObject({ weight: 229.5, calories: 2100, protein: null });
    await reopen(<LogScreen />);
    expect(field('Weight in lb').props.value).toBe('229.5');
    expect(field('Calories in kcal').props.value).toBe('2100');
  });

  it('stores a blanked field as null and a zero as zero', async () => {
    await open();
    await type('Calories in kcal', '2100');
    await type('Protein in g', '150');
    await save();

    await type('Calories in kcal', '');
    await type('Protein in g', '0');
    await save();

    expect(await day()).toMatchObject({ calories: null, protein: 0 });
    await reopen(<LogScreen />);
    expect(field('Calories in kcal').props.value).toBe('');
    expect(field('Protein in g').props.value).toBe('0');
  });

  it('keeps a finisher written by another screen while this one stayed open', async () => {
    await open();
    await setFinisher(mockDb, TODAY, 'Spun elsewhere');
    await type('Weight in lb', '229');
    await save();

    expect(await day()).toMatchObject({ weight: 229, finisher: 'Spun elsewhere' });
  });

  it('removes the row when the day is cleared', async () => {
    await open();
    await type('Weight in lb', '229');
    await save();

    await fireEvent.press(screen.getByLabelText(/^More/));
    await fireEvent.press(screen.getByLabelText('Clear this day'));
    const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!;
    await act(async () => buttons.find((b) => b.text === 'Clear')!.onPress!());

    await waitFor(async () => expect(await day()).toBeNull());
    await reopen(<LogScreen />);
    expect(field('Weight in lb').props.value).toBe('');
  });
});

describe('Log, on a run day', () => {
  const now = new Date();
  beforeEach(async () => {
    const day = now.getDay();
    await updateSettings(mockDb, { ...(await getSettings(mockDb)), trainingDays: [(day + 3) % 7], runDays: [day, (day + 6) % 7] });
    for (const weeks of [1, 2, 3, 4]) {
      await upsertDailyEntry(mockDb, { date: toDateKey(addDays(now, -7 * weeks)), runDistanceMi: 10 });
    }
  });

  it('suggests a distance on today’s run card, and not on another day’s', async () => {
    await render(<LogScreen />);
    await ready();
    expect(await screen.findByText(/^Suggested run: /)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Previous day'));
    await ready();
    expect(screen.queryByText(/Suggested run/)).toBeNull();
  });

  it('takes it off the card once a time is filled, with no distance', async () => {
    await render(<LogScreen />);
    await ready();
    await screen.findByText(/^Suggested run: /);
    await type('Time in mm:ss', '20:00');
    expect(screen.queryByText(/Suggested run/)).toBeNull();
  });

  it('takes it off the card once the distance is filled and saved, and brings it back when cleared', async () => {
    await render(<LogScreen />);
    await ready();
    await screen.findByText(/^Suggested run: /);

    await type('Distance in mi', '3');
    await save();
    expect(screen.queryByText(/Suggested run/)).toBeNull();

    await fireEvent.press(screen.getByLabelText(/^More/));
    await fireEvent.press(screen.getByLabelText('Clear this day'));
    const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!;
    await act(async () => buttons.find((b) => b.text === 'Clear')!.onPress!());
    expect(await screen.findByText(/^Suggested run: /)).toBeTruthy();
  });
});

describe('Log, with a drink logged while the day is half-typed (known-issues 53)', () => {
  const day = () => getDailyEntry(mockDb, TODAY);
  const open = async () => {
    await render(<LogScreen />);
    await ready();
  };

  it('saves the drink with the water already in the field, and takes it off again on undo', async () => {
    await upsertDailyEntry(mockDb, { date: TODAY, water: 40 });
    await open();
    await type('Weight in lb', '229');

    const drink = await act(() => logDrink(mockDb, 12));
    expect(field('Water in oz').props.value).toBe('52');
    await save();
    expect(await day()).toMatchObject({ water: 52, weight: 229 });

    await type('Weight in lb', '228');
    await act(() => undoDrink(mockDb, drink));
    await save();
    expect(await day()).toMatchObject({ water: 40, weight: 228 });
  });

  it('adds to a typed figure the day does not hold yet', async () => {
    await open();
    await type('Water in oz', '50');
    await act(() => logDrink(mockDb, 12.1));
    await save();

    expect(await day()).toMatchObject({ water: 62.1 });
  });

  it('reads Health again when a drink is logged while it is being read', async () => {
    await setHealthSyncEnabled(mockDb, true);
    const blank = { weightLb: null, steps: null, sleepHours: null, calories: null, proteinG: null, runDistanceMi: null, runDurationSec: null };
    let answer = () => {};
    const read = jest.mocked(readHealthDay).mockReset();
    read.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({ ...blank, waterOz: 30 }))));
    read.mockResolvedValue({ ...blank, waterOz: 42 });
    await render(<LogScreen />);
    await waitFor(() => expect(read).toHaveBeenCalled());

    await act(() => logDrink(mockDb, 12));
    await act(async () => answer());
    await ready();

    expect(field('Water in oz').props.value).toBe('42');
  });

  it('reads the saved day again too when a drink lands on it mid-read', async () => {
    await setHealthSyncEnabled(mockDb, true);
    await upsertDailyEntry(mockDb, { date: TODAY, water: 40 });
    const blank = { weightLb: null, steps: null, sleepHours: null, calories: null, proteinG: null, waterOz: null, runDistanceMi: null, runDurationSec: null };
    let answer = () => {};
    const read = jest.mocked(readHealthDay).mockReset();
    read.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(blank))));
    read.mockResolvedValue(blank);
    await render(<LogScreen />);
    await waitFor(() => expect(read).toHaveBeenCalled());

    await act(() => logDrink(mockDb, 12));
    await act(async () => answer());
    await ready();

    expect(field('Water in oz').props.value).toBe('52');
  });

  it('follows the day on screen after moving to another one', async () => {
    const yesterday = addDays(new Date(), -1);
    await upsertDailyEntry(mockDb, { date: toDateKey(yesterday), water: 40 });
    await open();
    await fireEvent.press(screen.getByLabelText('Previous day'));
    await waitFor(() => expect(field('Water in oz').props.value).toBe('40'));

    await act(() => logDrink(mockDb, 12, yesterday));
    expect(field('Water in oz').props.value).toBe('52');
  });

  it('leaves an empty field empty, and another day alone', async () => {
    await open();
    await type('Weight in lb', '229');
    await act(() => logDrink(mockDb, 12));
    expect(field('Water in oz').props.value).toBe('');

    await type('Water in oz', '50');
    await act(() => logDrink(mockDb, 12, addDays(new Date(), -1)));
    expect(field('Water in oz').props.value).toBe('50');
  });
});

describe('Log, across a restore or Reset', () => {
  const open = async () => {
    await render(<LogScreen />);
    await ready();
  };
  const day = () => getDailyEntry(mockDb, TODAY);
  /** What a restore does to this day: other rows, then the generation. */
  const restore = async () => {
    await upsertDailyEntry(mockDb, { date: TODAY, weight: 200, calories: 1800 });
    bumpDataGeneration();
  };
  /** Holds the write queue with a restore at its head, so what is tapped now runs after it. */
  const holdRestore = () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const done = serializeWrite(async () => {
      await gate;
      await restore();
    });
    return async () => {
      await act(async () => {
        release();
        await done;
      });
      await ready();
    };
  };

  it('drops typed input and shows the restored day', async () => {
    await open();
    await type('Weight in lb', '229');

    await act(restore);
    await ready();

    expect(field('Weight in lb').props.value).toBe('200');
    await save();
    expect(await day()).toMatchObject({ weight: 200, calories: 1800 });
  });

  it('does not write a save tapped before the restore ran', async () => {
    await open();
    await type('Weight in lb', '229');
    const finish = holdRestore();
    jest.mocked(rescheduleReminders).mockClear();

    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await finish();

    expect(await day()).toMatchObject({ weight: 200, calories: 1800 });
    expect(Alert.alert).toHaveBeenLastCalledWith('Not saved', expect.any(String));
    expect(screen.queryByRole('button', { name: 'Saved' })).toBeNull();
    expect(rescheduleReminders).not.toHaveBeenCalled();
    expect(field('Weight in lb').props.value).toBe('200');
  });

  it.each(['before', 'after'])('does not clear the restored day: Clear asked before a restore, confirmed %s it ran', async (when) => {
    await open();
    await type('Weight in lb', '229');
    await save();
    await fireEvent.press(screen.getByLabelText(/^More/));
    await fireEvent.press(screen.getByLabelText('Clear this day'));
    const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!;
    const finish = holdRestore();
    jest.mocked(rescheduleReminders).mockClear();

    if (when === 'after') await finish();
    // Not returned to `act`: the tap's promise waits on the queue this test is holding.
    await act(async () => {
      buttons.find((b) => b.text === 'Clear')!.onPress!();
    });
    if (when === 'before') await finish();
    else await ready();

    expect(await day()).toMatchObject({ weight: 200, calories: 1800 });
    expect(Alert.alert).toHaveBeenLastCalledWith('Not cleared', expect.any(String));
    expect(rescheduleReminders).not.toHaveBeenCalled();
    expect(field('Weight in lb').props.value).toBe('200');
  });
});

describe('Lifting', () => {
  /** On both Full Body A and Push/Pull B, so each program's row for one date can be told apart. */
  const shared = 'Band Standing Rotation';
  const other = 'Push/Pull';
  beforeEach(async () => {
    await mockDb.runAsync('UPDATE settings SET variations = ?', 'Push/Pull:B');
  });

  const stored = () =>
    rows('SELECT date, day_type, exercise_name, reps FROM lift_entries ORDER BY date, day_type, exercise_name');

  const open = async (program: ProgramName) => {
    await render(<LiftingScreen />);
    await choose(program);
  };
  const choose = async (program: ProgramName) => {
    await fireEvent.press(screen.getByLabelText(/^Choose session/));
    await fireEvent.press(screen.getByLabelText(program));
    await fireEvent.press(screen.getByLabelText('Done'));
    await ready();
  };
  const goTo = async (name: string) => {
    await fireEvent.press(screen.getByLabelText(/^(Warm-up|All exercises)/));
    await fireEvent.press(screen.getByLabelText(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, \\d`)));
  };
  const tickOneSet = () => fireEvent.press(screen.getAllByLabelText(/, tap when done$/)[0]);
  const doneSets = () => screen.queryAllByLabelText(/, done$/).length;

  it('stores a ticked set, shows it when reopened, and deletes the row once unticked', async () => {
    await open('Full Body');
    await goTo(shared);
    await tickOneSet();
    await save();

    expect(stored()).toEqual([
      { date: TODAY, day_type: 'Full Body', exercise_name: shared, reps: expect.any(String) },
    ]);

    await cleanup();
    await open('Full Body');
    await goTo(shared);
    expect(doneSets()).toBe(1);

    await fireEvent.press(screen.getAllByLabelText(/, done$/)[0]);
    await save();
    expect(stored()).toEqual([]);
  });

  it('keeps a stored weight and band through a reopen and a second save', async () => {
    const loads = () => rows('SELECT exercise_name, weight, load_label FROM lift_entries ORDER BY exercise_name');
    const expected = [
      { exercise_name: shared, weight: null, load_label: 'Green' },
      { exercise_name: 'Goblet Squat', weight: 55, load_label: null },
    ];
    await open('Full Body');
    await goTo('Goblet Squat');
    await type('Goblet Squat, weight in pounds', '55');
    await tickOneSet();
    await goTo(shared);
    await type(`${shared}, which band`, 'Green');
    await tickOneSet();
    await save();
    expect(loads()).toEqual(expected);

    await cleanup();
    await open('Full Body');
    await goTo(shared);
    expect(field(`${shared}, which band`).props.value).toBe('Green');
    await goTo('Goblet Squat');
    expect(field('Goblet Squat, weight in pounds').props.value).toBe('55');
    await save();
    expect(loads()).toEqual(expected);
  });

  it("leaves another program's row for the same lift and date alone", async () => {
    await open('Full Body');
    await goTo(shared);
    await tickOneSet();
    await save();

    await choose(other);
    await save();

    expect(stored()).toEqual([
      { date: TODAY, day_type: 'Full Body', exercise_name: shared, reps: expect.any(String) },
    ]);
  });

  it('shows a saved session as the last one on a later day', async () => {
    await open('Full Body');
    await goTo('Goblet Squat');
    await type('Goblet Squat, weight in pounds', '55');
    await tickOneSet();
    await save();

    await cleanup();
    mockToday = toDateKey(addDays(new Date(), 1));
    await open('Full Body');
    await goTo('Goblet Squat');

    expect(await screen.findByText(`Last: 55 lb × 8 (${formatDay(TODAY)})`)).toBeTruthy();
    expect(doneSets()).toBe(0);
  });

  describe('saved sets after a reload', () => {
    const original = 'RDL (DB)';
    const list = () => fireEvent.press(screen.getByLabelText(/^(Warm-up|All exercises)/));
    const listed = (name: string) =>
      screen.queryByLabelText(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, \\d`));
    const swap = async (from: string, to: string) => {
      await fireEvent.press(screen.getByLabelText(`Swap ${from} for something else`));
      await fireEvent.press(screen.getByText(to));
    };
    const cut = (v: 'A' | 'B') => fireEvent.press(screen.getByLabelText(/^Choose session/))
      .then(() => fireEvent.press(screen.getByLabelText(`Variation ${v}`)))
      .then(() => fireEvent.press(screen.getByLabelText('Done')))
      .then(ready);
    const names = () => stored().map((row) => (row as { exercise_name: string }).exercise_name);
    const reload = async () => {
      await cleanup();
      await open('Full Body');
    };
    const saveSwapped = async () => {
      await open('Full Body');
      await swap(original, 'Glute Bridge');
      await tickOneSet();
      await save();
      await reload();
    };

    it('shows a saved swap in the place of the exercise it replaced', async () => {
      await saveSwapped();

      // Opens on the first exercise still to do, which the swapped one is not.
      expect(screen.queryByLabelText(`${original}, how to do it`)).toBeNull();
      expect(screen.queryByLabelText('Glute Bridge, how to do it')).toBeNull();
      await list();
      expect(listed(original)).toBeNull();
      await fireEvent.press(listed('Glute Bridge')!);
      expect(screen.getByText(`Just for today, in for ${original}`)).toBeTruthy();
    });

    it('keeps the saved sets on screen when the original is put back', async () => {
      await saveSwapped();
      await goTo('Glute Bridge');
      await fireEvent.press(screen.getByLabelText('Swap Glute Bridge for something else'));
      await fireEvent.press(screen.getByText('Put the original back'));

      await list();
      expect(listed(original)).toBeTruthy();
      expect(listed('Glute Bridge')).toBeTruthy();
    });

    it('keeps saved sets on screen when their exercise is swapped away', async () => {
      await open('Full Body');
      await tickOneSet();
      await save();
      await swap(original, 'Glute Bridge');

      await list();
      expect(listed(original)).toBeTruthy();
    });

    it('shows a saved set under a name no program carries, and lets it be unticked', async () => {
      await mockDb.runAsync(
        "INSERT INTO lift_entries (date, day_type, exercise_name, reps, variation) VALUES (?, 'Full Body', 'Old Lift', '8,6', 'A')",
        TODAY
      );
      await open('Full Body');
      await list();
      await fireEvent.press(screen.getByLabelText('Old Lift, 2 of 3 sets'));
      expect(screen.getByText('3 sets of 8')).toBeTruthy();
      expect(doneSets()).toBe(2);

      await fireEvent.press(screen.getAllByLabelText(/, done$/)[1]);
      await fireEvent.press(screen.getAllByLabelText(/, done$/)[0]);
      await save();
      expect(names()).toEqual([]);
    });

    it('reopens a session saved as B in B, though settings say A', async () => {
      await open('Full Body');
      await cut('B');
      await tickOneSet();
      await save();
      await reload();

      expect(screen.getByLabelText('Choose session, Full Body B')).toBeTruthy();
      await save();
      expect(rows('SELECT exercise_name, variation FROM lift_entries')).toEqual([
        { exercise_name: 'RDL (barbell)', variation: 'B' },
      ]);
    });

    it('still shows what was saved as B when A is then chosen', async () => {
      await open('Full Body');
      await cut('B');
      await tickOneSet();
      await save();
      await cut('A');

      await list();
      expect(listed(original)).toBeTruthy();
      expect(listed('RDL (barbell)')).toBeTruthy();
    });

    it('puts back a swap saved in a B session', async () => {
      await open('Full Body');
      await cut('B');
      await swap('RDL (barbell)', 'Glute Bridge');
      await tickOneSet();
      await save();
      await reload();

      await list();
      expect(listed('Glute Bridge')).toBeTruthy();
      expect(listed('RDL (barbell)')).toBeNull();
    });

    it('leaves a saved swap alone when the cut already on screen is chosen', async () => {
      await saveSwapped();
      await cut('A');

      await list();
      expect(listed('Glute Bridge')).toBeTruthy();
      expect(listed(original)).toBeNull();
    });

    it('leaves the recorded cut alone on sets the screen only lists', async () => {
      await open('Full Body');
      await cut('B');
      await tickOneSet();
      await save();
      await cut('A');
      await goTo(original);
      await tickOneSet();
      await save();

      expect(rows('SELECT exercise_name, variation FROM lift_entries ORDER BY exercise_name')).toEqual([
        { exercise_name: 'RDL (DB)', variation: 'A' },
        { exercise_name: 'RDL (barbell)', variation: 'B' },
      ]);
    });

    it('keeps what it cannot show in a listed row until that row is edited', async () => {
      await mockDb.runAsync(
        "INSERT INTO lift_entries (date, day_type, exercise_name, load_label, reps) VALUES (?, 'Full Body', 'Old Lift', 'Green', '8')",
        TODAY
      );
      const old = () => rows('SELECT weight, load_label, reps, variation FROM lift_entries');
      await open('Full Body');
      await save();
      expect(old()).toEqual([{ weight: null, load_label: 'Green', reps: '8', variation: null }]);

      await goTo('Old Lift');
      await fireEvent.press(screen.getByLabelText('Old Lift, set 1, one more'));
      await save();
      expect(old()).toEqual([{ weight: null, load_label: null, reps: '9', variation: null }]);
    });

    it('sizes a listed card from its sets', async () => {
      await mockDb.runAsync(
        "INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps) VALUES (?, 'Full Body', 'Four', NULL, '12,12,12,12'), (?, 'Full Body', 'Loaded', 50, NULL)",
        TODAY,
        TODAY
      );
      await open('Full Body');
      await list();

      expect(listed('Four')?.props.accessibilityLabel).toBe('Four, 4 of 4 sets');
      expect(screen.getByLabelText('Loaded, 3 sets of 8')).toBeTruthy();
      await fireEvent.press(listed('Four')!);
      expect(screen.getByText('4 sets of 12')).toBeTruthy();
    });

    it('offers no swap on a listed row', async () => {
      await saveSwapped();
      await goTo('Glute Bridge');
      await fireEvent.press(screen.getByLabelText('Swap Glute Bridge for something else'));
      await fireEvent.press(screen.getByText('Put the original back'));
      await goTo('Glute Bridge');

      expect(screen.queryByLabelText('Swap Glute Bridge for something else')).toBeNull();
    });

    it('stays on the cut it was on when every set is unticked and saved', async () => {
      await open('Full Body');
      await cut('B');
      await tickOneSet();
      await save();
      await reload();

      await goTo('RDL (barbell)');
      await fireEvent.press(screen.getAllByLabelText(/, done$/)[0]);
      await save();

      expect(names()).toEqual([]);
      expect(screen.getByLabelText('Choose session, Full Body B')).toBeTruthy();
    });

    it('takes the cut from the new rows after a restore', async () => {
      await open('Full Body');
      await cut('B');
      await tickOneSet();
      await save();
      await reload();

      await act(async () => {
        await mockDb.runAsync('DELETE FROM lift_entries');
        bumpDataGeneration();
      });
      await ready();

      expect(screen.getByLabelText('Choose session, Full Body A')).toBeTruthy();
    });
  });
});
