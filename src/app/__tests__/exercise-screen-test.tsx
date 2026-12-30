import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { subDays } from 'date-fns';

import ExerciseScreen from '@/app/exercise';
import { exerciseByName } from '@/constants/exercises';
import { Colors } from '@/constants/theme';
import * as queries from '@/db/queries';
import type { LiftEntry } from '@/db/schema';
import { toDateKey } from '@/lib/calculations';
import { formatDay } from '@/lib/dates';
import { serializeWrite } from '@/db/write-queue';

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

    expect(await screen.findByText('How to do it')).toBeTruthy();
    const deadlift = exerciseByName('Barbell Deadlift')!;
    expect(screen.getByText('Watch for')).toBeTruthy();
    // Closed until asked: the estimate and the sets come first.
    expect(screen.getByText(`${deadlift.cues.length} cues`)).toBeTruthy();
    expect(screen.queryByText(deadlift.cues[0])).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: /^How to do it/ }));
    expect(screen.getByRole('button', { name: /^How to do it/ }).props.accessibilityState.expanded).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: /^Watch for/ }));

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

    expect(await screen.findByText('Estimated max')).toBeTruthy();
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

    // Mixed readings are not compared: the sets as logged are used and the ratings are left out.
    expect(await screen.findByText(/best set as logged/)).toBeTruthy();
    expect(screen.getByText(/ratings are left out/)).toBeTruthy();
  });

  it('says Today does not warn when only the ratings read as a fall', async () => {
    // Same weight and reps, a little less in the tank each time: every session rated, so the card reads it as
    // getting harder, but the warning goes by the sets as logged and they did not fall.
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5', rir: 4 }),
      entry({ date: ago(14), weight: 185, reps: '5,5,5', rir: 2 }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5', rir: 0 }),
    ]);
    await renderExercise();

    expect(await screen.findByText(/the sets as logged did not fall, so Today does not warn/)).toBeTruthy();
  });

  it('adds no such note when the sets as logged fell', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 205, reps: '5,5,5', rir: 2 }),
      entry({ date: ago(14), weight: 195, reps: '5,5,5', rir: 2 }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5', rir: 2 }),
    ]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('Your history')).toBeTruthy());
    expect(screen.queryByText(/does not warn/)).toBeNull();
  });

  it('adds no such note when the ratings read as a rise, or the window is mixed', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5', rir: 0 }),
      entry({ date: ago(14), weight: 185, reps: '5,5,5', rir: 2 }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5', rir: 4 }),
    ]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('Your history')).toBeTruthy());
    expect(screen.queryByText(/does not warn/)).toBeNull();
  });

  it('leaves a mixed window to its own note', async () => {
    // Rated first, then two unrated: the ratings alone would read as a fall, and the card already goes by the sets.
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5', rir: 4 }),
      entry({ date: ago(14), weight: 185, reps: '5,5,5' }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5' }),
    ]);
    await renderExercise();

    expect(await screen.findByText(/Only 1 of 3 sessions was rated/)).toBeTruthy();
    expect(screen.queryByText(/does not warn/)).toBeNull();
  });

  it('adds no such note when nothing was rated', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5,5,5' }),
      entry({ date: ago(14), weight: 185, reps: '5,5,5' }),
      entry({ date: ago(7), weight: 185, reps: '5,5,5' }),
    ]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('Your history')).toBeTruthy());
    expect(screen.queryByText(/does not warn/)).toBeNull();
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

    await waitFor(() => expect(screen.getByText('Your history')).toBeTruthy());
    expect(screen.queryByText('Estimated max')).toBeNull();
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

    expect(await screen.findByText('Getting off the assistance')).toBeTruthy();
    expect(screen.getByText(/unassisted/i)).toBeTruthy();
  });

  it('has no ladder to offer on a barbell lift', async () => {
    // Assistance is not a thing you do to a deadlift.
    mocked.listLiftEntriesForExercise.mockResolvedValue([entry({ date: ago(7), weight: 225, reps: '5,5,5' })]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('Your history')).toBeTruthy());
    expect(screen.queryByText('Getting off the assistance')).toBeNull();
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

    await waitFor(() => expect(screen.getByText('Estimated max')).toBeTruthy());
    // Three, not four: the deload session was left out rather than read as a drop.
    expect(screen.getAllByText(/across 3 sessions/)).toHaveLength(2);
    expect(screen.queryByText(/^Down /)).toBeNull();
  });

  describe('a window where only some sessions were rated', () => {
    // The trend compares the first session with the last, and a rated session reads higher than the same
    // sets unrated, so a rating in only some sessions can invent a drop, a rise, or hide a fall. In such a
    // window the number, the headline, the colour and the "best" line all go by the sets as logged, the
    // rule the dashboard warning follows (#35), and the rated reading is offered in a line of its own.
    const colorOf = (text: RegExp) => StyleSheet.flatten(screen.getByText(text).props.style).color;
    const red = [Colors.light.danger, Colors.dark.danger];
    const green = [Colors.light.accent, Colors.dark.accent];
    const neutral = [Colors.light.textSecondary, Colors.dark.textSecondary];

    it('headlines the sets as logged, and offers what the ratings would say', async () => {
      // Identical sets, only the first rated: the ratings alone make it read as a drop.
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: 2 }),
        entry({ date: ago(14), weight: 100, reps: '8', rir: null }),
        entry({ date: ago(7), weight: 100, reps: '8', rir: null }),
      ]);
      await renderExercise();

      expect(await screen.findByText('Holding steady across 3 sessions')).toBeTruthy();
      expect(screen.queryByText(/^Down /)).toBeNull();
      expect(neutral).toContain(colorOf(/Holding steady/));
      expect(screen.getByText(/Only 1 of 3 sessions was rated/)).toBeTruthy();
      expect(screen.getByText(/With your ratings counted it would read down 5\.0% across 3 sessions/)).toBeTruthy();
    });

    it('does not let ratings hide a fall: the headline says down, in red, as the dashboard does', async () => {
      // 100, 98, 94 as logged is a fall of 6%. Rating only the last with four left makes the estimate rise.
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: null }),
        entry({ date: ago(14), weight: 98, reps: '8', rir: null }),
        entry({ date: ago(7), weight: 94, reps: '8', rir: 4 }),
      ]);
      await renderExercise();

      expect(await screen.findByText('Down 6.0% across 3 sessions')).toBeTruthy();
      expect(screen.queryByText(/^Up /)).toBeNull();
      expect(red).toContain(colorOf(/^Down /));
      expect(screen.getByText(/With your ratings counted it would read up 3\.9% across 3 sessions/)).toBeTruthy();
      // The big number and the best are the sets as logged too: 94 x 8 is 119, not the rated 132, and the
      // 100 x 8 start (127) is what has been given back.
      expect(screen.getByText('119')).toBeTruthy();
      expect(screen.queryByText('132')).toBeNull();
      expect(screen.getByText(/Best in this window was 127 lb/)).toBeTruthy();
    });

    it('does not let ratings invent a drop: a rise as logged reads as one', async () => {
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: 3 }),
        entry({ date: ago(14), weight: 104, reps: '8', rir: null }),
        entry({ date: ago(7), weight: 104, reps: '8', rir: null }),
      ]);
      await renderExercise();

      expect(await screen.findByText('Up 4.0% across 3 sessions')).toBeTruthy();
      expect(green).toContain(colorOf(/^Up /));
      expect(screen.getByText(/With your ratings counted it would read down 3\.6% across 3 sessions/)).toBeTruthy();
    });

    it('takes the estimated max and the best-in-window line from the sets as logged too', async () => {
      // 100 x 8 at three left reads as 11 reps for the first session; as logged it is 8. The big number and
      // the "best" must not carry the rated figure that the headline has just set aside.
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: 3 }),
        entry({ date: ago(14), weight: 104, reps: '8', rir: null }),
        entry({ date: ago(7), weight: 100, reps: '8', rir: null }),
      ]);
      await renderExercise();

      await screen.findByText('Estimated max');
      expect(screen.getByText('127')).toBeTruthy(); // 100 x 8 as logged
      expect(screen.getByText(/Best in this window was 132 lb/)).toBeTruthy(); // 104 x 8, not the rated 137
    });

    it('says "were" when more than one session was rated, and keeps the reading in the middle of the sentence', async () => {
      // Two rated at three left, one not: the ratings alone read down, the sets as logged read flat.
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: 3 }),
        entry({ date: ago(14), weight: 100, reps: '8', rir: 3 }),
        entry({ date: ago(7), weight: 100, reps: '8', rir: null }),
      ]);
      await renderExercise();

      expect(await screen.findByText(/Only 2 of 3 sessions were rated/)).toBeTruthy();
      expect(screen.queryByText(/sessions was rated/)).toBeNull();
    });

    it('counts the sessions in a flat headline rather than saying three', async () => {
      mocked.listLiftEntriesForExercise.mockResolvedValue(
        [0, 1, 2, 3].map((i) => entry({ date: ago(28 - i * 7), weight: 100, reps: '8' }))
      );
      await renderExercise();

      expect(await screen.findByText('Holding steady across 4 sessions')).toBeTruthy();
    });

    it('says nothing extra when the sets as logged and the ratings agree', async () => {
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 225, reps: '5', rir: 2 }),
        entry({ date: ago(14), weight: 215, reps: '5', rir: null }),
        entry({ date: ago(7), weight: 205, reps: '5', rir: null }),
      ]);
      await renderExercise();

      expect(await screen.findByText(/^Down /)).toBeTruthy();
      expect(screen.queryByText(/With your ratings counted/)).toBeNull();
      expect(red).toContain(colorOf(/^Down /));
    });

    it('trusts a window where every session was rated, even when the ratings alone move it', async () => {
      // Same weight, less in the tank each time: getting harder, and every session said so. That is
      // evidence and not an artefact, so the rated reading is the headline and nothing is added.
      mocked.listLiftEntriesForExercise.mockResolvedValue([
        entry({ date: ago(21), weight: 100, reps: '8', rir: 4 }),
        entry({ date: ago(14), weight: 100, reps: '8', rir: 2 }),
        entry({ date: ago(7), weight: 100, reps: '8', rir: 0 }),
      ]);
      await renderExercise();

      expect(await screen.findByText(/^Down /)).toBeTruthy();
      expect(screen.queryByText(/sessions was rated|With your ratings counted/)).toBeNull();
      expect(red).toContain(colorOf(/^Down /));
    });

    it('leaves a window where nothing was rated as it was', async () => {
      mocked.listLiftEntriesForExercise.mockResolvedValue(
        [225, 215, 205].map((weight, i) => entry({ date: ago(21 - i * 7), weight, reps: '5' }))
      );
      await renderExercise();

      expect(await screen.findByText(/^Down /)).toBeTruthy();
      expect(screen.queryByText(/sessions was rated|With your ratings counted/)).toBeNull();
      expect(red).toContain(colorOf(/^Down /));
    });
  });

  it('puts the date, the assistance and the effort under the sets', async () => {
    mockParams = { name: 'Pull-ups' };
    mocked.listLiftEntriesForExercise.mockResolvedValue([entry({ date: ago(7), reps: '8,8,7', assisted: true, rir: 2 })]);
    await renderExercise();

    expect(await screen.findByText('8,8,7')).toBeTruthy();
    expect(screen.getByText(`${formatDay(ago(7), { year: true })}, assisted, 2 left`)).toBeTruthy();
  });

  it('draws the estimate across the sessions, and says it in words', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 185, reps: '5' }),
      entry({ date: ago(14), weight: 195, reps: '5' }),
      entry({ date: ago(7), weight: 205, reps: '5' }),
    ]);
    await renderExercise();

    expect(await screen.findByLabelText('Estimated max over 3 sessions, from 216 to 239 pounds')).toBeTruthy();
  });

  /** The sparkline's heights, top of the chart being 0. */
  async function lineHeights(weights: number[]): Promise<number[]> {
    mocked.listLiftEntriesForExercise.mockResolvedValue(
      weights.map((weight, i) => entry({ date: ago((weights.length - i) * 7), weight, reps: '5' }))
    );
    await renderExercise();
    await screen.findByText('Estimated max');
    const paths: string[] = [];
    const walk = (node: any) => {
      if (!node || typeof node === 'string') return;
      if (Array.isArray(node)) return node.forEach(walk);
      if (node.type === 'RNSVGPath' && node.props.d) paths.push(node.props.d);
      walk(node.children);
    };
    walk(screen.toJSON());
    const numbers = paths[0].replace('M', '').trim().split(/[ ,]+/).map(Number);
    return numbers.filter((_, i) => i % 2 === 1);
  }

  it('draws a rise going up', async () => {
    const [first, , last] = await lineHeights([185, 195, 205]);
    expect(last).toBeLessThan(first);
  });

  it('keeps a wobble small, rather than stretching it to the full height', async () => {
    // About 1%, which the headline calls holding steady. The chart is 70 tall.
    const heights = await lineHeights([200, 201, 202]);
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(10);
  });

  it('draws an unchanged estimate across the middle', async () => {
    const heights = await lineHeights([200, 200, 200]);
    expect(heights).toHaveLength(3);
    for (const y of heights) expect(y).toBeCloseTo(35);
  });

  it('closes an opened row again', async () => {
    const deadlift = exerciseByName('Barbell Deadlift')!;
    await renderExercise();

    await fireEvent.press(await screen.findByRole('button', { name: /^Watch for/ }));
    await fireEvent.press(screen.getByRole('button', { name: /^Watch for/ }));

    expect(screen.queryByText(deadlift.cues[0])).toBeNull();
  });

  it('draws the sets as logged when only some sessions were rated', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(21), weight: 100, reps: '8', rir: 3 }),
      entry({ date: ago(14), weight: 104, reps: '8' }),
      entry({ date: ago(7), weight: 100, reps: '8' }),
    ]);
    await renderExercise();

    expect(await screen.findByLabelText('Estimated max over 3 sessions, from 127 to 127 pounds')).toBeTruthy();
  });

  it('shows every set you logged, most recent first', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(7), weight: 205, reps: '5,5,5' }),
      entry({ date: ago(14), weight: 195, reps: '5,5,5' }),
    ]);
    await renderExercise();

    await waitFor(() => expect(screen.getByText('Your history')).toBeTruthy());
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

    expect(await screen.findByText('How to do it')).toBeTruthy();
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

it('reads wait their turn behind a restore (item 46b)', async () => {
  let release = () => {};
  void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
  await render(<ExerciseScreen />);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocked.listLiftEntriesForExercise).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(mocked.listLiftEntriesForExercise).toHaveBeenCalled());
});

describe('two programs on one date (item 30a)', () => {
  it('names the program on that date’s rows only', async () => {
    mocked.listLiftEntriesForExercise.mockResolvedValue([
      entry({ date: ago(1), weight: 225, reps: '5', dayType: 'Full Body' }),
      entry({ date: ago(1), weight: 135, reps: '5', dayType: 'Lower Body' }),
      entry({ date: ago(3), weight: 215, reps: '5', dayType: 'Full Body' }),
    ]);
    await renderExercise();

    const year = { year: true };
    expect(await screen.findByText(`${formatDay(ago(1), year)}, Full Body`)).toBeTruthy();
    expect(screen.getByText(`${formatDay(ago(1), year)}, Lower Body`)).toBeTruthy();
    expect(screen.getByText(formatDay(ago(3), year))).toBeTruthy();
  });
});
