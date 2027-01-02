import type { DailyEntry, LiftEntry } from '@/db/schema';
import {
  buildDailyEntriesCsv,
  buildLiftEntriesCsv,
  csvField,
  csvNumber,
  csvText,
  exportFileName,
  DAILY_HEADERS,
  LIFT_HEADERS,
  UTF8_BOM,
} from '@/lib/csv';

import { makeEntry } from './fixtures';

/** Rows of a built CSV, BOM stripped, split on the RFC 4180 line ending. */
function lines(csv: string): string[] {
  expect(csv.startsWith(UTF8_BOM)).toBe(true);
  return csv.slice(UTF8_BOM.length).split('\r\n');
}

function makeLift(over: Partial<LiftEntry> = {}): LiftEntry {
  return {
    id: 1,
    date: '2026-08-10',
    dayType: 'Upper 1',
    exerciseName: 'Bench Press',
    weight: 185,
    loadLabel: null,
    reps: '8,8,7,6',
    variation: null,
    assisted: false,
    rir: null,
    ...over,
  };
}

describe('csvField', () => {
  it('leaves an ordinary value unquoted', () => {
    expect(csvField('Upper 1')).toBe('Upper 1');
  });

  it('writes null as an empty field, not the text "null"', () => {
    // A missing weight must read as a gap in a spreadsheet, not as data.
    expect(csvField(null)).toBe('');
  });

  it('quotes a value containing a comma', () => {
    // Reps are stored as "8,8,7,6". Unquoted, one column becomes four and every
    // column after it shifts -- the export would look fine and be silently wrong.
    expect(csvField('8,8,7,6')).toBe('"8,8,7,6"');
  });

  it('quotes and doubles an embedded quote', () => {
    expect(csvField('felt "strong"')).toBe('"felt ""strong"""');
  });

  it('quotes a value containing a newline', () => {
    // Notes are free text off a phone keyboard; a return key press is one field,
    // not the end of the row.
    expect(csvField('line one\nline two')).toBe('"line one\nline two"');
  });

  it('quotes a value containing a carriage return', () => {
    expect(csvField('line one\r\nline two')).toBe('"line one\r\nline two"');
  });

  it('preserves leading and trailing spaces', () => {
    expect(csvField(' padded ')).toBe(' padded ');
  });

  it('writes a number without quoting it', () => {
    expect(csvField(229.2)).toBe('229.2');
  });
});

describe('csvNumber', () => {
  it('writes a whole number without a decimal point', () => {
    expect(csvNumber(2450)).toBe('2450');
  });

  it('keeps a genuine decimal', () => {
    expect(csvNumber(229.2)).toBe('229.2');
  });

  it('strips binary float noise', () => {
    // 228.8 + 0.4 lands on 229.20000000000002. That artifact was already fixed on
    // screen; it must not reappear in the file you keep.
    expect(csvNumber(228.8 + 0.4)).toBe('229.2');
  });

  it('keeps a real zero', () => {
    expect(csvNumber(0)).toBe('0');
  });

  it('writes null as empty', () => {
    expect(csvNumber(null)).toBe('');
  });

  it('writes a non-finite number as empty rather than "NaN"', () => {
    expect(csvNumber(NaN)).toBe('');
    expect(csvNumber(Infinity)).toBe('');
  });
});

