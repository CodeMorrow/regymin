import {
  COUNTING_KEYS,
  LOG_FIELD_KEYS,
  blankDailyEntry,
  describeStillCounting,
  entryToForm,
  formToPatch,
  logFormProblem,
  healthFilledKeys,
  healthTotalsStillCounting,
  type HealthKey,
  type LogForm,
} from '@/lib/log-form';
import { makeEntry } from './fixtures';

const DATE = '2026-11-09';

function blankForm(over: Partial<LogForm> = {}): LogForm {
  return {
    values: { weight: '', waistInches: '', calories: '', protein: '', water: '', sleepHours: '', steps: '' },
    workoutType: 'Rest/Walk',
    workoutChosen: true,
    energy: '',
    sleepQuality: '',
    lifeHappened: false,
    runDistance: '',
    runDuration: '',
    runEffort: '',
    notes: '',
    ...over,
  };
}

describe('blankDailyEntry', () => {
  it('is an entry with a date and nothing else recorded', () => {
    expect(blankDailyEntry(DATE)).toEqual(makeEntry(DATE));
  });
});

describe('entryToForm', () => {
  it('shows an empty day as empty fields and the default workout', () => {
    expect(entryToForm(blankDailyEntry(DATE), 'Full Body')).toEqual(
      blankForm({ workoutType: 'Full Body', workoutChosen: false })
    );
  });

  it('writes every stored number as text', () => {
    const entry = makeEntry(DATE, {
      weight: 201.4,
      waistInches: 34.5,
      calories: 2100,
      protein: 160,
      water: 80,
      sleepHours: 7.5,
      steps: 9000,
      energyRating: 4,
      sleepQuality: 2,
    });
    const form = entryToForm(entry, 'Rest/Walk');
    expect(form.values).toEqual({
      weight: '201.4',
      waistInches: '34.5',
      calories: '2100',
      protein: '160',
      water: '80',
      sleepHours: '7.5',
      steps: '9000',
    });
    expect(form.energy).toBe('4');
    expect(form.sleepQuality).toBe('2');
  });

  it('keeps a zero, which is a value and not an absence', () => {
    const form = entryToForm(makeEntry(DATE, { steps: 0, energyRating: 0 }), 'Rest/Walk');
    expect(form.values.steps).toBe('0');
    expect(form.energy).toBe('0');
  });

  it('prefers the stored workout over the default', () => {
    expect(entryToForm(makeEntry(DATE, { workoutType: 'Run' }), 'Full Body').workoutType).toBe('Run');
  });

  it('shows a stored run duration as a clock and a missing note as empty', () => {
    const form = entryToForm(makeEntry(DATE, { runDistanceMi: 3.1, runDurationSec: 1782 }), 'Run');
    expect(form.runDistance).toBe('3.1');
    expect(form.runDuration).toBe('29:42');
    expect(form.notes).toBe('');
  });

  it('carries the flag and the note', () => {
    const form = entryToForm(makeEntry(DATE, { lifeHappened: true, notes: 'travel' }), 'Rest/Walk');
    expect(form.lifeHappened).toBe(true);
    expect(form.notes).toBe('travel');
  });
});

