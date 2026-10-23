import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { subDays } from 'date-fns';

import ExerciseScreen from '@/app/exercise';
import { exerciseByName } from '@/constants/exercises';
import { Colors } from '@/constants/theme';
import * as queries from '@/db/queries';
import type { LiftEntry } from '@/db/schema';
import { toDateKey } from '@/lib/calculations';

/**
 * The exercise detail screen, rendered.
 *
 * Two jobs, and they fail in opposite directions. It has to survive being opened on an
 * exercise the library no longer describes -- retired movements stay in your history forever
 * and are tappable from it -- and it has to actually show the ladder and the trend for the
 * ones it does describe, since a route off the assistance that never renders is a route
 * nobody takes.
 */

const mockDb = {};
let mockParams: { name?: string } = {};

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    // Re-runs when the callback changes, as the real one does.
    useEffect(callback, [callback]);
  },
}));

jest.mock('@/db/queries', () => ({
  listLiftEntriesForExercise: jest.fn(),
  listAllLiftDates: jest.fn(),
}));

const mocked = queries as jest.Mocked<typeof queries>;

// The screen is pure over the dates it is given, so the sessions are built from a fixed day rather
// than the real one. A Sunday, because the deload test needs offsets 0-4 to land in one Monday-start
// week; anchored to "now" it passed or failed depending on the weekday the suite ran.
const TODAY = new Date(2026, 7, 16);
const ago = (days: number) => toDateKey(subDays(TODAY, days));

let nextId = 1;
function entry(over: Partial<LiftEntry> & { date: string }): LiftEntry {
  return {
    id: nextId++,
    dayType: 'Full Body',
    exerciseName: mockParams.name ?? 'Barbell Deadlift',
    weight: null,
    loadLabel: null,
    reps: null,
    variation: 'A',
    assisted: false,
    rir: null,
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  nextId = 1;
  mockParams = { name: 'Barbell Deadlift' };
  mocked.listLiftEntriesForExercise.mockResolvedValue([]);
  mocked.listAllLiftDates.mockResolvedValue([]);
});

async function renderExercise() {
  const view = await render(<ExerciseScreen />);
  await waitFor(() => expect(mocked.listLiftEntriesForExercise).toHaveBeenCalled());
  return view;
}