describe('buildDailyEntriesCsv', () => {
  it('starts with a UTF-8 BOM', () => {
    // Without it, Excel decodes the file as the system legacy encoding and mangles
    // any accent or emoji in a note.
    expect(buildDailyEntriesCsv([]).startsWith(UTF8_BOM)).toBe(true);
  });

  it('writes a header row even with no entries', () => {
    // An empty export is still a successful one; a zero-byte file looks like failure.
    expect(lines(buildDailyEntriesCsv([]))).toEqual([DAILY_HEADERS.join(',')]);
  });

  it('writes one row per entry', () => {
    const csv = lines(buildDailyEntriesCsv([makeEntry('2026-08-09'), makeEntry('2026-08-10')]));
    expect(csv).toHaveLength(3); // header + 2
  });

  it('writes every column in header order', () => {
    const entry = makeEntry('2026-08-10', {
      weight: 229.2,
      waistInches: 38.5,
      calories: 2380,
      protein: 198,
      water: 96,
      sleepHours: 7.2,
      sleepQuality: 3,
      steps: 9100,
      energyRating: 4,
      workoutType: 'Upper 1',
      lifeHappened: true,
      notes: 'felt strong',
    });
    expect(lines(buildDailyEntriesCsv([entry]))[1]).toBe(
      '2026-08-10,229.2,38.5,2380,198,96,7.2,3,9100,4,Upper 1,yes,,,,,felt strong'
    );
  });

  it('has one header per column it writes', () => {
    const entry = makeEntry('2026-08-10', { weight: 229.2, notes: 'x' });
    expect(lines(buildDailyEntriesCsv([entry]))[1].split(',')).toHaveLength(DAILY_HEADERS.length);
  });

  it('leaves unlogged fields empty', () => {
    expect(lines(buildDailyEntriesCsv([makeEntry('2026-08-10')]))[1]).toBe('2026-08-10,,,,,,,,,,,no,,,,,');
  });

  it('sorts oldest first regardless of input order', () => {
    // Screens list newest-first; a file you read top to bottom should run forwards
    // in time, so the builder owns the order rather than trusting its caller.
    const csv = lines(buildDailyEntriesCsv([makeEntry('2026-08-10'), makeEntry('2026-08-08'), makeEntry('2026-08-09')]));
    expect(csv.slice(1)).toEqual([
      '2026-08-08,,,,,,,,,,,no,,,,,',
      '2026-08-09,,,,,,,,,,,no,,,,,',
      '2026-08-10,,,,,,,,,,,no,,,,,',
    ]);
  });

  it('does not mutate the array it was given', () => {
    const entries = [makeEntry('2026-08-10'), makeEntry('2026-08-08')];
    buildDailyEntriesCsv(entries);
    expect(entries.map((e) => e.date)).toEqual(['2026-08-10', '2026-08-08']);
  });

  it('escapes a note containing a comma', () => {
    const csv = lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { notes: 'tired, but lifted' })]));
    expect(csv[1]).toBe('2026-08-10,,,,,,,,,,,no,,,,,"tired, but lifted"');
  });

  describe('text a spreadsheet would run as a formula', () => {
    it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx'])('marks %j as text', (text) => {
      expect(csvText(text)).toBe(`'${text}`);
    });

    it('leaves ordinary text alone, including a dash or equals sign that is not first', () => {
      expect(csvText('felt good')).toBe('felt good');
      expect(csvText('5 - 3 = 2')).toBe('5 - 3 = 2');
      expect(csvText('')).toBe('');
      expect(csvText(null)).toBeNull();
    });

    it('marks the reps, which are typed as free text, and still quotes them for their commas', () => {
      const lifts = lines(buildLiftEntriesCsv([makeLift({ reps: '=1+1,2' })]));
      expect(lifts[1]).toContain(`,"'=1+1,2",`);
    });

    it('marks a note, workout, finisher, exercise, day type and load label in the files', () => {
      const daily = lines(
        buildDailyEntriesCsv([makeEntry('2026-08-10', { notes: '=HYPERLINK("x")', workoutType: '+Run', finisher: '-Core' })])
      );
      expect(daily[1]).toBe(`2026-08-10,,,,,,,,,,'+Run,no,,,,'-Core,"'=HYPERLINK(""x"")"`);
      const lifts = lines(buildLiftEntriesCsv([makeLift({ exerciseName: '=cmd', dayType: '@x', loadLabel: '-red' })]));
      expect(lifts[1]).toContain(",'@x,,'=cmd,");
      expect(lifts[1]).toContain(",'-red,");
    });

    it('never touches a negative number, which is a number and not text', () => {
      expect(lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { weight: -1 })]))[1]).toContain(',-1,');
    });
  });

  it('keeps a note with a newline on one row', () => {
    const csv = buildDailyEntriesCsv([makeEntry('2026-08-10', { notes: 'a\nb' })]);
    // Three physical lines (header, and a row split across two), but still one record:
    // the newline lives inside quotes.
    expect(lines(csv)[1]).toBe('2026-08-10,,,,,,,,,,,no,,,,,"a\nb"');
  });

  it('exports the waist measurement', () => {
    // Weekly rather than daily, so most rows are blank here -- that blank must stay blank
    // rather than becoming a 0-inch waist in whatever reads the file.
    const rows = lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { waistInches: 38.5 })]));
    expect(rows[0].split(',')).toContain('Waist (in)');
    expect(rows[1]).toBe('2026-08-10,,38.5,,,,,,,,,no,,,,,');
  });

  it('exports the sleep-quality rating', () => {
    const rows = lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { sleepQuality: 4 })]));
    expect(rows[0].split(',')).toContain('Sleep quality (1-5)');
    expect(rows[1]).toBe('2026-08-10,,,,,,,4,,,,no,,,,,');
  });

  it('writes the life-happened flag as yes/no, not 1/0', () => {
    const flagged = lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { lifeHappened: true })]));
    expect(flagged[0].split(',')).toContain('Life happened');
    expect(flagged[1]).toContain(',yes,');
    const plain = lines(buildDailyEntriesCsv([makeEntry('2026-08-10')]));
    // Never blank: unlike a measurement, an unmarked day is a real "no".
    expect(plain[1]).toContain(',no,');
  });

  it('does not round a weight away', () => {
    expect(lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { weight: 229.2 })]))[1]).toContain('229.2');
  });
});

