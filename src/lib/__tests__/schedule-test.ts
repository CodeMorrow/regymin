import { PROGRAMS } from '@/constants/exercises';
import {
  buildWeeklyReview,
  DEFAULT_TRAINING_DAYS,
  isTrainingProgram,
  parseTrainingDays,
  programForDate,
  workoutCompletion,
  workoutTypeForDate,
  formatDuration,
  parseDurationInput,
  parseRunDays,
  plannedSessionDays,
  runPace,
  serializeWeekdays,
  REST_LABEL,
  GOLF_LABEL,
  RUN_LABEL,
  describeIntention,
  describeSchedule,
  weekdayNames,
} from '@/lib/calculations';

import { makeEntry, WEEK_A, WEEK_C } from './fixtures';

/** A Monday two weeks after WEEK_A, so the review has a completed week to look back on. */
const AS_OF = '2026-08-10';

/** The profile inputs the review needs but this file does not exercise. */
const PROFILE = { heightInches: 74, age: 37, deficitCalories: 500, startWeight: 230 };

// WEEK_C is Monday 2026-08-03, so these run Mon..Sun through one week.
const MON = '2026-08-03';
const TUE = '2026-08-04';
const WED = '2026-08-05';
const THU = '2026-08-06';
const FRI = '2026-08-07';
const SAT = '2026-08-08';
const SUN = '2026-08-09';

describe('DEFAULT_TRAINING_DAYS', () => {
  it('is Mon/Wed/Fri, which is what the calorie math assumes', () => {
    expect(DEFAULT_TRAINING_DAYS).toEqual([1, 3, 5]);
  });
});

describe('programForDate', () => {
  it('assigns the programs in week order across the chosen days', () => {
    expect(programForDate(MON, [1, 3, 5])).toBe('Full Body');
    expect(programForDate(WED, [1, 3, 5])).toBe('Posterior');
    expect(programForDate(FRI, [1, 3, 5])).toBe('Push/Pull');
  });

  it('has nothing scheduled on a day you did not pick', () => {
    expect(programForDate(TUE, [1, 3, 5])).toBeNull();
    expect(programForDate(SAT, [1, 3, 5])).toBeNull();
  });

  it('cycles the three programs when you train more than three days', () => {
    const week = [1, 2, 3, 4, 5];
    expect(programForDate(MON, week)).toBe('Full Body');
    expect(programForDate(TUE, week)).toBe('Posterior');
    expect(programForDate(WED, week)).toBe('Push/Pull');
    expect(programForDate(THU, week)).toBe('Full Body');
    expect(programForDate(FRI, week)).toBe('Posterior');
  });

  it('counts the week from Monday, not Sunday', () => {
    // JS numbers Sunday 0, which would otherwise make Sunday the first training day of
    // the week and shift every program by one.
    expect(programForDate(SUN, [0, 1])).toBe('Posterior');
    expect(programForDate(MON, [0, 1])).toBe('Full Body');
  });

  it('ignores the order the days were stored in', () => {
    expect(programForDate(MON, [5, 1, 3])).toBe('Full Body');
    expect(programForDate(FRI, [5, 1, 3])).toBe('Push/Pull');
  });

  it('schedules nothing when no days are chosen', () => {
    expect(programForDate(MON, [])).toBeNull();
  });
});

describe('workoutTypeForDate', () => {
  it('names the scheduled program on a training day', () => {
    expect(workoutTypeForDate(MON, [1, 3, 5])).toBe('Full Body');
  });

  it('falls back to rest on a day off', () => {
    expect(workoutTypeForDate(TUE, [1, 3, 5])).toBe(REST_LABEL);
  });

  it('keeps Sunday as golf when it is not a training day', () => {
    expect(workoutTypeForDate(SUN, [1, 3, 5])).toBe(GOLF_LABEL);
  });

  it('lets a training day win over the Sunday default', () => {
    expect(workoutTypeForDate(SUN, [0])).toBe('Full Body');
  });
});