describe('formToPatch', () => {
  it('never contains a finisher, which the wheel owns', () => {
    expect('finisher' in formToPatch(DATE, blankForm())).toBe(false);
  });

  it('turns an empty form into nulls, keeping the date, workout and flag', () => {
    expect(formToPatch(DATE, blankForm({ workoutType: 'Run' }))).toEqual({
      date: DATE,
      weight: null,
      waistInches: null,
      calories: null,
      protein: null,
      water: null,
      sleepHours: null,
      steps: null,
      energyRating: null,
      sleepQuality: null,
      lifeHappened: false,
      workoutType: 'Run',
      runDistanceMi: null,
      runDurationSec: null,
      runEffort: null,
      notes: null,
    });
  });

  it('reads calories, protein and steps as whole numbers and the rest as measurements', () => {
    const patch = formToPatch(
      DATE,
      blankForm({
        values: {
          weight: '185.4',
          waistInches: '34.5',
          calories: '2100.7',
          protein: '150.9',
          water: '64.5',
          sleepHours: '7.5',
          steps: '8000.9',
        },
      })
    );
    expect(patch).toMatchObject({
      weight: 185.4,
      waistInches: 34.5,
      calories: 2100,
      protein: 150,
      water: 64.5,
      sleepHours: 7.5,
      steps: 8000,
    });
  });

  it('reads the ratings as whole numbers and an unrated one as null', () => {
    expect(formToPatch(DATE, blankForm({ energy: '3', sleepQuality: '5' }))).toMatchObject({
      energyRating: 3,
      sleepQuality: 5,
    });
    // Whole numbers even from a stray decimal: the scale has no 3.7.
    expect(formToPatch(DATE, blankForm({ energy: '3.7', sleepQuality: '4.2' }))).toMatchObject({
      energyRating: 3,
      sleepQuality: 4,
    });
    expect(formToPatch(DATE, blankForm({ energy: '', sleepQuality: '' }))).toMatchObject({
      energyRating: null,
      sleepQuality: null,
    });
  });

  it('saves an empty note as null and a real one as typed', () => {
    expect(formToPatch(DATE, blankForm({ notes: '' })).notes).toBeNull();
    expect(formToPatch(DATE, blankForm({ notes: 'knee sore' })).notes).toBe('knee sore');
  });

  it('reads the run distance as a measurement and the duration as a clock or minutes', () => {
    expect(formToPatch(DATE, blankForm({ runDistance: '3.1', runDuration: '29:42' }))).toMatchObject({
      runDistanceMi: 3.1,
      runDurationSec: 1782,
    });
    // A bare number is minutes.
    expect(formToPatch(DATE, blankForm({ runDuration: '30' })).runDurationSec).toBe(1800);
  });

  it('carries the flag and the workout through', () => {
    expect(formToPatch(DATE, blankForm({ lifeHappened: true, workoutType: 'Posterior' }))).toMatchObject({
      lifeHappened: true,
      workoutType: 'Posterior',
    });
  });

  it('writes back what it was shown', () => {
    const entry = makeEntry(DATE, {
      weight: 201.4,
      calories: 2100,
      protein: 160,
      steps: 9000,
      energyRating: 4,
      runDistanceMi: 3.1,
      runDurationSec: 1782,
      workoutType: 'Run',
      notes: 'ok',
    });
    const { finisher: _finisher, ...expected } = entry;
    expect(formToPatch(DATE, entryToForm(entry, 'Rest/Walk'))).toEqual(expected);
  });
});

describe('healthFilledKeys', () => {
  it('is empty when Health added nothing', () => {
    const stored = makeEntry(DATE, { weight: 200 });
    expect(healthFilledKeys(stored, stored).size).toBe(0);
  });

  it.each(LOG_FIELD_KEYS)('names %s when it was blank and Health supplied it', (key) => {
    const merged = makeEntry(DATE, { [key]: 5 });
    expect([...healthFilledKeys(makeEntry(DATE), merged)]).toEqual([key]);
  });

  it('names the run distance and duration', () => {
    const merged = makeEntry(DATE, { runDistanceMi: 3, runDurationSec: 1800 });
    expect([...healthFilledKeys(makeEntry(DATE), merged)].sort()).toEqual(['runDistance', 'runDuration']);
  });

  it('does not name a value you had already entered', () => {
    const stored = makeEntry(DATE, { weight: 200, runDistanceMi: 2, runDurationSec: 900 });
    const merged = makeEntry(DATE, { weight: 200, steps: 7000, runDistanceMi: 2, runDurationSec: 900 });
    expect([...healthFilledKeys(stored, merged)]).toEqual(['steps']);
  });

  it('does not name a field Health left blank', () => {
    expect(healthFilledKeys(makeEntry(DATE), makeEntry(DATE)).size).toBe(0);
  });
});