describe('buildLiftEntriesCsv', () => {
  it('writes a header row even with no lifts', () => {
    expect(lines(buildLiftEntriesCsv([]))).toEqual([LIFT_HEADERS.join(',')]);
  });

  it('writes every column in header order', () => {
    expect(lines(buildLiftEntriesCsv([makeLift()]))[1]).toBe('2026-08-10,Upper 1,,Bench Press,185,,"8,8,7,6",no,');
  });

  it('has one header per column it writes', () => {
    expect(lines(buildLiftEntriesCsv([makeLift({ reps: '8' })]))[1].split(',')).toHaveLength(LIFT_HEADERS.length);
  });

  it('quotes reps so a set list stays in one column', () => {
    expect(lines(buildLiftEntriesCsv([makeLift({ reps: '10,10,9' })]))[1]).toContain('"10,10,9"');
  });

  it('leaves an unlogged weight or reps empty', () => {
    expect(lines(buildLiftEntriesCsv([makeLift({ weight: null, reps: null })]))[1]).toBe(
      '2026-08-10,Upper 1,,Bench Press,,,,no,'
    );
  });

  it('exports a band label and the assisted flag', () => {
    const rows = lines(
      buildLiftEntriesCsv([makeLift({ weight: null, loadLabel: 'Green', reps: '15,15', assisted: true })])
    );
    expect(rows[0].split(',')).toEqual(expect.arrayContaining(['Band', 'Assisted']));
    expect(rows[1]).toBe('2026-08-10,Upper 1,,Bench Press,,Green,"15,15",yes,');
  });

  it('sorts by date, then exercise within a date', () => {
    const rows = lines(
      buildLiftEntriesCsv([
        makeLift({ id: 1, date: '2026-08-10', exerciseName: 'Row' }),
        makeLift({ id: 2, date: '2026-08-08', exerciseName: 'Squat' }),
        makeLift({ id: 3, date: '2026-08-10', exerciseName: 'Bench Press' }),
      ])
    ).slice(1);
    expect(rows.map((r) => r.split(',').slice(0, 4).join(' '))).toEqual([
      '2026-08-08 Upper 1  Squat',
      '2026-08-10 Upper 1  Bench Press',
      '2026-08-10 Upper 1  Row',
    ]);
  });

  it('does not mutate the array it was given', () => {
    const lifts = [makeLift({ id: 1, date: '2026-08-10' }), makeLift({ id: 2, date: '2026-08-08' })];
    buildLiftEntriesCsv(lifts);
    expect(lifts.map((l) => l.date)).toEqual(['2026-08-10', '2026-08-08']);
  });
});

describe('exportFileName', () => {
  it('names the file for its contents and the day it was taken', () => {
    expect(exportFileName('daily', '2026-08-10')).toBe('regymin-daily-2026-08-10.csv');
  });

  it('distinguishes the two exports', () => {
    expect(exportFileName('lifts', '2026-08-10')).toBe('regymin-lifts-2026-08-10.csv');
  });
});

