import { ALL_EQUIPMENT, SELECTABLE_PROGRAMS, VARIATIONS, exercisesFor } from '@/constants/exercises';
import { DATABASE_VERSION } from '@/db/schema';
import type { LiftEntry, Settings } from '@/db/schema';
import { toDateKey } from '@/lib/calculations';
import {
  BACKUP_FORMAT,
  MAX_BACKUP_BYTES,
  backupByteLength,
  buildBackup,
  encodeBackup,
  exceedsBackupLimit,
  parseBackup,
  summarizeBackup,
} from '@/lib/cloud-backup';

import { makeEntry } from './fixtures';

function makeSettings(over: Partial<Settings> = {}): Omit<Settings, 'id'> {
  const { id: _id, ...rest } = {
    id: 1 as const,
    startWeight: 230,
    goalWeight: 195,
    heightInches: 74,
    age: 37,
    deficitTarget: 500,
    trainingDays: [1, 3, 5],
    runDays: [],
    equipment: [],
    variations: {},
    dailyReminderMin: null,
    weeklyReminderMin: null,
    trainingTime: null,
    trainingPlace: null,
    healthSyncEnabled: true,
    waterGoalOz: null,
    waterReminders: false,
    ...over,
  };
  return rest;
}

function makeLift(over: Partial<LiftEntry> = {}): LiftEntry {
  return {
    id: 42,
    date: '2026-08-10',
    dayType: 'Full Body',
    exerciseName: 'Barbell Deadlift',
    weight: 225,
    loadLabel: null,
    reps: '8,8,7',
    variation: null,
    assisted: false,
    rir: null,
    ...over,
  };
}

function build(over: Partial<Parameters<typeof buildBackup>[0]> = {}) {
  return buildBackup({
    dailyEntries: [makeEntry('2026-08-10', { weight: 229.2 })],
    liftEntries: [makeLift()],
    settings: makeSettings(),
    appVersion: '1.0.0',
    createdAt: '2026-08-12T18:00:00.000Z',
    ...over,
  });
}

/** The checks on a row are the same in both formats. These tests change a row by name, so they write one object per
 *  row, which is the earlier format; the compact one has tests of its own below. */