// Item 31: a day's calories, protein, water, steps and runs keep growing until it is over. Saving
// the day at 7am wrote the 7am totals and Health, which only fills blanks, never updated them.
describe('healthTotalsStillCounting', () => {
  const TODAY = '2026-11-09';
  const set = (...keys: HealthKey[]) => new Set<HealthKey>(keys);

  it.each(COUNTING_KEYS)('counts %s while the day is not over', (key) => {
    expect([...healthTotalsStillCounting(TODAY, TODAY, set(key))]).toEqual([key]);
  });

  it('counts exactly the running totals, and nothing else', () => {
    // Named here rather than read back from the constant, so dropping or adding one fails.
    expect([...COUNTING_KEYS]).toEqual(['calories', 'protein', 'water', 'steps', 'runDistance', 'runDuration']);
  });

  it('is empty for a day that is over, whose totals are final', () => {
    expect(healthTotalsStillCounting('2026-11-08', TODAY, set(...COUNTING_KEYS)).size).toBe(0);
  });

  it('is empty for a later day too, since only today is still counting', () => {
    expect(healthTotalsStillCounting('2026-11-10', TODAY, set(...COUNTING_KEYS)).size).toBe(0);
  });

  it('leaves out a weigh-in and last night\'s sleep, which are complete when they arrive', () => {
    expect(healthTotalsStillCounting(TODAY, TODAY, set('weight', 'sleepHours')).size).toBe(0);
  });

  it('only names what actually came from Health', () => {
    // A total you typed over is no longer in the set, and is saved like anything you typed.
    expect([...healthTotalsStillCounting(TODAY, TODAY, set('steps', 'weight'))]).toEqual(['steps']);
  });

  it('is empty when nothing came from Health', () => {
    expect(healthTotalsStillCounting(TODAY, TODAY, set()).size).toBe(0);
  });
});

describe('formToPatch, leaving out what is still counting', () => {
  const full = blankForm({
    values: { weight: '201.4', waistInches: '', calories: '450', protein: '30', water: '20', sleepHours: '7.5', steps: '1200' },
    runDistance: '3.1',
    runDuration: '29:42',
  });

  it('writes everything when nothing is left out', () => {
    expect(formToPatch(DATE, full)).toMatchObject({
      calories: 450, protein: 30, water: 20, steps: 1200, runDistanceMi: 3.1, runDurationSec: 1782,
    });
  });

  it.each([
    ['calories', 'calories'],
    ['protein', 'protein'],
    ['water', 'water'],
    ['steps', 'steps'],
    ['runDistance', 'runDistanceMi'],
    ['runDuration', 'runDurationSec'],
  ] as const)('does not mention %s at all, rather than writing it as blank', (key, column) => {
    const patch = formToPatch(DATE, full, new Set<HealthKey>([key]));
    // Absent is "not mine to write": the stored value, blank or not, is left alone. Null would erase it.
    expect(column in patch).toBe(false);
  });

  it('still writes everything else', () => {
    const patch = formToPatch(DATE, full, new Set<HealthKey>(['calories', 'steps']));
    expect(patch).toMatchObject({ weight: 201.4, protein: 30, water: 20, sleepHours: 7.5, runDistanceMi: 3.1 });
    expect('calories' in patch).toBe(false);
    expect('steps' in patch).toBe(false);
  });

  it('never contains a finisher, left out or not', () => {
    expect('finisher' in formToPatch(DATE, full, new Set<HealthKey>(COUNTING_KEYS))).toBe(false);
  });
});

