import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { addDays } from 'date-fns';
import { Alert } from 'react-native';

import LiftingScreen from '@/app/(tabs)/lifting';
import LogScreen from '@/app/(tabs)/log';
import type { ProgramName } from '@/constants/exercises';
import { createTestDb } from '@/db/__tests__/test-db';
import { bumpDataGeneration } from '@/db/data-generation';
import { getDailyEntry, serializeWrite, setFinisher, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { formatDay, toDateKey } from '@/lib/calculations';
import { rescheduleReminders } from '@/lib/reminder-schedule';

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
});
