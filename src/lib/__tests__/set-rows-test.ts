import { setRows, stepSet, stepWeight, strongerThanLast, toggleSet } from '@/lib/set-rows';

describe('setRows', () => {
  it('shows the logged sets as done and the rest of the target as pending', () => {
    expect(setRows('8,8,7', 4, null, '6-8')).toEqual([
      { value: '8', done: true },
      { value: '8', done: true },
      { value: '7', done: true },
      { value: '7', done: false },
    ]);
  });

  it('suggests what you did last time, set for set', () => {
    expect(setRows('', 3, '10,9,8', '8-10').map((r) => r.value)).toEqual(['10', '9', '8']);
  });

  it('starts from the low end of the target when there is nothing to go on', () => {
    expect(setRows('', 1, null, '6-8')[0].value).toBe('6');
    expect(setRows('', 1, null, '30-45s/side')[0].value).toBe('30s');
    expect(setRows('', 1, null, '40yd')[0].value).toBe('40yd');
    expect(setRows('', 1, null, '12/side')[0].value).toBe('12');
  });

  it('keeps every logged set, even past the target', () => {
    expect(setRows('5,5,5', 2, null, '5')).toHaveLength(3);
  });
});

describe('toggleSet', () => {
  it('appends a pending set and removes a done one, in the stored format', () => {
    expect(toggleSet('', 2, '8')).toBe('8');
    expect(toggleSet('8', 1, '7')).toBe('8,7');
    expect(toggleSet('8, 7,6', 1, '7')).toBe('8,6');
    expect(toggleSet('8', 0, '8')).toBe('');
  });
});

describe('stepSet', () => {
  it('steps one set of reps, and never below one', () => {
    expect(stepSet('8,8', 1, -1)).toBe('8,7');
    expect(stepSet('1', 0, -1)).toBe('1');
  });

  it('steps a time or distance by five and keeps the unit', () => {
    expect(stepSet('45s', 0, 1)).toBe('50s');
    expect(stepSet('40yd,40yd', 1, -1)).toBe('40yd,35yd');
  });

  it('leaves text it cannot read alone', () => {
    expect(stepSet('AMRAP', 0, 1)).toBe('AMRAP');
  });
});

describe('stepWeight', () => {
  it('steps from what is typed, else from last time', () => {
    expect(stepWeight('65', null, 5)).toBe('70');
    expect(stepWeight('', 27.5, -5)).toBe('22.5');
    expect(stepWeight('2.5', null, -5)).toBe('0');
  });

  it('gives nothing when there is nothing to step from, or the text is unreadable', () => {
    expect(stepWeight('', null, 5)).toBeNull();
    expect(stepWeight('abc', 60, 5)).toBeNull();
  });
});

describe('strongerThanLast', () => {
  const set = (weight: number, reps: string) => ({ weight, reps, assisted: false, rir: null });

  it('is true only when the best set estimates higher than last time', () => {
    expect(strongerThanLast(set(65, '8,8'), set(65, '8,7'))).toBe(false);
    expect(strongerThanLast(set(70, '8'), set(65, '8'))).toBe(true);
    expect(strongerThanLast(set(60, '8'), set(65, '8'))).toBe(false);
  });

  it('claims nothing without both estimates', () => {
    expect(strongerThanLast(set(70, '8'), null)).toBe(false);
    expect(strongerThanLast(set(70, '45s'), set(65, '8'))).toBe(false);
  });
});