describe('the exercise screen', () => {
  it('says how to do it, and what tends to go wrong', async () => {
    // Read standing over a bar between sets. The fault you were about to make is rarely the
    // first sentence of a paragraph, which is why the cues are a list.
    await renderExercise();

    expect(await screen.findByText('HOW TO DO IT')).toBeTruthy();
    expect(screen.getByText('WATCH FOR')).toBeTruthy();
    for (const cue of exerciseByName('Barbell Deadlift')!.cues) {
      expect(screen.getByText(cue)).toBeTruthy();
    }
  });

  it('survives being opened on an exercise the programs dropped', async () => {
    // Retired movements sit in your history and are tappable from it. This used to be a
    // crash on a screen you could only reach by looking at your own past.
    mockParams = { name: 'DB Overhead Press' };
    mocked.listLiftEntriesForExercise.mockResolvedValue([entry({ date: ago(40), weight: 45, reps: '10,9,8' })]);
    await renderExercise();

    expect(await screen.findByText(/no instructions for it/)).toBeTruthy();
    // And the sets are still there, which is the reason the screen opened at all.
    expect(screen.getByText(/45 lb/)).toBeTruthy();
  });

  it('says nothing has been logged rather than showing an empty card', async () => {
    await renderExercise();
    expect(await screen.findByText(/Nothing logged yet/)).toBeTruthy();
  });

  it('estimates a max, and says what it read to get there', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5' }),
      entry({ date: ago(14), weight: 195, reps: '5,5,5' }),
      entry({ date: ago(7), weight: 205, reps: '5,5,5' }),
    ]);
    await renderExercise();

    expect(await screen.findByText('ESTIMATED MAX')).toBeTruthy();
    // Twice: once in the direction, once in what the estimate was read from.
    expect(screen.getAllByText(/across 3 sessions/)).toHaveLength(2);
    // A guide to the direction and not a number to attempt: the estimate is Epley on a set
    // that was never a single, and going for it is how people get hurt.
    expect(screen.getByText(/not a number to attempt/)).toBeTruthy();
  });

  it('says which reading the estimate came from', async () => {
    // An unrated set is read as though it went to failure; a rated one counts the reps you had left
    // on its last set and never reads below its best. The two are not comparable in the same way, so
    // the screen says which it used.
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5', rir: 2 }),
      entry({ date: ago(14), weight: 185, reps: '5,5,5', rir: 2 }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5', rir: 2 }),
    ]);
    await renderExercise();

    expect(await screen.findByText(/best set, with the reps you had left counted on your last/)).toBeTruthy();
  });

  it('says it read from the best set when nothing was rated', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5' }),
      entry({ date: ago(14), weight: 185, reps: '5,5,5' }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5' }),
    ]);
    await renderExercise();

    expect(await screen.findByText(/Epley estimate from your best set,/)).toBeTruthy();
    expect(screen.queryByText(/counted on your last/)).toBeNull();
  });

  it('says which sessions were rated when only some were', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5' }),
      entry({ date: ago(14), weight: 185, reps: '5,5,5', rir: 2 }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5', rir: 2 }),
    ]);
    await renderExercise();

    expect(await screen.findByText(/counted on your last where you rated the effort/)).toBeTruthy();
  });

  it('does not estimate a max off a bodyweight movement', async () => {
    // There is no load to put in the formula, and inventing one would produce a number that
    // moves for reasons that have nothing to do with you.
    mockParams = { name: 'Pull-ups' };
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(14), reps: '5,4,3' }),
      entry({ date: ago(7), reps: '5,5,4' }),
    ]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('YOUR HISTORY')).toBeTruthy());
    expect(screen.queryByText('ESTIMATED MAX')).toBeNull();
  });

  it('names the next rung off the assistance', async () => {
    // The complaint this answers: the assisted flag existed, the target existed, and nothing
    // said how you stop needing the chair. A weekly encounter with a target and no stated way
    // out of it is worse than either problem alone.
    mockParams = { name: 'Pull-ups' };
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(14), reps: '8,7,6', assisted: true }),
      entry({ date: ago(7), reps: '8,8,7', assisted: true }),
    ]);
    await renderExercise();

    expect(await screen.findByText('GETTING OFF THE ASSISTANCE')).toBeTruthy();
    expect(screen.getByText(/unassisted/i)).toBeTruthy();
  });

  it('has no ladder to offer on a barbell lift', async () => {
    // Assistance is not a thing you do to a deadlift.
    mocked.listLiftEntriesForExercise.mockResolvedValue([entry({ date: ago(7), weight: 225, reps: '5,5,5' })]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('YOUR HISTORY')).toBeTruthy());
    expect(screen.queryByText('GETTING OFF THE ASSISTANCE')).toBeNull();
  });

  it('does not read a deload session as strength lost', async () => {
    // Same weight, fewer sets, stopping short -- because the app said to. Read at face value
    // that is about a 5% drop, which is the app warning about its own prescription.
    const hardWeeks = [4, 3, 2, 1].flatMap((week) => [0, 2, 4].map((offset) => ago(week * 7 + offset)));
    const deloadWeek = [0, 2, 4].map((offset) => ago(offset));
    mocked.listAllLiftDates.mockResolvedValue([...hardWeeks, ...deloadWeek]);
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: hardWeeks[hardWeeks.length - 1], weight: 185, reps: '8,8,8' }),
      entry({ date: hardWeeks[hardWeeks.length - 2], weight: 185, reps: '8,8,8' }),
      entry({ date: hardWeeks[hardWeeks.length - 3], weight: 185, reps: '8,8,8' }),
      // The lighter week, which must not be counted.
      entry({ date: deloadWeek[0], weight: 185, reps: '6' }),
    ]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('ESTIMATED MAX')).toBeTruthy());
    // Three, not four: the deload session was left out rather than read as a drop.
    expect(screen.getAllByText(/across 3 sessions/)).toHaveLength(2);
    expect(screen.queryByText(/^Down /)).toBeNull();
  });

  describe('a window where only some sessions were rated', () => {
    // The trend compares the first session with the last, and a rated session reads higher than the same
    // sets unrated. Rate only the first of three identical sessions and it reads as a drop. The number
    // stays, as what was measured, but the screen says where it may come from and does not paint it as
    // a warning. The dashboard warning already judges such a window by the sets as logged (#35).
    const colorOf = (text: RegExp) => StyleSheet.flatten(screen.getByText(text).props.style).color;
    const warningColors = [Colors.light.danger, Colors.dark.danger];

    it('says the drop may come from the ratings, and what the sets alone say', async () => {
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: 2 }),
        entry({ date: ago(14), weight: 100, reps: '8', rir: null }),
        entry({ date: ago(7), weight: 100, reps: '8', rir: null }),
      ]);
      await renderExercise();

      expect(await screen.findByText(/Down 5\.0% across 3 sessions/)).toBeTruthy();
      expect(screen.getByText(/Only 1 of 3 sessions was rated/)).toBeTruthy();
      expect(screen.getByText(/by the sets as logged alone, it is holding steady/)).toBeTruthy();
      expect(warningColors).not.toContain(colorOf(/Down 5\.0%/));
    });

    it('keeps the warning colour when the ratings hide a fall the sets show', async () => {
      // 100, 97, 94 at the same reps is a fall as logged, and the dashboard warns on it. Rating only the
      // last session with three left makes the estimate read flat. The screen must not go quiet where
      // the dashboard speaks: it follows the sets as logged here too.
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: null }),
        entry({ date: ago(14), weight: 97, reps: '8', rir: null }),
        entry({ date: ago(7), weight: 94, reps: '8', rir: 3 }),
      ]);
      await renderExercise();

      expect(await screen.findByText(/Holding steady across 3 sessions/)).toBeTruthy();
      expect(screen.getByText(/by the sets as logged alone, it is down/)).toBeTruthy();
      expect(warningColors).toContain(colorOf(/Holding steady/));
    });

    it('says nothing extra, and keeps the warning colour, when the sets themselves fell', async () => {
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 225, reps: '5', rir: 2 }),
        entry({ date: ago(14), weight: 215, reps: '5', rir: null }),
        entry({ date: ago(7), weight: 205, reps: '5', rir: null }),
      ]);
      await renderExercise();

      expect(await screen.findByText(/^Down /)).toBeTruthy();
      expect(screen.queryByText(/were rated/)).toBeNull();
      expect(warningColors).toContain(colorOf(/^Down /));
    });

    it('trusts a window where every session was rated, even when the ratings alone move it', async () => {
      // Same weight, less in the tank each time: getting harder, and every session said so. That is
      // evidence and not an artefact, so no caveat and the warning colour stay.
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: 4 }),
        entry({ date: ago(14), weight: 100, reps: '8', rir: 2 }),
        entry({ date: ago(7), weight: 100, reps: '8', rir: 0 }),
      ]);
      await renderExercise();

      expect(await screen.findByText(/^Down /)).toBeTruthy();
      expect(screen.queryByText(/were rated/)).toBeNull();
      expect(warningColors).toContain(colorOf(/^Down /));
    });

    it('leaves a window that is all rated, or none, as it was', async () => {
      mocked.listLiftEntriesForExercise.mockResolvedValue(
        [225, 215, 205].map((weight, i) => entry({ date: ago(21 - i * 7), weight, reps: '5', rir: 2 }))
      );
      await renderExercise();

      expect(await screen.findByText(/^Down /)).toBeTruthy();
      expect(screen.queryByText(/were rated/)).toBeNull();
      expect(warningColors).toContain(colorOf(/^Down /));
    });
  });

  it('shows every set you logged, most recent first', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(7), weight: 205, reps: '5,5,5' }),
      entry({ date: ago(14), weight: 195, reps: '5,5,5' }),
    ]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('YOUR HISTORY')).toBeTruthy());
    expect(screen.getByText(/205 lb/)).toBeTruthy();
    expect(screen.getByText(/195 lb/)).toBeTruthy();
  });
});

