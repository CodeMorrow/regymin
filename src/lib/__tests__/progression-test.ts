import { bestSetE1RM, estimate1RM, type StrengthSet } from '@/lib/strength';
import {
  ASSISTED_TARGET_REPS,
  PROGRESSION_WINDOW,
  UNASSISTED_TARGET_REPS,
  assistedProgression,
  effectiveReps,
} from '@/lib/progression';

function set(over: Partial<StrengthSet> & { date: string }): StrengthSet {
  return {
    exerciseName: 'Pull-ups',
    weight: null,
    loadLabel: null,
    reps: '5,4,3',
    assisted: true,
    rir: null,
    ...over,
  };
}

/** `count` sessions, most recent last, all the same. */
function sessions(count: number, over: Partial<StrengthSet>): StrengthSet[] {
  return Array.from({ length: count }, (_, i) => set({ date: `2026-08-0${i + 1}`, ...over }));
}

describe('the ladder and the strength trend read a session the same way', () => {
  // They were written separately and disagreed once (known issue 10). The trend turns a session into
  // an estimated max and the ladder into a rep count; both must come from the same count of reps.
  const rated = [null, 0, 1, 2, 3, -1, 1.5];
  const sessionsOfReps = ['5', '8,6,5', '5,3,2', '3,4,4', '10,8,6', '6,6,8', '12,12,12', '4,4'];

  it.each(sessionsOfReps)('agrees for %s at every rating', (reps) => {
    for (const rir of rated) {
      const entry = set({ date: '2026-08-01', reps, rir, assisted: false, weight: 185 });
      const e1rm = bestSetE1RM(entry);
      const count = effectiveReps(entry);
      // Where the count is one the formula can use, the trend's number is exactly that count's.
      if (count <= 12) expect(e1rm).toBeCloseTo(estimate1RM(185, count)!, 5);
    }
  });
});

