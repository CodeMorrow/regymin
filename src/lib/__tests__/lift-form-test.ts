import { exerciseByName, exercisesFor } from '@/constants/exercises';
import { BLANK_INPUT, inputFor, liftRowFor, storedCut, storedSwaps, type ExerciseInput } from '@/lib/lift-form';

const DATE = '2026-11-09';

function rowFor(input: Partial<ExerciseInput> | undefined, over: Partial<Parameters<typeof liftRowFor>[0]> = {}) {
  return liftRowFor({
    date: DATE,
    dayType: 'Full Body',
    variation: 'A',
    exerciseName: 'Goblet Squat',
    input: input === undefined ? undefined : { ...BLANK_INPUT, ...input },
    ...over,
  });
}

describe('BLANK_INPUT', () => {
  it('is an exercise with nothing entered against it', () => {
    expect(BLANK_INPUT).toEqual({ weight: '', reps: '', assisted: false, rir: '' });
  });
});

describe('liftRowFor: whether there is a row', () => {
  it('has none when nothing was entered', () => {
    expect(rowFor({})).toBeNull();
  });

  it('treats an exercise nobody typed into as blank', () => {
    // A swapped-in exercise has no key in the inputs until it is typed into.
    expect(rowFor(undefined)).toBeNull();
  });

  it('has none for a rating on its own', () => {
    // Reps are the signal that work happened; an effort chip with nothing beside it is a tap.
    expect(rowFor({ rir: '2' })).toBeNull();
    expect(rowFor({ rir: '0' })).toBeNull();
  });

  it('has a row for assisted on its own', () => {
    expect(rowFor({ assisted: true })).toEqual({
      date: DATE,
      dayType: 'Full Body',
      exerciseName: 'Goblet Squat',
      weight: null,
      loadLabel: null,
      reps: null,
      variation: 'A',
      assisted: true,
      rir: null,
    });
  });

  it('has a row for reps alone', () => {
    expect(rowFor({ reps: '8,8,7' })).toMatchObject({ reps: '8,8,7', weight: null });
  });

  it('has a row for a weight alone', () => {
    expect(rowFor({ weight: '135' })).toMatchObject({ weight: 135, reps: null });
  });

  it('counts a weight of zero as entered', () => {
    expect(rowFor({ weight: '0' })).toMatchObject({ weight: 0 });
  });
});

describe('liftRowFor: which column the load goes in', () => {
  it('puts a weight in the numeric column', () => {
    expect(rowFor({ weight: '135.5', reps: '5' })).toMatchObject({ weight: 135.5, loadLabel: null });
  });

  it('puts a band in the label column and never the numeric one', () => {
    expect(exerciseByName('Band Pull-Aparts')?.load).toBe('band');
    const row = rowFor({ weight: 'Green', reps: '15' }, { exerciseName: 'Band Pull-Aparts', dayType: 'Mobility' });
    expect(row).toMatchObject({ weight: null, loadLabel: 'Green' });
  });

  it('keeps a band typed as a number as text', () => {
    // A level is a label, not a quantity: parsing it would put it among the pounds.
    const row = rowFor({ weight: '25', reps: '15' }, { exerciseName: 'Band Pull-Aparts' });
    expect(row).toMatchObject({ weight: null, loadLabel: '25' });
  });

  it('has no label for a band left blank', () => {
    expect(rowFor({ reps: '15' }, { exerciseName: 'Band Pull-Aparts' })).toMatchObject({
      weight: null,
      loadLabel: null,
    });
  });

  it('never labels an exercise that is not a band', () => {
    // Plank is loaded by nothing; whatever is typed in the weight box is read as a number.
    expect(exerciseByName('Plank')?.load).toBe('none');
    expect(rowFor({ weight: '10', reps: '45s' }, { exerciseName: 'Plank' })).toMatchObject({
      weight: 10,
      loadLabel: null,
    });
  });

  it('reads an exercise it does not know as pounds', () => {
    expect(rowFor({ weight: '50', reps: '10' }, { exerciseName: 'Some Swapped-In Lift' })).toMatchObject({
      weight: 50,
      loadLabel: null,
    });
  });

  it('stores nothing numeric for text that is not a number', () => {
    expect(rowFor({ weight: 'abc', reps: '5' })).toMatchObject({ weight: null, reps: '5' });
  });
});