function asObjectRows(raw: unknown) {
  return isObject(raw) && raw.format === BACKUP_FORMAT && 'dailyEntries' in raw ? { ...raw, format: 1 } : raw;
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Whatever `parseBackup` accepts, unwrapped -- or a failed test naming the reason. */
function parsed(raw: unknown) {
  const result = parseBackup(asObjectRows(raw));
  if (!result.ok) throw new Error(`expected a valid backup, got: ${result.reason}`);
  return result.payload;
}

function reasonFor(raw: unknown): string {
  const result = parseBackup(asObjectRows(raw));
  if (result.ok) throw new Error('expected the backup to be rejected');
  return result.reason;
}

describe('buildBackup', () => {
  it('stamps the format and the schema version it was taken at', () => {
    // Both are read back before anything is written to the database. The format describes
    // this envelope; the schema version describes the columns inside it.
    const payload = build();
    expect(payload.format).toBe(BACKUP_FORMAT);
    expect(payload.schemaVersion).toBe(DATABASE_VERSION);
  });

  it('records when it was taken and by which build', () => {
    const payload = build();
    expect(payload.createdAt).toBe('2026-08-12T18:00:00.000Z');
    expect(payload.appVersion).toBe('1.0.0');
  });

  it('carries every daily entry', () => {
    const payload = build({ dailyEntries: [makeEntry('2026-08-09'), makeEntry('2026-08-10')] });
    expect(payload.dailyEntries.map((e) => e.date)).toEqual(['2026-08-09', '2026-08-10']);
  });

  it('drops the local lift id', () => {
    // `id` is an AUTOINCREMENT rowid. It means nothing off this device, and restoring it
    // would collide with rowids the restoring database has already handed out.
    const payload = build();
    expect(payload.liftEntries[0]).not.toHaveProperty('id');
    expect(payload.liftEntries[0].exerciseName).toBe('Barbell Deadlift');
  });

  it('drops the settings singleton id', () => {
    expect(build().settings).not.toHaveProperty('id');
  });

  it('keeps a null measurement null rather than dropping the key', () => {
    // JSON.stringify omits undefined but keeps null. A dropped key and a null read the
    // same on the way back only if the parser defaults it -- so keep it explicit here.
    const payload = build({ dailyEntries: [makeEntry('2026-08-10')] });
    expect(payload.dailyEntries[0].weight).toBeNull();
    expect('weight' in payload.dailyEntries[0]).toBe(true);
  });
});

describe('encodeBackup', () => {
  it('round-trips through JSON unchanged', () => {
    const payload = build();
    expect(parsed(JSON.parse(encodeBackup(payload)))).toEqual(payload);
  });

  it('survives a note containing quotes and newlines', () => {
    const notes = 'felt "strong"\nback a bit tight';
    const payload = build({ dailyEntries: [makeEntry('2026-08-10', { notes })] });
    expect(parsed(JSON.parse(encodeBackup(payload))).dailyEntries[0].notes).toBe(notes);
  });
});

describe('the compact encoding', () => {
  // A row used to repeat every field name, which was most of a lift's bytes and why the cloud limit came sooner than it
  // should. Names are written once and rows are arrays; the reader rebuilds the same records and validates them as before.
  const wire = (payload: ReturnType<typeof build>) => JSON.parse(encodeBackup(payload));

  it('writes each field name once, not once per row', () => {
    // The number a stored document carries: 1 is one object per row, 2 is this.
    expect(wire(build()).format).toBe(2);
    const payload = build({
      liftEntries: [makeLift({ exerciseName: 'Barbell Squat' }), makeLift({ exerciseName: 'Barbell Deadlift' })],
    });
    const json = encodeBackup(payload);
    expect(json.split('"exerciseName"')).toHaveLength(2);
    expect(wire(payload).liftRows[0]).toEqual(expect.arrayContaining(['Barbell Squat']));
    expect(backupByteLength(json)).toBeLessThan(backupByteLength(JSON.stringify(payload)));
  });

  it('carries every field of every row out and back, nulls and booleans included', () => {
    const payload = build({
      dailyEntries: [
        makeEntry('2026-08-09', { weight: 229.2, lifeHappened: true, notes: 'a,b "c"', finisher: null }),
        makeEntry('2026-08-10'),
      ],
      liftEntries: [
        makeLift({ assisted: true, rir: 0, weight: null, loadLabel: 'Green', variation: 'B' }),
        makeLift({ exerciseName: 'Plank', reps: '45s', rir: null }),
      ],
    });
    expect(parsed(wire(payload))).toEqual(payload);
  });

  it('loses no field from a row that has one the others lack', () => {
    const extra = { ...makeLift({ exerciseName: 'Plank' }), tempo: '3-1-1' };
    const payload = build({ liftEntries: [makeLift(), extra] });
    const doc = wire(payload);
    expect(doc.liftColumns).toContain('tempo');
    expect(doc.liftRows[0][doc.liftColumns.indexOf('tempo')]).toBeNull();
    expect(doc.liftRows[1][doc.liftColumns.indexOf('tempo')]).toBe('3-1-1');
  });

  it('round-trips an empty backup', () => {
    const payload = build({ dailyEntries: [], liftEntries: [] });
    expect(parsed(wire(payload))).toEqual(payload);
  });

  it('still reads a backup written in the earlier format, one object per row', () => {
    const payload = build({ liftEntries: [makeLift({ rir: 3 })] });
    const legacy = { ...JSON.parse(JSON.stringify(payload)), format: 1 };
    expect(legacy.liftEntries[0].exerciseName).toBe('Barbell Deadlift');
    expect(parsed(legacy)).toEqual({ ...payload, format: BACKUP_FORMAT });
  });

  it('reads a field the row lacks as missing, and ignores a column it does not know', () => {
    const doc = wire(build({ liftEntries: [makeLift({ rir: 2 })] }));
    doc.liftColumns.push('somethingNew');
    doc.liftRows[0].push('x');
    expect(parsed(doc).liftEntries[0]).toMatchObject({ exerciseName: 'Barbell Deadlift', rir: 2 });
    const short = wire(build({ liftEntries: [makeLift({ rir: 2 })] }));
    short.liftRows[0] = short.liftRows[0].slice(0, short.liftColumns.indexOf('rir'));
    expect(parsed(short).liftEntries[0].rir).toBeNull();
  });

  it('rejects a row that is not a row, or has lost its date or name, as before', () => {
    const base = () => wire(build());
    const notRow = base();
    notRow.dailyRows[0] = 'oops';
    expect(reasonFor(notRow)).toMatch(/Daily entry 1 has no date/);

    const noDate = base();
    noDate.liftRows[0][noDate.liftColumns.indexOf('date')] = '';
    expect(reasonFor(noDate)).toMatch(/Lift 1 has no date/);

    const noName = base();
    noName.liftRows[0][noName.liftColumns.indexOf('exerciseName')] = null;
    expect(reasonFor(noName)).toMatch(/Lift 1 has no exercise name/);
  });

  it('rejects columns or rows that are not lists, rather than restoring nothing', () => {
    const noColumns = wire(build());
    noColumns.liftColumns = 'date';
    expect(reasonFor(noColumns)).toMatch(/no lift entries/);

    const noRows = wire(build());
    delete noRows.dailyRows;
    expect(reasonFor(noRows)).toMatch(/no daily entries/);
  });
});

describe('backupByteLength', () => {
  it('counts UTF-8 bytes, not characters', () => {
    // The Firestore limit is on bytes. An emoji in a note is one character and four bytes,
    // and counting characters would under-report right up to the point of a rejected write.
    expect(backupByteLength('abc')).toBe(3);
    expect(backupByteLength('💪')).toBe(4);
  });

  it('leaves headroom under the Firestore 1 MiB document limit', () => {
    // The limit covers field names, the document path and internal overhead as well as the
    // value, so the payload budget has to sit below it rather than at it.
    expect(MAX_BACKUP_BYTES).toBeLessThan(1024 * 1024);
  });

  it('passes a realistic backup and fails an oversized one', () => {
    expect(exceedsBackupLimit(encodeBackup(build()))).toBe(false);
    expect(exceedsBackupLimit('x'.repeat(MAX_BACKUP_BYTES + 1))).toBe(true);
  });

  it('accepts a payload exactly at the limit', () => {
    expect(exceedsBackupLimit('x'.repeat(MAX_BACKUP_BYTES))).toBe(false);
  });
});

describe('parseBackup rejects what it cannot safely restore', () => {
  it('refuses a value that is not an object', () => {
    expect(reasonFor(null)).toMatch(/not a Regymin backup/i);
    expect(reasonFor('{}')).toMatch(/not a Regymin backup/i);
    expect(reasonFor([])).toMatch(/not a Regymin backup/i);
  });

  it('refuses an unknown envelope format', () => {
    expect(reasonFor({ ...build(), format: 99 })).toMatch(/format/i);
  });

  it('refuses a backup written by a newer schema', () => {
    // The newer build stored columns this one has no place to put. Restoring would drop
    // them silently, which is worse than refusing -- so say to update the app instead.
    const reason = reasonFor({ ...build(), schemaVersion: DATABASE_VERSION + 1 });
    expect(reason).toMatch(/newer version/i);
    expect(reason).toMatch(/update/i);
  });

  it('accepts a backup written by an older schema', () => {
    // The older payload simply lacks the newer columns; the parser fills them in.
    expect(parsed({ ...build(), schemaVersion: 1 }).schemaVersion).toBe(1);
  });

  it('refuses missing or non-array entry lists', () => {
    expect(reasonFor({ ...build(), dailyEntries: undefined })).toMatch(/daily/i);
    expect(reasonFor({ ...build(), liftEntries: 'none' })).toMatch(/lift/i);
  });

  it('refuses missing settings', () => {
    expect(reasonFor({ ...build(), settings: null })).toMatch(/settings/i);
  });

  it('refuses a daily entry with no date, naming where it is', () => {
    // Never dropped quietly: a restore that silently discards a row is the exact failure
    // a backup exists to prevent.
    const payload = build();
    const broken = { ...payload, dailyEntries: [makeEntry('2026-08-09'), { weight: 200 }] };
    expect(reasonFor(broken)).toMatch(/daily entry 2\b/i);
  });

  it('refuses a daily entry whose date is an empty string', () => {
    // `date` is the primary key. An empty one is not a row with a missing field, it is a
    // row that would collide with every other empty-dated row and overwrite them.
    const payload = build();
    expect(reasonFor({ ...payload, dailyEntries: [{ ...payload.dailyEntries[0], date: '' }] })).toMatch(
      /daily entry 1\b/i
    );
  });

  it('refuses a lift whose date is an empty string', () => {
    const payload = build();
    expect(reasonFor({ ...payload, liftEntries: [{ ...payload.liftEntries[0], date: '' }] })).toMatch(/lift 1\b/i);
  });

  it('restores a backup whose days the app itself could have written, including a reset clock', () => {
    // A phone whose clock went back to 1970 logs 1970-01-01 (1969-12-31 in the Americas). The app wrote
    // that day into the backup, so the restore must take it: a restore stricter than the writer would
    // leave a lost phone with nothing recoverable.
    for (const date of ['1969-12-31', '1970-01-01', '2000-02-29', '2099-12-31']) {
      const payload = build();
      const restored = parsed({
        ...payload,
        dailyEntries: [{ ...payload.dailyEntries[0], date }],
        liftEntries: [{ ...payload.liftEntries[0], date }],
      });
      expect(restored.dailyEntries[0].date).toBe(date);
      expect(restored.liftEntries[0].date).toBe(date);
    }
  });

  it('round-trips every day the clock can give, from the epoch to far ahead', () => {
    for (const date of [toDateKey(new Date(0)), toDateKey(new Date(86_399_999)), '2100-01-01']) {
      const payload = buildBackup({
        dailyEntries: [makeEntry(date)],
        liftEntries: [],
        settings: makeSettings(),
        appVersion: '1.0.0',
        createdAt: '2026-08-01T00:00:00.000Z',
      });
      expect(parseBackup(JSON.parse(encodeBackup(payload))).ok).toBe(true);
    }
  });

  it.each(['banana', '2026-02-30', '0000-01-01', '1899-12-31', '2026-08-09T10:00:00', '=HYPERLINK("x")'])(
    'refuses a date that is not a real day: %s',
    (date) => {
      // The restore writes straight into the database and the dates reach the export. An invalid one
      // is refused, like a missing one, rather than stored under that name.
      const payload = build();
      expect(reasonFor({ ...payload, dailyEntries: [{ ...payload.dailyEntries[0], date }] })).toMatch(
        /daily entry 1\b.*real day/i
      );
      expect(reasonFor({ ...payload, liftEntries: [{ ...payload.liftEntries[0], date }] })).toMatch(
        /lift 1\b.*real day/i
      );
    }
  );

  it('accepts a real day, including one after today (a day logged in another timezone)', () => {
    const payload = build();
    expect(parsed({ ...payload, dailyEntries: [{ ...payload.dailyEntries[0], date: '2099-01-01' }] }).dailyEntries[0].date).toBe(
      '2099-01-01'
    );
  });

  it('refuses a lift with no exercise name', () => {
    const payload = build();
    const { exerciseName: _drop, ...noName } = payload.liftEntries[0];
    expect(reasonFor({ ...payload, liftEntries: [noName] })).toMatch(/lift 1\b/i);
  });
});

describe('parseBackup normalizes what it accepts', () => {
  it('fills a column the older backup did not have', () => {
    const payload = build();
    const { sleepQuality: _a, lifeHappened: _b, ...older } = payload.dailyEntries[0];
    const restored = parsed({ ...payload, schemaVersion: 5, dailyEntries: [older] });
    expect(restored.dailyEntries[0].sleepQuality).toBeNull();
    // An absent flag is a real "no", the same default the v7 migration gave every
    // existing row -- not a null that would break the boolean type.
    expect(restored.dailyEntries[0].lifeHappened).toBe(false);
  });

  it('turns a non-finite number back into a missing measurement', () => {
    // JSON has no NaN or Infinity, so these arrive as null or as a string like "NaN"
    // depending on what wrote them. Either way it is not a weight.
    const payload = build();
    const restored = parsed({
      ...payload,
      dailyEntries: [{ ...payload.dailyEntries[0], weight: 'NaN', steps: null }],
    });
    expect(restored.dailyEntries[0].weight).toBeNull();
    expect(restored.dailyEntries[0].steps).toBeNull();
  });

  it('drops a NaN or Infinity that arrived as a real number', () => {
    // Not reachable through JSON, but `parseBackup` is the last gate before an INSERT and
    // is called on in-memory objects too. SQLite would take the value and every later
    // average would come out NaN.
    const payload = build();
    const restored = parsed({
      ...payload,
      dailyEntries: [{ ...payload.dailyEntries[0], weight: NaN, calories: Infinity }],
    });
    expect(restored.dailyEntries[0].weight).toBeNull();
    expect(restored.dailyEntries[0].calories).toBeNull();
  });

  it('keeps a real zero', () => {
    const payload = build();
    const restored = parsed({ ...payload, dailyEntries: [{ ...payload.dailyEntries[0], steps: 0 }] });
    expect(restored.dailyEntries[0].steps).toBe(0);
  });

  it('restores band loads and the assisted flag', () => {
    const payload = build({
      liftEntries: [makeLift({ weight: null, loadLabel: 'Green', reps: '15,15', assisted: true })],
    });
    const lift = parsed(JSON.parse(encodeBackup(payload))).liftEntries[0];
    expect(lift.weight).toBeNull();
    expect(lift.loadLabel).toBe('Green');
    expect(lift.assisted).toBe(true);
  });

  it('coerces a truthy non-boolean flag rather than storing it verbatim', () => {
    // SQLite stores these as 0/1 and the app compares with ===. A 1 arriving from a
    // hand-edited backup must become true, not stay a number.
    const payload = build();
    const restored = parsed({
      ...payload,
      liftEntries: [{ ...payload.liftEntries[0], assisted: 1 }],
      dailyEntries: [{ ...payload.dailyEntries[0], lifeHappened: 1 }],
    });
    expect(restored.liftEntries[0].assisted).toBe(true);
    expect(restored.dailyEntries[0].lifeHappened).toBe(true);
  });

  it('falls back to the default training days when they are missing or empty', () => {
    const payload = build();
    const restored = parsed({ ...payload, settings: { ...payload.settings, trainingDays: [] } });
    expect(restored.settings.trainingDays).toEqual([1, 3, 5]);
  });

  it('carries the run schedule, and keeps an empty one empty', () => {
    // Unlike trainingDays this has no fallback: a backup taken before runs existed must
    // not come back claiming you run three days a week.
    expect(parsed(build({ settings: makeSettings({ runDays: [2, 6] }) })).settings.runDays).toEqual([2, 6]);
    expect(parsed(build()).settings.runDays).toEqual([]);
    const payload = build();
    const { runDays: _drop, ...older } = payload.settings;
    expect(parsed({ ...payload, schemaVersion: 9, settings: older }).settings.runDays).toEqual([]);
  });

  describe('equipment', () => {
    // A backup taken before schema v10 has no equipment list, and a fresh install starts on everything
    // the catalog assumes. Restoring the older backup as "no equipment" would hide every barbell and
    // dumbbell exercise on a phone that never said so. A list that is there, empty included, is an answer.
    const without = (over: Record<string, unknown> = {}) => {
      const payload = build();
      const { equipment: _drop, ...older } = payload.settings;
      return parsed({ ...payload, schemaVersion: 9, settings: { ...older, ...over } }).settings.equipment;
    };

    it('fills in the fresh-install default when the backup has no equipment list', () => {
      expect(without()).toEqual([...ALL_EQUIPMENT]);
    });

    it('does the same for a list that is not a list', () => {
      for (const value of [null, 'barbell,bench', 7, {}]) {
        expect(without({ equipment: value })).toEqual([...ALL_EQUIPMENT]);
      }
    });

    it('treats a list of only names it does not know as unreadable, not as bodyweight only', () => {
      // A future rename must not silently strip a person of their kit on a restore.
      expect(without({ equipment: ['resistance bands'] })).toEqual([...ALL_EQUIPMENT]);
    });

    it('keeps an empty list empty: bodyweight only is a real answer', () => {
      expect(parsed(build({ settings: makeSettings({ equipment: [] }) })).settings.equipment).toEqual([]);
    });

    it('keeps the kit that was chosen', () => {
      const chosen = ALL_EQUIPMENT.slice(0, 2);
      expect(parsed(build({ settings: makeSettings({ equipment: [...chosen] }) })).settings.equipment).toEqual(chosen);
    });
  });

  it('keeps chosen training days', () => {
    const payload = build({ settings: makeSettings({ trainingDays: [2, 4, 6] }) });
    expect(parsed(payload).settings.trainingDays).toEqual([2, 4, 6]);
  });

  it('does not carry over anything the payload made up', () => {
    // A restore writes straight into the database; the parser is the only thing standing
    // between a stored document and an UPDATE, so it must produce exactly the app's shape.
    const restored = parsed({ ...build(), somethingElse: 'ignored' });
    expect(restored).not.toHaveProperty('somethingElse');
  });
});

describe('summarizeBackup', () => {
  it('counts what is in the backup and the span it covers', () => {
    const payload = build({
      dailyEntries: [makeEntry('2026-08-10'), makeEntry('2026-06-01'), makeEntry('2026-07-04')],
      liftEntries: [makeLift(), makeLift({ exerciseName: 'Pull-ups' })],
    });
    expect(summarizeBackup(payload)).toEqual({
      days: 3,
      lifts: 2,
      firstDate: '2026-06-01',
      lastDate: '2026-08-10',
      createdAt: '2026-08-12T18:00:00.000Z',
    });
  });

  it('spans the days that only have lifts on them too, since lifting writes no daily row', () => {
    const payload = build({
      dailyEntries: [makeEntry('2026-08-09')],
      liftEntries: [makeLift({ date: '2026-07-15' }), makeLift({ date: '2026-08-20', exerciseName: 'Pull-ups' })],
    });
    // `days` stays the logged days; the span covers everything in the backup.
    expect(summarizeBackup(payload)).toMatchObject({ days: 1, lifts: 2, firstDate: '2026-07-15', lastDate: '2026-08-20' });
  });

  it('reports no span for an empty backup rather than an invented one', () => {
    const summary = summarizeBackup(build({ dailyEntries: [], liftEntries: [] }));
    expect(summary).toMatchObject({ days: 0, lifts: 0, firstDate: null, lastDate: null });
  });
});

describe('effort in a backup', () => {
  it('carries the rating out and back', () => {
    const payload = build({ liftEntries: [makeLift({ rir: 2 })] });
    expect(parsed(JSON.parse(encodeBackup(payload))).liftEntries[0].rir).toBe(2);
  });

  it('reads a backup taken before the column existed as unrated', () => {
    // Absent is not zero. A v12 backup makes no claim about effort, and restoring it as
    // "every set to failure" would rewrite the estimates drawn from it.
    const older = {
      format: 1,
      schemaVersion: 12,
      createdAt: '2026-08-01T10:00:00.000Z',
      appVersion: '1.0.0',
      dailyEntries: [],
      liftEntries: [
        {
          date: '2026-08-01',
          dayType: 'Full Body',
          exerciseName: 'Barbell Bench Press',
          weight: 185,
          loadLabel: null,
          reps: '8,8,7',
          variation: 'A',
          assisted: false,
        },
      ],
      settings: makeSettings(),
    };
    expect(parsed(older).liftEntries[0].rir).toBeNull();
  });
});

describe('how long the backup limit lasts', () => {
  /**
   * `heavy`: the most one year can cost -- every field filled every day, a note, a run every other day, a finisher,
   * and five sessions a week (the three programs, Mobility and Core, cycling through the cuts), each exercise with
   * a weight, a load label, six sets of reps and a rating. `typical`: the weigh-in and the usual numbers every day,
   * three sessions a week and no extras. Years until the limit read off the first is a floor, off the second a guess.
   */
  function loggedYears(years: number, heavy: boolean) {
    const dailyEntries = [];
    const liftEntries = [];
    const start = new Date(Date.UTC(2020, 0, 1));
    for (let d = 0; d < years * 365; d++) {
      const date = new Date(start.getTime() + d * 86_400_000).toISOString().slice(0, 10);
      dailyEntries.push(
        makeEntry(date, {
          weight: 229.4,
          calories: 2150,
          protein: 168,
          water: 96,
          sleepHours: 7.25,
          steps: 10432,
          workoutType: 'Push/Pull',
          ...(heavy && {
            waistInches: 38.5,
            sleepQuality: 4,
            energyRating: 4,
            runDistanceMi: d % 2 ? 3.1 : null,
            runDurationSec: d % 2 ? 1612 : null,
            runEffort: d % 2 ? 'Hard' : null,
            finisher: 'Kettlebell Complex',
            notes: 'Felt strong today, slept badly the night before but the warm-up went well and the top set moved fast.',
          }),
        })
      );
      const week = Math.floor(d / 7);
      const day = d % 7;
      if (day > (heavy ? 4 : 2)) continue;
      const program = SELECTABLE_PROGRAMS[day];
      for (const exercise of exercisesFor(program, heavy ? VARIATIONS[week % 3] : 'A')) {
        liftEntries.push(
          makeLift({
            date,
            dayType: program,
            exerciseName: exercise.name,
            weight: 187.5,
            loadLabel: heavy ? 'Medium band' : null,
            reps: heavy ? '8,8,8,7,7,6' : '8,8,7',
            variation: heavy ? VARIATIONS[week % 3] : 'A',
            rir: heavy ? 2 : null,
          })
        );
      }
    }
    return backupByteLength(encodeBackup(build({ dailyEntries, liftEntries })));
  }

  // These pin a measurement, not a requirement: if a new column or a longer name moves them, the limit has moved
  // too, and known-issues item 12 should say so.
  it('holds three years of the heaviest logging but not four', () => {
    const years = (n: number) => loggedYears(n, true);
    expect(years(1)).toBeGreaterThan(200_000);
    expect(years(3)).toBeLessThan(MAX_BACKUP_BYTES);
    expect(years(4)).toBeGreaterThan(MAX_BACKUP_BYTES);
  });

  it('holds just under eight years of typical logging', () => {
    expect(loggedYears(7.9, false)).toBeLessThan(MAX_BACKUP_BYTES);
    expect(loggedYears(8, false)).toBeGreaterThan(MAX_BACKUP_BYTES);
  });

  it('is measured against the limit item 12 states', () => {
    // The years above mean "until 900,000 bytes"; a changed limit changes them, so it must be a visible edit.
    expect(MAX_BACKUP_BYTES).toBe(900_000);
  });
});

describe('run effort in a backup', () => {
  it.each([
    ['Easy', 'Easy'],
    ['Hard', 'Hard'],
    ['flat out', null],
    [3, null],
    [undefined, null],
  ])('reads %s as %s', (stored, read) => {
    const raw = build();
    const [first] = raw.dailyEntries;
    const payload = parsed({ ...raw, dailyEntries: [{ ...first, runEffort: stored }] });

    expect(payload.dailyEntries[0].runEffort).toBe(read);
  });
});

describe('water settings in a backup', () => {
  const roundTrip = (over: Partial<Settings>) =>
    parsed(JSON.parse(encodeBackup(build({ settings: makeSettings(over) })))).settings;

  it('carries the goal and the switch', () => {
    expect(roundTrip({ waterGoalOz: 96.5, waterReminders: true })).toMatchObject({ waterGoalOz: 96.5, waterReminders: true });
  });

  it('reads a backup from before they existed as no goal and reminders off', () => {
    const { waterGoalOz: _goal, waterReminders: _on, ...old } = makeSettings();
    const result = parsed({ ...build(), schemaVersion: 16, settings: old });
    expect(result.settings).toMatchObject({ waterGoalOz: null, waterReminders: false });
  });

  it('keeps a goal at the limit', () => {
    expect(roundTrip({ waterGoalOz: 300 }).waterGoalOz).toBe(300);
  });

  it.each([0, -5, 301, 'lots'])('drops a goal of %p', (waterGoalOz) => {
    expect(roundTrip({ waterGoalOz: waterGoalOz as number }).waterGoalOz).toBeNull();
  });
});