describe('describeStillCounting', () => {
  const set = (...keys: HealthKey[]) => new Set<HealthKey>(keys);

  it('has nothing to say when nothing is left out', () => {
    expect(describeStillCounting(set())).toBeNull();
  });

  it('names one', () => {
    expect(describeStillCounting(set('steps'))).toBe(
      'Today is still counting, so Save leaves out the steps from Health. Save this day again once it is over to keep them.'
    );
  });

  it('joins two and three or more in plain words, in a fixed order', () => {
    expect(describeStillCounting(set('steps', 'calories'))).toContain('the calories and steps from Health');
    expect(describeStillCounting(set('runDuration', 'steps', 'protein', 'runDistance'))).toContain(
      'the protein, steps, run distance and run time from Health'
    );
  });
});

// Item 32. The scheduled program is pre-selected as a suggestion. Saved, it read as "you trained that day",
// so a weigh-in on a scheduled day counted as a completed session.
describe('the workout label: a suggestion until you choose it', () => {
  it('is not yours when the day has no label and the schedule filled one in', () => {
    expect(entryToForm(blankDailyEntry(DATE), 'Full Body').workoutChosen).toBe(false);
  });

  it('is yours when the day already holds one', () => {
    expect(entryToForm(makeEntry(DATE, { workoutType: 'Posterior' }), 'Full Body')).toMatchObject({
      workoutType: 'Posterior',
      workoutChosen: true,
    });
  });

  it('is left out of the write when it was only a suggestion', () => {
    const patch = formToPatch(DATE, blankForm({ workoutType: 'Full Body', workoutChosen: false }));
    // Absent, not null: a label already stored is not this write's to erase.
    expect('workoutType' in patch).toBe(false);
  });

  it('is written when you chose it, even if it is the one the schedule suggested', () => {
    expect(formToPatch(DATE, blankForm({ workoutType: 'Full Body', workoutChosen: true })).workoutType).toBe('Full Body');
  });

  it('does not disturb anything else in the write', () => {
    const patch = formToPatch(DATE, blankForm({ workoutChosen: false, lifeHappened: true, notes: 'x' }));
    expect(patch).toMatchObject({ date: DATE, lifeHappened: true, notes: 'x' });
  });
});

describe('logFormProblem (item 45)', () => {
  const blank = entryToForm(blankDailyEntry('2026-12-01'), 'Rest/Walk');

  it('passes a blank form', () => {
    expect(logFormProblem(blank)).toBeNull();
  });

  it.each([
    ['waistInches', '228', 'Waist has to be between'],
    ['water', '1,500', 'comma'],
    ['protein', '1,5', 'comma'],
    ['steps', '1,5', 'comma'],
  ] as const)('checks %s as well as weight', (key, text, message) => {
    expect(logFormProblem({ ...blank, values: { ...blank.values, [key]: text } })?.message).toMatch(message);
  });

  it.each(['runDistance', 'runDuration'] as const)('checks %s, which sits outside the values', (key) => {
    expect(logFormProblem({ ...blank, [key]: '1,500' })?.message).toMatch('comma');
  });

  it('names the field it refused', () => {
    expect(logFormProblem({ ...blank, values: { ...blank.values, waistInches: '228' } })?.key).toBe('waistInches');
    expect(logFormProblem({ ...blank, runDuration: '1,500' })?.key).toBe('runDuration');
  });
});

describe('how hard a run was', () => {
  it('shows what is stored and writes what is chosen', () => {
    const form = entryToForm(makeEntry(DATE, { runDistanceMi: 3, runEffort: 'Hard' }), 'Run');
    expect(form.runEffort).toBe('Hard');
    expect(formToPatch(DATE, form).runEffort).toBe('Hard');
    expect(entryToForm(makeEntry(DATE), 'Run').runEffort).toBe('');
  });

  it.each([
    ['a day labelled Run', { workoutType: 'Run' }, 'Easy'],
    ['a distance', { runDistance: '3' }, 'Easy'],
    ['a time', { runDuration: '30' }, 'Easy'],
    ['no run at all', {}, null],
  ])('is kept with %s', (_, fields, stored) => {
    const form = { ...entryToForm(makeEntry(DATE), 'Full Body'), runEffort: 'Easy', ...fields };
    expect(formToPatch(DATE, form).runEffort).toBe(stored);
  });
});