describe('liftRowFor: effort', () => {
  it('keeps unrated as null, which is not zero', () => {
    // Zero is the claim that the set went to failure, which the estimate reads as maximal.
    expect(rowFor({ reps: '5', rir: '' })).toMatchObject({ rir: null });
  });

  it('keeps a zero as zero', () => {
    expect(rowFor({ reps: '5', rir: '0' })).toMatchObject({ rir: 0 });
  });

  it('reads the rating as a whole number', () => {
    expect(rowFor({ reps: '5', rir: '2.5' })).toMatchObject({ rir: 2 });
  });

  it('keeps a rating beside reps', () => {
    expect(rowFor({ reps: '5', rir: '3' })).toMatchObject({ rir: 3 });
  });
});

describe('liftRowFor: the row it describes', () => {
  it('carries the date, program and exercise it was given', () => {
    const row = rowFor({ reps: '5' }, { date: '2026-11-10', dayType: 'Posterior', exerciseName: 'Barbell Deadlift' });
    expect(row).toMatchObject({ date: '2026-11-10', dayType: 'Posterior', exerciseName: 'Barbell Deadlift' });
  });

  it('has no id, which the database assigns', () => {
    expect(rowFor({ reps: '5' })).not.toHaveProperty('id');
  });

  it('records the variation for a scheduled program', () => {
    expect(rowFor({ reps: '5' }, { dayType: 'Full Body', variation: 'B' })).toMatchObject({ variation: 'B' });
    expect(rowFor({ reps: '5' }, { dayType: 'Push/Pull', variation: 'C' })).toMatchObject({ variation: 'C' });
  });

  it('records no variation for Mobility or Core, which have none', () => {
    expect(rowFor({ reps: '5' }, { dayType: 'Mobility', variation: 'B' })).toMatchObject({ variation: null });
    expect(rowFor({ reps: '5' }, { dayType: 'Core', variation: 'B' })).toMatchObject({ variation: null });
  });
});

describe('storedSwaps', () => {
  const plan = exercisesFor('Full Body', 'A'); // RDL (DB) is the only hinge
  const row = (exerciseName: string, variation: 'A' | 'B' | null = 'A') => ({ exerciseName, variation });

  it('puts a saved swap in the unlogged slot of its movement pattern', () => {
    expect(storedSwaps(plan, [row('Glute Bridge')], 'A')).toEqual({ 'RDL (DB)': 'Glute Bridge' });
    expect(storedSwaps(plan, [row('Glute Bridge', null)], 'A')).toEqual({ 'RDL (DB)': 'Glute Bridge' });
  });

  it('leaves a row unplaced when its slot was logged too, or is already taken', () => {
    expect(storedSwaps(plan, [row('Glute Bridge'), row('RDL (DB)')], 'A')).toEqual({});
    expect(storedSwaps(plan, [row('Glute Bridge'), row('RDL (barbell)')], 'A')).toEqual({
      'RDL (DB)': 'Glute Bridge',
    });
  });

  it('never moves an exercise the plan already has', () => {
    const twoHinges = [...plan, { name: 'Glute Bridge', targetSets: 3, targetReps: '10' }];
    expect(storedSwaps(twoHinges, [row('RDL (DB)')], 'A')).toEqual({});
  });

  it('leaves another cut and an unknown name unplaced', () => {
    expect(storedSwaps(plan, [row('Glute Bridge', 'B'), row('Old Lift')], 'A')).toEqual({});
  });
});

describe('inputFor', () => {
  const row = { date: DATE, dayType: 'Full Body' as const, exerciseName: 'X', variation: null };

  it('fills the fields from a row, a band in the weight field', () => {
    expect(inputFor({ ...row, weight: 55, loadLabel: null, reps: '8', assisted: true, rir: 0 })).toEqual({
      weight: '55', reps: '8', assisted: true, rir: '0',
    });
    expect(inputFor({ ...row, weight: null, loadLabel: 'Green', reps: null, assisted: false, rir: null })).toEqual({
      weight: 'Green', reps: '', assisted: false, rir: '',
    });
  });
});

describe('storedCut', () => {
  it('keeps the current cut if anything was logged under it, else takes the logged one', () => {
    expect(storedCut([], 'A')).toBe('A');
    expect(storedCut([{ variation: null }], 'A')).toBe('A');
    expect(storedCut([{ variation: null }, { variation: 'B' }], 'A')).toBe('B');
    expect(storedCut([{ variation: 'B' }, { variation: 'A' }], 'A')).toBe('A');
  });
});