describe('runs and finishers in the daily export', () => {
  it('exports the run as distance and seconds', () => {
    // Seconds rather than "29:42": a spreadsheet can divide a number to get pace, and
    // cannot divide a clock string. The app formats it; the file keeps it computable.
    const rows = lines(
      buildDailyEntriesCsv([makeEntry('2026-08-10', { runDistanceMi: 3.1, runDurationSec: 1782 })])
    );
    expect(rows[0].split(',')).toEqual(expect.arrayContaining(['Run (mi)', 'Run time (s)']));
    expect(rows[1]).toBe('2026-08-10,,,,,,,,,,,no,3.1,1782,,,');
  });

  it('leaves a day with no run blank rather than zero', () => {
    const rows = lines(buildDailyEntriesCsv([makeEntry('2026-08-10')]));
    expect(rows[1]).toBe('2026-08-10,,,,,,,,,,,no,,,,,');
  });

  it('writes a non-finite duration as empty rather than "NaN"', () => {
    // Same guard every other number gets. A duration reaches the file straight from the
    // database, and "NaN" in a spreadsheet column is worse than a blank.
    const rows = lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { runDurationSec: NaN })]));
    expect(rows[1]).toBe('2026-08-10,,,,,,,,,,,no,,,,,');
  });

  it('exports the finisher you landed on', () => {
    const rows = lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { finisher: 'Afterburner' })]));
    expect(rows[0].split(',')).toContain('Finisher');
    expect(rows[1]).toContain(',Afterburner,');
  });

  it('still writes one header per column', () => {
    const entry = makeEntry('2026-08-10', { runDistanceMi: 3.1, runDurationSec: 1782, finisher: 'Afterburner' });
    expect(lines(buildDailyEntriesCsv([entry]))[1].split(',')).toHaveLength(DAILY_HEADERS.length);
  });
});

describe('effort in the lift export', () => {
  it('writes the rating as a number', () => {
    expect(lines(buildLiftEntriesCsv([makeLift({ rir: 2 })]))[1]).toMatch(/,2$/);
  });

  it('writes a set taken to failure as 0, not as blank', () => {
    // Zero is a claim and blank is the absence of one. A spreadsheet that cannot tell them
    // apart cannot reproduce the estimate the app shows.
    expect(lines(buildLiftEntriesCsv([makeLift({ rir: 0 })]))[1]).toMatch(/,0$/);
  });

  it('leaves an unrated session blank', () => {
    expect(lines(buildLiftEntriesCsv([makeLift({ rir: null })]))[1]).toMatch(/,$/);
  });
});

it('writes how hard a run was beside its time', () => {
  const [head, row] = lines(buildDailyEntriesCsv([makeEntry('2026-08-10', { runDurationSec: 1782, runEffort: 'Hard' })]));
  const at = head.split(',').indexOf('Run effort');
  expect(head.split(',')[at - 1]).toContain('Run');
  expect(row.split(',')[at]).toBe('Hard');
});

describe('every field has a column', () => {
  // Typed by the entry itself, so a new field stops the typecheck here until it is given a header.
  const DAILY: Record<keyof DailyEntry, string> = {
    date: 'Date',
    weight: 'Weight (lb)',
    waistInches: 'Waist (in)',
    calories: 'Calories',
    protein: 'Protein (g)',
    water: 'Water (oz)',
    sleepHours: 'Sleep (hours)',
    sleepQuality: 'Sleep quality (1-5)',
    steps: 'Steps',
    energyRating: 'Energy (1-5)',
    workoutType: 'Workout',
    lifeHappened: 'Life happened',
    runDistanceMi: 'Run (mi)',
    runDurationSec: 'Run time (s)',
    runEffort: 'Run effort',
    finisher: 'Finisher',
    notes: 'Notes',
  };
  /** Null for the row id, which is the database's own and not part of the log. */
  const LIFT: Record<keyof LiftEntry, string | null> = {
    id: null,
    date: 'Date',
    dayType: 'Day type',
    variation: 'Variation',
    exerciseName: 'Exercise',
    weight: 'Weight (lb)',
    loadLabel: 'Band',
    reps: 'Reps',
    assisted: 'Assisted',
    rir: 'Reps in reserve',
  };

  it('in the daily file', () => {
    expect(Object.keys(makeEntry('2026-08-10')).map((k) => DAILY[k as keyof DailyEntry])).not.toContain(undefined);
    expect([...DAILY_HEADERS].sort()).toEqual(Object.values(DAILY).sort());
  });

  it('in the lifts file', () => {
    expect(Object.keys(makeLift()).map((k) => LIFT[k as keyof LiftEntry])).not.toContain(undefined);
    expect([...LIFT_HEADERS].sort()).toEqual(Object.values(LIFT).filter((h) => h != null).sort());
  });

  it('writes the variation beside the day type, blank for sets from before variations', () => {
    const rows = lines(buildLiftEntriesCsv([makeLift({ variation: 'B', reps: '8' }), makeLift({ date: '2026-08-11' })]));
    expect(rows[0]).toContain('Day type,Variation,Exercise');
    expect(rows[1]).toBe('2026-08-10,Upper 1,B,Bench Press,185,,8,no,');
    expect(rows[2]).toContain('2026-08-11,Upper 1,,Bench Press,');
  });
});