describe('assistedProgression', () => {
  it('says where to start when nothing has been logged', () => {
    const step = assistedProgression([], true)!;
    expect(step.headline).toMatch(/start/i);
    // The point of the rung: assistance is the exercise, not a lesser version of it.
    expect(step.detail).toMatch(/chair|box/i);
  });

  it('says to build the assisted version first', () => {
    const step = assistedProgression(sessions(2, { reps: '4,3,3', assisted: true }), true)!;
    expect(step.headline).toMatch(new RegExp(String(ASSISTED_TARGET_REPS)));
  });

  it('calls the first unassisted attempt once the assisted reps are there', () => {
    // The rung the review actually asked for: a stated moment to stop being assisted,
    // rather than a weekly encounter with a target and no way out of it.
    const step = assistedProgression(sessions(2, { reps: '8,7,6', assisted: true }), true)!;
    expect(step.headline).toMatch(/unassisted/i);
    expect(step.detail).toMatch(/first|before/i);
  });

  it('does not call it one rep early', () => {
    // The threshold is a real number, not roughly a number: the whole point of naming it is
    // that you know when you have got there.
    const justShort = sessions(2, { reps: `${ASSISTED_TARGET_REPS - 1},5`, assisted: true })!;
    expect(assistedProgression(justShort, true)!.headline).toMatch(new RegExp(String(ASSISTED_TARGET_REPS)));
    const there = sessions(2, { reps: `${ASSISTED_TARGET_REPS},5`, assisted: true });
    expect(assistedProgression(there, true)!.headline).toMatch(/unassisted/i);
  });

  it('counts reps left in the tank toward being ready', () => {
    // Six with two to spare is eight. Without this, someone who stops short every session
    // would never be told they are ready.
    const short = assistedProgression(sessions(2, { reps: '7,6,6', assisted: true, rir: 2 }), true)!;
    expect(short.headline).toMatch(/unassisted/i);
  });

  describe('reading a rated session from its last set, as the strength trend does', () => {
    // "How many did you have left" describes where the session stopped, so the reserve is credited
    // to the last set. Crediting it to the best set claims you were as fresh at the end as at the start.
    const headlineFor = (reps: string, rir: number | null, assisted: boolean) =>
      assistedProgression(sessions(2, { reps, assisted, rir }), true)!.headline;

    it('does not credit the reserve to a better, earlier set', () => {
      // 5 clean on the first set, 2 on the last with 1 to spare: that session is worth 5, not 6.
      // At 4,3,2 it is worth 4: the earlier set's reserve is long gone, and 3 would be too low.
      expect(headlineFor('5,3,2', 1, false)).toMatch(/off the assistance/i);
      expect(headlineFor('4,3,2', 1, false)).toMatch(/start unassisted/i);
    });

    it('never reads a rated session below what was done', () => {
      expect(headlineFor('5,3,2', 0, false)).toBe(headlineFor('5,3,2', null, false));
    });

    it('still counts a session whose last set was its best', () => {
      expect(headlineFor('3,4,4', 1, false)).toMatch(/off the assistance/i);
    });

    it('reads an unrated session at face value, its best set, as before', () => {
      // Null is not zero: an unrated session makes no claim about the reserve.
      expect(headlineFor('5,3,2', null, false)).toMatch(/off the assistance/i);
    });

    it.each([-1, 1.5, Number.NaN])('treats a rating of %s as unrated', (rir) => {
      expect(headlineFor('5,3,2', rir, false)).toMatch(/off the assistance/i);
    });

    it('holds the assisted rung to the same reading', () => {
      // Eight done on the first set: rating the session as taken to failure cannot take that away.
      expect(headlineFor('8,6,5', 0, true)).toMatch(/try one unassisted/i);
      expect(headlineFor('8,6,5', null, true)).toMatch(/try one unassisted/i);
    });
  });

  it('says to spend the fresh reps clean once there is one', () => {
    const step = assistedProgression(
      [...sessions(1, { reps: '8,8', assisted: true }), set({ date: '2026-08-09', reps: '2,1', assisted: false })],
      true
    )!;
    expect(step.headline).toMatch(/start unassisted/i);
  });

  it('calls it done at the unassisted target', () => {
    const step = assistedProgression(sessions(2, { reps: `${UNASSISTED_TARGET_REPS},4`, assisted: false }), true)!;
    expect(step.headline).toMatch(/off the assistance/i);
  });

  it('says what the number is: about five reps, counting what you had left', () => {
    const step = assistedProgression(sessions(2, { reps: `${UNASSISTED_TARGET_REPS}`, assisted: false }), true)!;
    // "Clean reps" claimed the reserve was reps done; it counts toward the target, so say so.
    expect(step.detail).toMatch(/about 5 reps, counting what you had left/i);
    expect(step.detail).not.toMatch(/clean/i);
  });

  it('is off the assistance at five reps, and not at four', () => {
    // Pinned to the number rather than the constant: five is the stated place the help stops,
    // and it is the figure the screen shows. Moving it should be a decision, not a side effect.
    expect(UNASSISTED_TARGET_REPS).toBe(5);
    expect(assistedProgression(sessions(2, { reps: '5', assisted: false }), true)!.headline).toMatch(/off the assistance/i);
    expect(assistedProgression(sessions(2, { reps: '4', assisted: false }), true)!.headline).toMatch(/start unassisted/i);
  });

  it('reads recent sessions rather than your best day ever', () => {
    // A ladder that remembers a good day forever parks you on a rung you have fallen off.
    const old = sessions(1, { reps: '10,9', assisted: true });
    const recent = Array.from({ length: PROGRESSION_WINDOW }, (_, i) =>
      set({ date: `2026-08-1${i}`, reps: '3,3', assisted: true })
    );
    expect(assistedProgression([...old, ...recent], true)!.headline).toMatch(new RegExp(String(ASSISTED_TARGET_REPS)));
  });

  it('ignores sessions with nothing logged against them', () => {
    const step = assistedProgression([set({ date: '2026-08-01', reps: null }), ...sessions(1, { reps: '8,8' })], true)!;
    expect(step.headline).toMatch(/unassisted/i);
  });

  it('has nothing to say about an exercise that cannot be assisted', () => {
    // There is no ladder off a barbell row.
    expect(assistedProgression(sessions(2, {}), false)).toBeNull();
  });

  it('carries no guilt', () => {
    // Every rung is a next action. None of them is a verdict on the last one.
    for (const history of [[], sessions(2, { reps: '3,3' }), sessions(2, { reps: '8,8' })]) {
      const step = assistedProgression(history, true)!;
      expect(`${step.headline} ${step.detail}`).not.toMatch(/still|only|failed|should have|behind|weak/i);
    }
  });
});

describe('the thresholds', () => {
  it('asks for a real number of assisted reps before the first clean one', () => {
    expect(ASSISTED_TARGET_REPS).toBeGreaterThanOrEqual(6);
  });

  it('calls it done at a number that is a set, not a single', () => {
    expect(UNASSISTED_TARGET_REPS).toBeGreaterThanOrEqual(3);
    expect(UNASSISTED_TARGET_REPS).toBeLessThan(ASSISTED_TARGET_REPS);
  });
});

describe('two programs on one date (item 30a)', () => {
  it('counts a date as one session of the window', () => {
    const row = (date: string, reps: string, assisted: boolean) => ({
      date, exerciseName: 'Pull-ups', weight: null, loadLabel: null, reps, assisted, rir: null,
    });
    // Newest first, as the query returns it.
    const history = [
      row('2026-06-03', '5', true),
      row('2026-06-03', '4', true),
      row('2026-06-01', '2', false),
      row('2026-05-30', '12', false),
    ];

    expect(assistedProgression(history, true, { window: 2 })?.headline).toBe('Start unassisted, finish assisted');
  });
});