describe('when the history cannot be loaded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  const FAILED = /Couldn.t load your history/;

  it('says so, and does not claim that nothing has been logged', async () => {
    mocked.listLiftEntriesForExercise.mockRejectedValue(new Error('database is locked'));
    await renderExercise();

    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.queryByText(/Nothing logged yet/)).toBeNull();
  });

  it('keeps the instructions, which do not depend on the database', async () => {
    mocked.listLiftEntriesForExercise.mockRejectedValue(new Error('database is locked'));
    await renderExercise();

    expect(await screen.findByText('HOW TO DO IT')).toBeTruthy();
  });

  it('does not talk about saving, since nothing here is written', async () => {
    mocked.listLiftEntriesForExercise.mockRejectedValue(new Error('database is locked'));
    await renderExercise();
    await screen.findByText(FAILED);

    expect(screen.getByText('Nothing was changed.')).toBeTruthy();
    expect(screen.queryByText(/saving is paused/)).toBeNull();
  });

  it('shows the sets after Try again, once the read works', async () => {
    mocked.listLiftEntriesForExercise.mockRejectedValueOnce(new Error('database is locked'));
    mocked.listLiftEntriesForExercise.mockResolvedValue([entry({ date: ago(10), weight: 225, reps: '5,5,5' })]);
    await renderExercise();

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(screen.getByText(/225 lb/)).toBeTruthy());
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it('says nothing is logged when the read worked and there was nothing', async () => {
    await renderExercise();

    expect(await screen.findByText(/Nothing logged yet/)).toBeTruthy();
    expect(screen.queryByText(FAILED)).toBeNull();
  });
});