describe('isTrainingProgram', () => {
  it('recognises every current program', () => {
    for (const p of PROGRAMS) expect(isTrainingProgram(p)).toBe(true);
  });

  it('still recognises the retired upper/lower split', () => {
    // Weeks logged before the split changed must keep counting as trained, or your
    // history silently rewrites itself.
    expect(isTrainingProgram('Upper 1')).toBe(true);
    expect(isTrainingProgram('Lower 2')).toBe(true);
  });

  it('does not count rest days', () => {
    expect(isTrainingProgram(REST_LABEL)).toBe(false);
    expect(isTrainingProgram(GOLF_LABEL)).toBe(false);
    expect(isTrainingProgram('Something else')).toBe(false);
  });
});

describe('workoutCompletion', () => {
  it('counts against the days you chose, not a fixed number', () => {
    const entries = [makeEntry(MON, { workoutType: 'Full Body' })];
    expect(workoutCompletion(entries, WEEK_C, [], 3)).toMatchObject({ logged: 1, planned: 3 });
    expect(workoutCompletion(entries, WEEK_C, [], 5)).toMatchObject({ logged: 1, planned: 5 });
  });

  it('counts a session logged on an unscheduled day', () => {
    // Monday did not happen, you lifted Tuesday. That is still a session.
    const entries = [makeEntry(TUE, { workoutType: 'Full Body' })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(1);
  });

  it('counts a day that has lifts logged but no workout tag', () => {
    expect(workoutCompletion([], WEEK_C, [THU], 3).logged).toBe(1);
  });

  it('counts a day once when it is both tagged and lifted', () => {
    const entries = [makeEntry(MON, { workoutType: 'Full Body' })];
    expect(workoutCompletion(entries, WEEK_C, [MON], 3).logged).toBe(1);
  });

  it('still counts sessions logged under the retired split', () => {
    const entries = [makeEntry(MON, { workoutType: 'Upper 1' })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(1);
  });

  // Item 32. The label is only saved when you choose it, so a run you logged but did not tag has to
  // count on its own numbers, the same ones that decide a run has been logged at all.
  it('counts a day with a run distance logged, with no tag', () => {
    expect(workoutCompletion([makeEntry(TUE, { runDistanceMi: 3.1 })], WEEK_C, [], 3).logged).toBe(1);
  });

  it('counts a day with only a run time logged', () => {
    expect(workoutCompletion([makeEntry(TUE, { runDurationSec: 1620 })], WEEK_C, [], 3).logged).toBe(1);
  });

  it('does not count a run of zero, which is a half-typed field and not a run', () => {
    const entries = [makeEntry(TUE, { runDistanceMi: 0, runDurationSec: 0 })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(0);
  });

  it('counts a day once when it has lift rows and a run', () => {
    // The run clause and the lift dates both add Monday; a day is still one session.
    const entries = [makeEntry(MON, { runDistanceMi: 2 })];
    expect(workoutCompletion(entries, WEEK_C, [MON], 3).logged).toBe(1);
  });

  it('counts a logged run whatever the day is labelled, since a run is a run', () => {
    // A run on a day you called Rest, Golf or Mobility is still a run.
    const entries = [
      makeEntry(MON, { workoutType: REST_LABEL, runDistanceMi: 2 }),
      makeEntry(SUN, { workoutType: GOLF_LABEL, runDurationSec: 900 }),
      makeEntry(WED, { workoutType: 'Mobility', runDistanceMi: 1 }),
    ];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(3);
  });

  it('still does not count a rest day with no run on it', () => {
    expect(workoutCompletion([makeEntry(MON, { workoutType: REST_LABEL })], WEEK_C, [], 3).logged).toBe(0);
  });

  it('counts a logged run next to a lifted day as two sessions', () => {
    const entries = [makeEntry(TUE, { runDistanceMi: 3 })];
    expect(workoutCompletion(entries, WEEK_C, [MON], 3).logged).toBe(2);
  });

  it('ignores a run logged outside the week', () => {
    expect(workoutCompletion([makeEntry('2026-07-30', { runDistanceMi: 3 })], WEEK_C, [], 3).logged).toBe(0);
  });

  it('does not count rest days as training', () => {
    const entries = [makeEntry(MON, { workoutType: REST_LABEL }), makeEntry(SUN, { workoutType: GOLF_LABEL })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(0);
  });

  it('caps the percentage at 100 when you train more than planned', () => {
    const entries = [MON, TUE, WED, THU].map((d) => makeEntry(d, { workoutType: 'Full Body' }));
    const result = workoutCompletion(entries, WEEK_C, [], 3);
    expect(result.logged).toBe(4);
    expect(result.pct).toBe(100);
  });

  it('reports 0 of 0 rather than dividing by zero', () => {
    expect(workoutCompletion([], WEEK_C, [], 0)).toMatchObject({ logged: 0, planned: 0, pct: 0 });
  });

  it('ignores days outside the week', () => {
    expect(workoutCompletion([makeEntry('2026-07-30', { workoutType: 'Full Body' })], WEEK_C, [], 3).logged).toBe(0);
  });
});

describe('training day storage', () => {
  it('round-trips through the stored string', () => {
    expect(parseTrainingDays(serializeWeekdays([1, 3, 5]))).toEqual([1, 3, 5]);
  });

  it('stores days in week order regardless of input order', () => {
    expect(serializeWeekdays([5, 1, 3])).toBe('1,3,5');
  });

  it('falls back to the default rather than an empty week', () => {
    // An empty schedule would make every week 0 of 0 and the Training non-negotiable
    // meaningless, so a blank or corrupt value reverts to Mon/Wed/Fri.
    expect(parseTrainingDays(null)).toEqual(DEFAULT_TRAINING_DAYS);
    expect(parseTrainingDays('')).toEqual(DEFAULT_TRAINING_DAYS);
    expect(parseTrainingDays('nonsense')).toEqual(DEFAULT_TRAINING_DAYS);
  });

  it('drops values that are not weekdays', () => {
    expect(parseTrainingDays('1,9,3,-2,5')).toEqual([1, 3, 5]);
  });

  it('de-duplicates repeated days', () => {
    expect(parseTrainingDays('1,1,3')).toEqual([1, 3]);
  });

  it('never resolves to an empty week', () => {
    // The schedule runs 1-7 days, so zero is not a choice you can make. Anything that
    // would leave no training days at all reverts to the default rather than making
    // every week 0 of 0 and the Training non-negotiable meaningless.
    expect(parseTrainingDays('8,9')).toEqual(DEFAULT_TRAINING_DAYS);
    expect(serializeWeekdays([])).toBe('');
    expect(parseTrainingDays(serializeWeekdays([]))).toEqual(DEFAULT_TRAINING_DAYS);
  });
});

describe('parseRunDays', () => {
  it('accepts an empty schedule, unlike training days', () => {
    // The two columns look identical and behave differently on purpose. An empty training
    // week is not a choice the app offers, so it falls back to Mon/Wed/Fri. Not running at
    // all is an ordinary answer, so it must survive as an empty list rather than inventing
    // three runs a week for someone who never asked for one.
    expect(parseRunDays('')).toEqual([]);
    expect(parseRunDays(null)).toEqual([]);
    expect(parseTrainingDays('')).toEqual(DEFAULT_TRAINING_DAYS);
  });

  it('parses and orders the days you chose', () => {
    expect(parseRunDays('6,2')).toEqual([2, 6]);
  });

  it('drops nonsense without falling back to a schedule you did not pick', () => {
    expect(parseRunDays('8,9')).toEqual([]);
    expect(parseRunDays('2,9,6')).toEqual([2, 6]);
  });

  it('round-trips through the column', () => {
    expect(parseRunDays(serializeWeekdays([6, 2]))).toEqual([2, 6]);
    expect(serializeWeekdays([])).toBe('');
  });
});

describe('workoutTypeForDate with runs', () => {
  it('labels a run day as a run', () => {
    expect(workoutTypeForDate(TUE, [1, 3, 5], [2, 6])).toBe(RUN_LABEL);
    expect(workoutTypeForDate(SAT, [1, 3, 5], [2, 6])).toBe(RUN_LABEL);
  });

  it('leaves the lifting days alone', () => {
    expect(workoutTypeForDate(MON, [1, 3, 5], [2, 6])).toBe(PROGRAMS[0]);
  });

  it('gives the lift priority when a day is both', () => {
    // Only one workout type fits on a daily entry, so a doubled-up day has to pick one.
    // The lift is the scheduled session with a program behind it; the label is editable
    // either way, so this is a default rather than a restriction.
    expect(workoutTypeForDate(MON, [1, 3, 5], [1])).toBe(PROGRAMS[0]);
  });

  it('still rests on a day that is neither', () => {
    expect(workoutTypeForDate(THU, [1, 3, 5], [2, 6])).toBe(REST_LABEL);
    expect(workoutTypeForDate(SUN, [1, 3, 5], [2, 6])).toBe(GOLF_LABEL);
  });

  it('behaves exactly as before when nothing is scheduled to run', () => {
    // Every existing caller passes two arguments; adding runs must not move any of them.
    expect(workoutTypeForDate(TUE, [1, 3, 5], [])).toBe(REST_LABEL);
    expect(workoutTypeForDate(TUE, [1, 3, 5])).toBe(REST_LABEL);
  });

  it('does not deal a lifting program onto a run day', () => {
    // The programs cycle across the training days only. If runs shifted that cycle, adding
    // a Saturday run would silently change which program lands on Monday.
    expect(programForDate(MON, [1, 3, 5])).toBe(PROGRAMS[0]);
    expect(programForDate(SAT, [1, 3, 5])).toBeNull();
  });
});

describe('a run counts as a session', () => {
  it('counts toward the week, unlike mobility', () => {
    expect(isTrainingProgram(RUN_LABEL)).toBe(true);
    expect(isTrainingProgram('Mobility')).toBe(false);
  });

  it('adds run days to the planned total', () => {
    expect(plannedSessionDays([1, 3, 5], [2, 6])).toBe(5);
    expect(plannedSessionDays([1, 3, 5], [])).toBe(3);
  });

  it('counts a doubled-up day once', () => {
    // One daily entry per date carries one workout type, so a day you both lift and run
    // can only ever be logged as one session. Planning it as two would make a fully
    // adherent week read as 4 of 5 forever.
    expect(plannedSessionDays([1, 3, 5], [1, 6])).toBe(4);
  });
});

describe('runPace', () => {
  it('reports minutes per mile', () => {
    // 3.1 miles in 29:42.
    expect(runPace(3.1, 1782)).toBe('9:35 /mi');
  });

  it('pads the seconds so it reads as a clock', () => {
    // 8:05, not 8:5 -- and the bug only shows on the one run in six that lands here.
    expect(runPace(2, 970)).toBe('8:05 /mi');
  });

  it('has nothing to show until both halves are logged', () => {
    expect(runPace(3.1, null)).toBeNull();
    expect(runPace(null, 1782)).toBeNull();
    expect(runPace(null, null)).toBeNull();
  });

  it('refuses to divide by a zero distance', () => {
    expect(runPace(0, 1782)).toBeNull();
  });

  it('refuses a zero or negative duration', () => {
    expect(runPace(3.1, 0)).toBeNull();
    expect(runPace(3.1, -60)).toBeNull();
  });

  it('handles a pace slower than ten minutes without breaking the format', () => {
    expect(runPace(1, 754)).toBe('12:34 /mi');
  });

  it('rolls 59.6 seconds up to the next minute rather than showing :60', () => {
    // Rounding the seconds independently of the minutes is the classic way to render
    // "9:60 /mi", which is not a time.
    expect(runPace(1, 599.7)).toBe('10:00 /mi');
  });
});

describe('parseDurationInput', () => {
  it('reads mm:ss', () => {
    expect(parseDurationInput('29:42')).toBe(1782);
  });

  it('reads a bare number as minutes', () => {
    // Typing "30" for a half-hour run is the obvious thing to do, and reading it as 30
    // seconds would record a pace of about 30 seconds a mile.
    expect(parseDurationInput('30')).toBe(1800);
  });

  it('reads a decimal number as minutes too', () => {
    expect(parseDurationInput('29.5')).toBe(1770);
  });

  it('reads h:mm:ss for a long one', () => {
    expect(parseDurationInput('1:05:30')).toBe(3930);
  });

  it('treats empty as not logged', () => {
    expect(parseDurationInput('')).toBeNull();
    expect(parseDurationInput('   ')).toBeNull();
  });

  it('rejects nonsense rather than guessing', () => {
    expect(parseDurationInput('abc')).toBeNull();
    expect(parseDurationInput('12:ab')).toBeNull();
    expect(parseDurationInput('-5')).toBeNull();
  });

  it('rejects an out-of-range seconds field', () => {
    // "5:75" is not a time. Accepting it would silently mean 6:15.
    expect(parseDurationInput('5:75')).toBeNull();
  });

  it('tolerates a single-digit seconds field', () => {
    expect(parseDurationInput('8:5')).toBe(485);
  });
});

describe('formatDuration', () => {
  it('writes mm:ss', () => {
    expect(formatDuration(1782)).toBe('29:42');
  });

  it('pads the seconds', () => {
    expect(formatDuration(485)).toBe('8:05');
  });

  it('writes h:mm:ss past an hour', () => {
    expect(formatDuration(3930)).toBe('1:05:30');
  });

  it('rounds to the nearest second before splitting, so it never writes :60', () => {
    expect(formatDuration(59.4)).toBe('0:59');
    expect(formatDuration(59.5)).toBe('1:00');
    expect(formatDuration(3599.5)).toBe('1:00:00');
    expect(formatDuration(3599.4)).toBe('59:59');
  });

  it('writes a zero duration as 0:00 and nothing for a negative or non-finite one', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(-1)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('');
  });

  it('has nothing to show for a missing duration', () => {
    expect(formatDuration(null)).toBe('');
  });

  it('round-trips what the input accepts', () => {
    for (const seconds of [485, 1782, 1800, 3930]) {
      expect(parseDurationInput(formatDuration(seconds))).toBe(seconds);
    }
  });
});

describe('the weekly review counts runs', () => {
  it('plans for lift days plus run days', () => {
    // Two runs a week on top of Mon/Wed/Fri is a five-session week. Leaving the runs out
    // of the denominator would show 3 of 3 on a week you actually trained five times.
    const review = buildWeeklyReview([makeEntry('2026-08-04', { weight: 229 })], {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_A,
      ...PROFILE,
      trainingDays: [1, 3, 5],
      runDays: [2, 6],
    })!;
    expect(review.workouts.planned).toBe(5);
  });

  it('leaves a week with no runs exactly as it was', () => {
    const review = buildWeeklyReview([makeEntry('2026-08-04', { weight: 229 })], {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_A,
      ...PROFILE,
      trainingDays: [1, 3, 5],
    })!;
    expect(review.workouts.planned).toBe(3);
  });

  it('counts a logged run toward the week', () => {
    const review = buildWeeklyReview([makeEntry('2026-08-04', { workoutType: RUN_LABEL })], {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_A,
      ...PROFILE,
      trainingDays: [1, 3, 5],
      runDays: [2],
    })!;
    expect(review.workouts.logged).toBe(1);
  });
});

describe('weekdayNames', () => {
  it('reads the week in week order', () => {
    expect(weekdayNames([5, 1, 3])).toBe('Mon, Wed, Fri');
  });

  it('puts Sunday last, where the rest of the app puts it', () => {
    expect(weekdayNames([0, 6])).toBe('Sat, Sun');
  });

  it('says nothing for an empty week', () => {
    expect(weekdayNames([])).toBe('');
  });
});

describe('describeIntention', () => {
  const days = [1, 3, 5];

  it('states the plan in full', () => {
    expect(describeIntention({ trainingDays: days, trainingTime: '6pm', trainingPlace: 'the garage' })).toBe(
      'Mon, Wed, Fri, at 6pm, in the garage'
    );
  });

  it('says what it has when only one is filled in', () => {
    expect(describeIntention({ trainingDays: days, trainingTime: '6pm', trainingPlace: null })).toBe(
      'Mon, Wed, Fri, at 6pm'
    );
    expect(describeIntention({ trainingDays: days, trainingTime: null, trainingPlace: 'the garage' })).toBe(
      'Mon, Wed, Fri, in the garage'
    );
  });

  it('says nothing when neither has been set', () => {
    // The days alone are the schedule, which is visible in three other places. The whole
    // value here is the time and the place, so without either there is no intention.
    expect(describeIntention({ trainingDays: days, trainingTime: null, trainingPlace: null })).toBeNull();
    expect(describeIntention({ trainingDays: days, trainingTime: '  ', trainingPlace: '' })).toBeNull();
  });

  it('trims what was typed', () => {
    expect(describeIntention({ trainingDays: days, trainingTime: ' 6pm ', trainingPlace: null })).toBe(
      'Mon, Wed, Fri, at 6pm'
    );
  });

  it('carries no guilt', () => {
    // It restates a plan you made. Nothing here may read as a demand or a reproach -- an
    // intention that scolds is one you stop filling in.
    const line = describeIntention({ trainingDays: days, trainingTime: '6pm', trainingPlace: 'the garage' })!;
    expect(line).not.toMatch(/must|should|remember|do not|don't|failed|missed/i);
  });
});

describe('describeSchedule', () => {
  it('shows which program lands on which day', () => {
    expect(describeSchedule([1, 3, 5])).toBe('Mon Full Body · Wed Posterior · Fri Push/Pull');
  });

  it('has a sentence for no days at all', () => {
    expect(describeSchedule([])).toBe('No training days selected.');
  });

  it('lists the days in week order whatever order they were picked in, with Sunday last', () => {
    expect(describeSchedule([0, 5, 1])).toBe('Mon Full Body · Fri Posterior · Sun Push/Pull');
  });

  it('cycles the programs once it runs out of them', () => {
    expect(describeSchedule([1, 2, 3, 4, 5])).toBe(
      'Mon Full Body · Tue Posterior · Wed Push/Pull · Thu Full Body · Fri Posterior'
    );
  });

  it('ignores a day that is not a weekday and a day listed twice', () => {
    expect(describeSchedule([1, 1, 9, 3])).toBe('Mon Full Body · Wed Posterior');
  });

  it('agrees with programForDate for every possible selection of days', () => {
    // The text is a preview of the schedule, so it must never disagree with the schedule.
    const dates = [SUN, MON, TUE, WED, THU, FRI, SAT];
    for (let mask = 1; mask < 128; mask++) {
      const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => mask & (1 << d));
      const expected = [1, 2, 3, 4, 5, 6, 0]
        .filter((d) => days.includes(d))
        .map((d) => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]} ${programForDate(dates[d], days)}`)
        .join(' · ');
      expect(describeSchedule(days)).toBe(expected);
    }
  });
});
