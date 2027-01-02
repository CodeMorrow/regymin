import type { LiftEntry, Settings } from '@/db/schema';
import { buildBackup, encodeBackup, parseBackup, summarizeBackup } from '@/lib/cloud-backup';
import type { CloudSession } from '@/lib/firebase-rest';

import { makeEntry } from './fixtures';

/**
 * Backup and restore, wired together.
 *
 * The encoding has its own tests. What is checked here is the orchestration around it: that
 * nothing is uploaded without a configured project and a session, that a restore can be
 * previewed without touching the database, that a backup is only recorded as taken once it
 * was actually written, and that a malformed or oversized document fails loudly instead of
 * half-succeeding. The database, the network and the keychain are replaced; the backup
 * format is real.
 */

const SESSION: CloudSession = { uid: 'uid-1', idToken: 't', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 };
const DB = { fake: 'db' } as never;

const SETTINGS: Settings = {
  id: 1,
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
  waterGoalOz: null,
  waterReminders: false,
  trainingTime: null,
  trainingPlace: null,
  healthSyncEnabled: true,
};

function lift(over: Partial<LiftEntry> = {}): LiftEntry {
  return {
    id: 7,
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

interface Options {
  extra?: unknown;
  version?: string | undefined;
}

function load(options: Options = {}) {
  jest.resetModules();
  // `in`, not a default: an explicit undefined is the case being tested, and a default
  // would quietly replace it with the happy path.
  const extra = 'extra' in options ? options.extra : { firebase: { apiKey: 'key', projectId: 'project' } };
  const version = 'version' in options ? options.version : '1.2.0';

  const queries = {
    getSettings: jest.fn(async () => SETTINGS),
    listDailyEntries: jest.fn(async () => [makeEntry('2026-08-09', { weight: 230 }), makeEntry('2026-08-10')]),
    listAllLiftEntries: jest.fn(async () => [lift()]),
    replaceAllData: jest.fn(async () => {}),
    serializeWrite: jest.fn(async (work: () => Promise<unknown>) => work()),
  };
  const auth = {
    currentSession: jest.fn(async () => SESSION as CloudSession | null),
    signIn: jest.fn(async () => SESSION),
    recordBackupAt: jest.fn(async () => {}),
    // By default this phone wrote the stored backup (see `stored`), the single-phone case.
    lastBackupAt: jest.fn(async () => STORED_AT as string | null),
  };
  const rest = {
    writeBackupDocument: jest.fn(async () => {}),
    fetchBackupDocument: jest.fn(async () => null as { json: string } | null),
    deleteBackupDocument: jest.fn(async () => {}),
  };

  jest.doMock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version, extra } } }));
  jest.doMock('@/db/queries', () => queries);
  jest.doMock('@/lib/cloud-auth', () => auth);
  jest.doMock('@/lib/firebase-rest', () => ({ ...jest.requireActual('@/lib/firebase-rest'), ...rest }));

  /* eslint-disable @typescript-eslint/no-require-imports */
  const sync = require('@/lib/cloud-sync') as typeof import('@/lib/cloud-sync');
  const queue = require('@/db/write-queue') as typeof import('@/db/write-queue');
  const { CloudError } = require('@/lib/firebase-rest') as typeof import('@/lib/firebase-rest');
  const { BackupNeedsConfirmation } = require('@/lib/cloud-backup') as typeof import('@/lib/cloud-backup');
  /* eslint-enable @typescript-eslint/no-require-imports */
  return { sync, queue, CloudError, BackupNeedsConfirmation, queries, auth, rest };
}

/** A stored document rewritten as the earlier format, one object per row, so a test can change a row by name. */
function legacy(doc: { dailyColumns: string[]; dailyRows: unknown[][]; liftColumns: string[]; liftRows: unknown[][] }) {
  const { dailyColumns, dailyRows, liftColumns, liftRows, ...rest } = doc;
  const objects = (columns: string[], rows: unknown[][]) =>
    rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
  return { ...rest, format: 1, dailyEntries: objects(dailyColumns, dailyRows), liftEntries: objects(liftColumns, liftRows) };
}

/** The document a backup wrote, decoded back into a payload. */
function writtenPayload(rest: ReturnType<typeof load>['rest']) {
  const [, , document] = rest.writeBackupDocument.mock.calls[0] as unknown as [unknown, unknown, { json: string }];
  return JSON.parse(document.json);
}

describe('cloudConfig', () => {
  it('is the project from app config', () => {
    expect(load().sync.cloudConfig()).toEqual({ apiKey: 'key', projectId: 'project' });
  });

  it('carries only the two fields the REST client uses', () => {
    const { sync } = load({ extra: { firebase: { apiKey: 'k', projectId: 'p', authDomain: 'x', other: 1 } } });
    expect(sync.cloudConfig()).toEqual({ apiKey: 'k', projectId: 'p' });
  });

  it.each([
    ['no extra at all', undefined],
    ['no firebase block', {}],
    ['no apiKey', { firebase: { projectId: 'p' } }],
    ['no projectId', { firebase: { apiKey: 'k' } }],
    ['an empty apiKey', { firebase: { apiKey: '', projectId: 'p' } }],
  ])('is null with %s, which is a supported build', (_name, extra) => {
    const { sync } = load({ extra });
    expect(sync.cloudConfig()).toBeNull();
    expect(sync.isCloudConfigured()).toBe(false);
  });

  it('reports a configured build as configured', () => {
    expect(load().sync.isCloudConfigured()).toBe(true);
  });
});

describe('signInToCloud', () => {
  it('returns the uid of the new session', async () => {
    const { sync, auth } = load();
    expect(await sync.signInToCloud()).toBe('uid-1');
    expect(auth.signIn).toHaveBeenCalledWith({ apiKey: 'key', projectId: 'project' });
  });

  it('explains itself on a build with no project, without trying to sign in', async () => {
    const { sync, auth } = load({ extra: {} });
    await expect(sync.signInToCloud()).rejects.toThrow(/no Firebase project/);
    expect(auth.signIn).not.toHaveBeenCalled();
  });
});

describe('backupNow', () => {
  it('waits its turn behind a restore before reading (item 46b)', async () => {
    const { sync, queue, queries } = load();
    let release = () => {};
    void queue.serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));

    const done = sync.backupNow(DB);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(queries.listDailyEntries).not.toHaveBeenCalled();
    release();
    await done;
    expect(queries.listDailyEntries).toHaveBeenCalled();
  });

  it('refuses on a build with no project, reading and writing nothing', async () => {
    const { sync, queries, rest } = load({ extra: {} });

    await expect(sync.backupNow(DB)).rejects.toThrow(/no Firebase project/);
    expect(queries.listDailyEntries).not.toHaveBeenCalled();
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
  });

  it('uses the session it already has rather than prompting again', async () => {
    const { sync, auth } = load();
    await sync.backupNow(DB);
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it('signs in when there is no session, and uploads with the new one', async () => {
    const { sync, auth, rest } = load();
    auth.currentSession.mockResolvedValue(null);

    await sync.backupNow(DB);

    expect(auth.signIn).toHaveBeenCalledTimes(1);
    expect(rest.writeBackupDocument).toHaveBeenCalledWith(expect.anything(), SESSION, expect.anything());
  });

  it('uploads nothing when sign-in is abandoned', async () => {
    const { sync, auth, rest } = load();
    auth.currentSession.mockResolvedValue(null);
    auth.signIn.mockRejectedValue(new Error('cancelled'));

    await expect(sync.backupNow(DB)).rejects.toThrow('cancelled');
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
  });

  it('backs up every day, every lift and the settings, without database ids', async () => {
    const { sync, rest } = load();
    await sync.backupNow(DB);

    const payload = writtenPayload(rest);
    expect(payload.dailyRows.map((row: string[]) => row[payload.dailyColumns.indexOf('date')])).toEqual(['2026-08-09', '2026-08-10']);
    expect(payload.liftRows).toHaveLength(1);
    expect(payload.liftColumns).not.toContain('id');
    expect(payload.settings).not.toHaveProperty('id');
    expect(payload.settings.goalWeight).toBe(195);
  });

  it('stamps the backup with the app version and one shared timestamp', async () => {
    const { sync, rest, auth } = load({ version: '1.2.0' });
    await sync.backupNow(DB);

    const [, , document] = rest.writeBackupDocument.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { json: string; createdAt: string; appVersion: string; schemaVersion: number },
    ];
    const payload = JSON.parse(document.json);
    expect(document.appVersion).toBe('1.2.0');
    expect(payload.appVersion).toBe('1.2.0');
    expect(payload.createdAt).toBe(document.createdAt);
    expect(document.schemaVersion).toBe(payload.schemaVersion);
    expect(auth.recordBackupAt).toHaveBeenCalledWith(document.createdAt);
  });

  it('falls back to 0.0.0 when the build has no version', async () => {
    const { sync, rest } = load({ version: undefined });
    await sync.backupNow(DB);
    expect(writtenPayload(rest).appVersion).toBe('0.0.0');
  });

  it('writes a document that parses back into the same data', async () => {
    const { sync, rest } = load();
    await sync.backupNow(DB);

    const parsed = parseBackup(writtenPayload(rest));
    expect(parsed.ok).toBe(true);
  });

  it('returns a summary of what was backed up', async () => {
    const { sync } = load();
    const summary = await sync.backupNow(DB);

    expect(summary).toMatchObject({ days: 2, lifts: 1, firstDate: '2026-08-09', lastDate: '2026-08-10' });
  });

  it('does not record a backup as taken when the upload failed', async () => {
    // "Last backed up" is a claim about your data being safe. It must not be made on a failure.
    const { sync, rest, auth } = load();
    rest.writeBackupDocument.mockRejectedValue(new Error('offline'));

    await expect(sync.backupNow(DB)).rejects.toThrow('offline');
    expect(auth.recordBackupAt).not.toHaveBeenCalled();
  });

  it('refuses a backup that has outgrown one document, and uploads nothing', async () => {
    const { sync, queries, rest, auth } = load();
    queries.listAllLiftEntries.mockResolvedValue([lift({ exerciseName: 'x'.repeat(1_000_000) })]);

    await expect(sync.backupNow(DB)).rejects.toThrow(/outgrown a single cloud backup/);
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
    expect(auth.recordBackupAt).not.toHaveBeenCalled();
  });

  it('still backs up a database that is entirely empty', async () => {
    const { sync, queries } = load();
    queries.listDailyEntries.mockResolvedValue([]);
    queries.listAllLiftEntries.mockResolvedValue([]);

    expect(await sync.backupNow(DB)).toMatchObject({ days: 0, lifts: 0, firstDate: null, lastDate: null });
  });
});

const STORED_AT = '2026-08-01T00:00:00.000Z';

/** A backup document as the cloud would hold it, with this many days and lifts in it. */
function stored(days: number, lifts = 0, dates?: string[]) {
  const { id: _id, ...settings } = SETTINGS;
  const payload = buildBackup({
    dailyEntries: (dates ?? Array.from({ length: days }, (_, i) => `2026-07-${String(i + 1).padStart(2, '0')}`)).map((d) =>
      makeEntry(d)
    ),
    liftEntries: Array.from({ length: lifts }, (_, i) => lift({ id: i + 1, exerciseName: `Exercise ${i}` })),
    settings,
    appVersion: '1.0.0',
    createdAt: STORED_AT,
  });
  return { json: encodeBackup(payload) };
}

describe('backupNow: what it will not overwrite without asking', () => {
  // One document holds the only offsite copy. "Back up now" on a new phone before restoring, or
  // after Reset all data, would replace a good backup with a nearly empty one, and the old one
  // cannot be recovered. This phone holds 2 days and 1 lift in these tests.

  it('writes over a stored backup whose days are all on this phone, smaller or the same', async () => {
    // This phone holds 2026-08-09 and 2026-08-10.
    for (const existing of [stored(1, 0, ['2026-08-09']), stored(2, 1, ['2026-08-09', '2026-08-10'])]) {
      const { sync, rest } = load();
      rest.fetchBackupDocument.mockResolvedValue(existing);

      await sync.backupNow(DB);

      expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
    }
  });

  it('refuses when the backup holds a day this phone does not have, even if the phone has more days', async () => {
    // A reset phone that has since logged more, or a second device on the account: the counts say go ahead
    // and the content says a good backup would be lost.
    const { sync, rest, auth, queries, BackupNeedsConfirmation } = load();
    queries.listDailyEntries.mockResolvedValue(['2026-08-09', '2026-08-10', '2026-08-11'].map((d) => makeEntry(d)));
    rest.fetchBackupDocument.mockResolvedValue(stored(2, 0, ['2026-07-01', '2026-08-10']));

    const error = await sync.backupNow(DB).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BackupNeedsConfirmation);
    expect(error).toMatchObject({
      reason: 'different',
      missingDays: ['2026-07-01'],
      stored: { days: 2 },
      local: { days: 3 },
    });
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
    expect(auth.recordBackupAt).not.toHaveBeenCalled();
  });

  it('counts a day that has only lifts, since lifting writes no daily row', async () => {
    // The stored backup has a lift on 07-15 and no daily entry that day; this phone has more days and more
    // lifts but nothing on 07-15. The counts pass and no daily day is missing, but that lift would be lost.
    const { sync, rest, queries, BackupNeedsConfirmation } = load();
    queries.listDailyEntries.mockResolvedValue([makeEntry('2026-08-09'), makeEntry('2026-08-10')]);
    queries.listAllLiftEntries.mockResolvedValue([
      lift({ id: 1, date: '2026-08-10', exerciseName: 'A' }),
      lift({ id: 2, date: '2026-08-10', exerciseName: 'B' }),
    ]);
    const existing = stored(1, 0, ['2026-08-09']);
    const withLift = legacy(JSON.parse(existing.json));
    withLift.liftEntries = [{ ...withLift.liftEntries?.[0], date: '2026-07-15', exerciseName: 'Squat', dayType: 'Lower', weight: 200, loadLabel: null, reps: '5', variation: null, assisted: false, rir: null }];
    rest.fetchBackupDocument.mockResolvedValue({ json: JSON.stringify(withLift) });

    const error = await sync.backupNow(DB).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BackupNeedsConfirmation);
    expect(error).toMatchObject({ reason: 'different', missingDays: ['2026-07-15'] });
  });

  it('does not ask on an ordinary second backup from a phone with a lift-only day', async () => {
    // Both the phone and the stored copy have a lift on 07-15 and no daily row that day: nothing is missing.
    const { sync, rest, queries } = load();
    queries.listDailyEntries.mockResolvedValue([makeEntry('2026-08-09')]);
    queries.listAllLiftEntries.mockResolvedValue([lift({ id: 1, date: '2026-07-15', exerciseName: 'Squat' })]);
    const existing = legacy(JSON.parse(stored(1, 0, ['2026-08-09']).json));
    existing.liftEntries = [{ date: '2026-07-15', dayType: 'Lower', exerciseName: 'Squat', weight: 200, loadLabel: null, reps: '5', variation: null, assisted: false, rir: null }];
    rest.fetchBackupDocument.mockResolvedValue({ json: JSON.stringify(existing) });

    await expect(sync.backupNow(DB)).resolves.toBeDefined();

    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
  });

  it('counts a missing day once, however many entries the backup holds for it', async () => {
    const { sync, rest, BackupNeedsConfirmation } = load();
    const existing = stored(2, 0, ['2026-07-01', '2026-07-01']);
    rest.fetchBackupDocument.mockResolvedValue(existing);

    const error = await sync.backupNow(DB).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BackupNeedsConfirmation);
    expect((error as { missingDays: string[] }).missingDays).toEqual(['2026-07-01']);
  });

  it('names the days it would lose in order, and counts every one', async () => {
    const { sync, rest, BackupNeedsConfirmation } = load();
    rest.fetchBackupDocument.mockResolvedValue(stored(2, 0, ['2026-07-03', '2026-07-01']));

    const error = await sync.backupNow(DB).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BackupNeedsConfirmation);
    expect((error as { missingDays: string[] }).missingDays).toEqual(['2026-07-01', '2026-07-03']);
  });

  it('writes after being told to replace, even over days it does not have', async () => {
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue(stored(2, 0, ['2026-07-01', '2026-08-10']));

    await sync.backupNow(DB, { replace: true });

    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
  });

  it('keeps calling it smaller when the phone has fewer days, whatever else differs', async () => {
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue(stored(5, 1));

    await expect(sync.backupNow(DB)).rejects.toMatchObject({ reason: 'smaller' });
  });

  it('refuses to replace a backup that has more days, and writes nothing', async () => {
    const { sync, rest, auth, BackupNeedsConfirmation } = load();
    rest.fetchBackupDocument.mockResolvedValue(stored(5, 1));

    const error = await sync.backupNow(DB).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BackupNeedsConfirmation);
    expect(error).toMatchObject({
      reason: 'smaller',
      stored: { days: 5, lifts: 1 },
      local: { days: 2, lifts: 1 },
    });
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
    expect(auth.recordBackupAt).not.toHaveBeenCalled();
  });

  it.each([
    // Days equal in both, so the lifts are the only thing that can say no. The second pair keeps
    // the stored lifts at or below the stored days, so comparing the wrong two counts would pass.
    ['two more lifts than it has days', stored(2, 4)],
    ['one more lift', stored(2, 2)],
  ])('refuses when only the lifts would be fewer: the backup has %s', async (_name, existing) => {
    const { sync, rest, BackupNeedsConfirmation } = load();
    rest.fetchBackupDocument.mockResolvedValue(existing);

    const error = await sync.backupNow(DB).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BackupNeedsConfirmation);
    // The reason, not just a refusal: the day and authorship checks further down also throw.
    expect(error).toMatchObject({ reason: 'smaller' });
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
  });

  it('refuses to replace a real backup with an empty database, which is the new phone', async () => {
    const { sync, rest, queries, BackupNeedsConfirmation } = load();
    queries.listDailyEntries.mockResolvedValue([]);
    queries.listAllLiftEntries.mockResolvedValue([]);
    rest.fetchBackupDocument.mockResolvedValue(stored(30, 10));

    const error = await sync.backupNow(DB).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BackupNeedsConfirmation);
    expect(error).toMatchObject({ reason: 'smaller', local: { days: 0, lifts: 0 } });
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
  });

  it('writes the smaller backup once told to replace, and does not need to look first', async () => {
    const { sync, rest, auth } = load();
    rest.fetchBackupDocument.mockResolvedValue(stored(5, 1));

    const summary = await sync.backupNow(DB, { replace: true });

    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
    expect(rest.fetchBackupDocument).not.toHaveBeenCalled();
    expect(auth.recordBackupAt).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ days: 2, lifts: 1 });
  });

  it('looks at the stored backup before it writes anything', async () => {
    const { sync, rest } = load();

    await sync.backupNow(DB);

    expect(rest.fetchBackupDocument.mock.invocationCallOrder[0]).toBeLessThan(
      rest.writeBackupDocument.mock.invocationCallOrder[0]
    );
  });

  describe('a stored backup this phone did not write last', () => {
    // The days and counts can match while the contents do not: a second device edited the same day. The
    // phone cannot compare contents without asking on every ordinary edit, but it can tell that the stored
    // backup is not the one it last wrote or restored.
    const SAME_DAYS = stored(2, 1, ['2026-08-09', '2026-08-10']);

    it('asks when the stored backup is from a different moment than this phone last backed up', async () => {
      const { sync, rest, auth, BackupNeedsConfirmation } = load();
      auth.lastBackupAt.mockResolvedValue('2026-07-30T00:00:00.000Z');
      rest.fetchBackupDocument.mockResolvedValue(SAME_DAYS);

      const error = await sync.backupNow(DB).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BackupNeedsConfirmation);
      expect(error).toMatchObject({ reason: 'elsewhere', stored: { days: 2, lifts: 1 }, local: { days: 2, lifts: 1 } });
      expect(rest.writeBackupDocument).not.toHaveBeenCalled();
      expect(auth.recordBackupAt).not.toHaveBeenCalled();
    });

    it('asks when this phone has no record of a backup, such as after signing in again', async () => {
      const { sync, rest, auth } = load();
      auth.lastBackupAt.mockResolvedValue(null);
      rest.fetchBackupDocument.mockResolvedValue(SAME_DAYS);

      await expect(sync.backupNow(DB)).rejects.toMatchObject({ reason: 'elsewhere' });
      expect(rest.writeBackupDocument).not.toHaveBeenCalled();
    });

    it('does not ask when the stored backup is the one this phone last wrote', async () => {
      const { sync, rest } = load();
      rest.fetchBackupDocument.mockResolvedValue(SAME_DAYS);

      await sync.backupNow(DB);

      expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
    });

    it('does not ask when there is no stored backup, whatever this phone remembers', async () => {
      const { sync, rest, auth } = load();
      auth.lastBackupAt.mockResolvedValue(null);
      rest.fetchBackupDocument.mockResolvedValue(null);

      await sync.backupNow(DB);

      expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
    });

    it('writes once told to replace, without looking', async () => {
      const { sync, rest, auth } = load();
      auth.lastBackupAt.mockResolvedValue(null);
      rest.fetchBackupDocument.mockResolvedValue(SAME_DAYS);

      await sync.backupNow(DB, { replace: true });

      expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
    });

    it('says smaller before it says elsewhere', async () => {
      const { sync, rest, auth } = load();
      auth.lastBackupAt.mockResolvedValue(null);
      rest.fetchBackupDocument.mockResolvedValue(stored(5, 1));

      await expect(sync.backupNow(DB)).rejects.toMatchObject({ reason: 'smaller' });
    });

    it('asks about a stored backup with no time on it, since nothing says this phone wrote it', async () => {
      const { sync, rest } = load();
      const noTime = { json: JSON.stringify({ ...JSON.parse(SAME_DAYS.json), createdAt: '' }) };
      rest.fetchBackupDocument.mockResolvedValue(noTime);

      await expect(sync.backupNow(DB)).rejects.toMatchObject({ reason: 'elsewhere' });
      expect(rest.writeBackupDocument).not.toHaveBeenCalled();
    });

    it('still names the days it would lose before it says only that the backup is from elsewhere', async () => {
      const { sync, rest, auth } = load();
      auth.lastBackupAt.mockResolvedValue(null);
      rest.fetchBackupDocument.mockResolvedValue(stored(2, 0, ['2026-07-01', '2026-08-10']));

      await expect(sync.backupNow(DB)).rejects.toMatchObject({ reason: 'different', missingDays: ['2026-07-01'] });
    });
  });

  describe('a stored backup this app cannot read', () => {
    // Unreadable is not empty: it may hold data this version cannot see, from a newer build.
    const newer = { json: JSON.stringify({ ...JSON.parse(stored(3).json), schemaVersion: 999 }) };
    const notABackup = { json: JSON.stringify({ hello: 'world' }) };

    it.each([
      ['is not JSON', { json: 'not json {' }, 'The backup in the cloud is not readable.'],
      ['has no readable payload', { json: '' }, 'The backup in the cloud is not readable.'],
      // What the person is shown is whatever the format check said, so it is the format check's words.
      ['is from a newer version of the app', newer, (parseBackup(JSON.parse(newer.json)) as { reason: string }).reason],
      ['is not a backup at all', notABackup, (parseBackup(JSON.parse(notABackup.json)) as { reason: string }).reason],
    ])('asks first when it %s', async (_name, existing, message) => {
      const { sync, rest, BackupNeedsConfirmation } = load();
      rest.fetchBackupDocument.mockResolvedValue(existing);

      const error = await sync.backupNow(DB).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BackupNeedsConfirmation);
      expect(error).toMatchObject({ reason: 'unreadable', stored: null, local: { days: 2, lifts: 1 } });
      expect((error as Error).message).toBe(message);
      expect(message).not.toBe('');
      expect(rest.writeBackupDocument).not.toHaveBeenCalled();
    });

    it('replaces it once told to', async () => {
      const { sync, rest } = load();
      rest.fetchBackupDocument.mockResolvedValue({ json: 'not json {' });

      await sync.backupNow(DB, { replace: true });

      expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
    });
  });

  it('never overwrites blind: a failure to look at the stored backup fails the backup', async () => {
    const { sync, rest, CloudError } = load();
    rest.fetchBackupDocument.mockRejectedValue(new CloudError('network', 'No connection.'));

    await expect(sync.backupNow(DB)).rejects.toMatchObject({ code: 'network' });
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
  });

  it('still backs up an empty database when there is nothing stored to lose', async () => {
    const { sync, rest, queries } = load();
    queries.listDailyEntries.mockResolvedValue([]);
    queries.listAllLiftEntries.mockResolvedValue([]);
    rest.fetchBackupDocument.mockResolvedValue(null);

    await sync.backupNow(DB);

    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
  });
});

describe('loadRemoteBackup', () => {
  async function storedBackup() {
    const { sync, rest } = load();
    await sync.backupNow(DB);
    const [, , document] = rest.writeBackupDocument.mock.calls[0] as unknown as [unknown, unknown, { json: string }];
    return document.json;
  }

  it('refuses on a build with no project', async () => {
    const { sync, rest } = load({ extra: {} });
    await expect(sync.loadRemoteBackup()).rejects.toThrow(/no Firebase project/);
    expect(rest.fetchBackupDocument).not.toHaveBeenCalled();
  });

  it('is null when nothing has been backed up yet', async () => {
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue(null);
    expect(await sync.loadRemoteBackup()).toBeNull();
  });

  it('signs in when it has to, to fetch', async () => {
    const { sync, auth } = load();
    auth.currentSession.mockResolvedValue(null);
    await sync.loadRemoteBackup();
    expect(auth.signIn).toHaveBeenCalledTimes(1);
  });

  it('returns what the confirmation will show, and the payload to restore', async () => {
    const json = await storedBackup();
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue({ json });

    const remote = await sync.loadRemoteBackup();

    expect(remote).not.toBeNull();
    expect(remote!.summary).toEqual(summarizeBackup(remote!.payload));
    expect(remote!.summary).toMatchObject({ days: 2, lifts: 1 });
  });

  it('never writes to the database, so previewing a restore cannot change anything', async () => {
    const json = await storedBackup();
    const { sync, rest, queries } = load();
    rest.fetchBackupDocument.mockResolvedValue({ json });

    await sync.loadRemoteBackup();

    expect(queries.replaceAllData).not.toHaveBeenCalled();
    expect(queries.serializeWrite).not.toHaveBeenCalled();
  });

  it('says nothing was changed when the stored text is not JSON', async () => {
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue({ json: '{not json' });

    await expect(sync.loadRemoteBackup()).rejects.toMatchObject({
      name: 'CloudError',
      message: expect.stringContaining('Nothing on this device was changed'),
    });
  });

  it('says the backup cannot be read, rather than that there is none, when the document has no payload', async () => {
    // What fetchBackupDocument returns for a document that exists in a shape it cannot decode.
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue({ json: '' });

    await expect(sync.loadRemoteBackup()).rejects.toMatchObject({
      name: 'CloudError',
      message: expect.stringContaining('not readable'),
    });
  });

  it('rejects a document that is not a Regymin backup, with the reason', async () => {
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue({ json: JSON.stringify({ hello: 'world' }) });

    await expect(sync.loadRemoteBackup()).rejects.toMatchObject({
      name: 'CloudError',
      message: 'This backup uses a format Regymin does not recognize.',
    });
  });

  it('rejects a backup that would lose data rather than restoring part of it', async () => {
    const json = legacy(JSON.parse(await storedBackup()));
    json.dailyEntries[0].date = null;
    const { sync, rest } = load();
    rest.fetchBackupDocument.mockResolvedValue({ json: JSON.stringify(json) });

    await expect(sync.loadRemoteBackup()).rejects.toMatchObject({ name: 'CloudError' });
  });
});

describe('restoreBackup', () => {
  it('replaces the device data with the payload it was handed', async () => {
    const { sync, queries } = load();
    const payload = { marker: 'payload' } as never;

    await sync.restoreBackup(DB, payload);

    expect(queries.replaceAllData).toHaveBeenCalledWith(DB, payload);
  });

  it('goes through the write queue, so it cannot interleave with a save', async () => {
    const { sync, queries } = load();
    const order: string[] = [];
    queries.serializeWrite.mockImplementation(async (work: () => Promise<unknown>) => {
      order.push('queued');
      return work();
    });
    queries.replaceAllData.mockImplementation(async () => {
      order.push('replaced');
    });

    await sync.restoreBackup(DB, {} as never);

    expect(order).toEqual(['queued', 'replaced']);
  });

  it('passes a failure back to the caller', async () => {
    const { sync, queries } = load();
    queries.replaceAllData.mockRejectedValue(new Error('disk full'));

    await expect(sync.restoreBackup(DB, {} as never)).rejects.toThrow('disk full');
  });

  it('remembers the restored backup as this phone\'s last, so the next backup does not ask about it', async () => {
    const { sync, auth } = load();

    await sync.restoreBackup(DB, { createdAt: '2026-08-01T00:00:00.000Z' } as never);

    expect(auth.recordBackupAt).toHaveBeenCalledWith('2026-08-01T00:00:00.000Z');
  });

  it('still reports the restore as done when the keychain will not take the note', async () => {
    // The database was already replaced; failing here would say nothing changed, and skip the reload.
    const { sync, queries, auth } = load();
    auth.recordBackupAt.mockRejectedValue(new Error('keychain'));

    await expect(sync.restoreBackup(DB, { createdAt: '2026-08-01T00:00:00.000Z' } as never)).resolves.toBeUndefined();

    expect(queries.replaceAllData).toHaveBeenCalledTimes(1);
  });

  it('forgets the last backup when what it restores has no time on it, such as a file', async () => {
    const { sync, auth } = load();

    await sync.restoreBackup(DB, { createdAt: '' } as never);

    expect(auth.recordBackupAt).toHaveBeenCalledWith('');
  });

  it('does not remember a backup it failed to restore', async () => {
    const { sync, queries, auth } = load();
    queries.replaceAllData.mockRejectedValue(new Error('disk full'));

    await sync.restoreBackup(DB, { createdAt: '2026-08-01T00:00:00.000Z' } as never).catch(() => {});

    expect(auth.recordBackupAt).not.toHaveBeenCalled();
  });
});

describe('what the phone remembers between a backup, a restore and the next backup', () => {
  // The guard rests on one identity: the time a backup is written with is the time the phone records,
  // and the time a restore records is the time the stored backup carries. Wired end to end here, with
  // the phone's memory and the cloud's one document both real.
  // Each reading of the clock is a second later than the last, so a backup that recorded "now" instead of
  // the time it wrote would differ from it; with the real clock the two readings usually share a millisecond.
  afterEach(() => jest.restoreAllMocks());
  function wired() {
    const realToISOString = Date.prototype.toISOString;
    let tick = 0;
    jest.spyOn(Date.prototype, 'toISOString').mockImplementation(function () {
      return realToISOString.call(new Date(Date.UTC(2026, 7, 20, 0, 0, tick++)));
    });
    const ctx = load();
    let remembered: string | null = null;
    let document: { json: string } | null = null;
    ctx.auth.recordBackupAt.mockImplementation((async (when: string) => {
      remembered = when;
    }) as never);
    ctx.auth.lastBackupAt.mockImplementation(async () => remembered);
    ctx.rest.writeBackupDocument.mockImplementation((async (_c: unknown, _s: unknown, doc: { json: string }) => {
      document = doc;
    }) as never);
    ctx.rest.fetchBackupDocument.mockImplementation(async () => document);
    return { ...ctx, cloud: (doc: { json: string } | null) => (document = doc), forget: () => (remembered = null) };
  }

  it('does not ask on the second backup from the same phone', async () => {
    const { sync, rest } = wired();

    await sync.backupNow(DB);
    await sync.backupNow(DB);

    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(2);
  });

  it('does not ask on a backup right after restoring the stored one', async () => {
    const { sync, cloud, forget, rest } = wired();
    cloud(stored(2, 1, ['2026-08-09', '2026-08-10']));
    forget();
    const remote = await sync.loadRemoteBackup();

    await sync.restoreBackup(DB, remote!.payload);
    await sync.backupNow(DB);

    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
  });

  it('asks on a backup after restoring a file, which may be older than the stored copy', async () => {
    const { sync, rest } = wired();
    await sync.backupNow(DB);

    // The same days, so only the record of who wrote the stored copy can tell them apart.
    await sync.restoreBackup(DB, { createdAt: '' } as never);

    await expect(sync.backupNow(DB)).rejects.toMatchObject({ reason: 'elsewhere' });
    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
  });

  it('asks on a backup when the stored one was never backed up or restored here', async () => {
    const { sync, cloud, rest } = wired();
    cloud(stored(2, 1, ['2026-08-09', '2026-08-10']));

    await expect(sync.backupNow(DB)).rejects.toMatchObject({ reason: 'elsewhere' });
    expect(rest.writeBackupDocument).not.toHaveBeenCalled();
  });

  it('still reports a backup as done when the keychain will not take the note', async () => {
    // The cloud copy was already replaced; saying it failed would be false.
    const { sync, rest, auth } = load();
    auth.recordBackupAt.mockRejectedValue(new Error('keychain'));

    await expect(sync.backupNow(DB)).resolves.toMatchObject({ days: 2, lifts: 1 });

    expect(rest.writeBackupDocument).toHaveBeenCalledTimes(1);
  });
});

describe('summarizeDevice', () => {
  it('counts what this phone holds, spanning lift-only days too', async () => {
    const { sync, queries } = load();
    queries.listAllLiftEntries.mockResolvedValue([lift({ date: '2026-08-12' }), lift({ id: 8, date: '2026-08-12', exerciseName: 'Barbell Row' })]);

    expect(await sync.summarizeDevice(DB)).toEqual({
      days: 2,
      lifts: 2,
      firstDate: '2026-08-09',
      lastDate: '2026-08-12',
      createdAt: '',
    });
    expect(queries.listDailyEntries).toHaveBeenCalledWith(DB);
    expect(queries.listAllLiftEntries).toHaveBeenCalledWith(DB);
  });

  it('reads an empty phone as empty, not as unknown', async () => {
    const { sync, queries } = load();
    queries.listDailyEntries.mockResolvedValue([]);
    queries.listAllLiftEntries.mockResolvedValue([]);

    expect(await sync.summarizeDevice(DB)).toEqual({ days: 0, lifts: 0, firstDate: null, lastDate: null, createdAt: '' });
  });

  it('needs no sign-in and no network', async () => {
    const { sync, auth, rest } = load();

    await sync.summarizeDevice(DB);

    expect(auth.currentSession).not.toHaveBeenCalled();
    expect(rest.fetchBackupDocument).not.toHaveBeenCalled();
  });
});

describe('deleteCloudBackup', () => {
  it('deletes the stored document and forgets the last backup, leaving the phone alone', async () => {
    const { sync, rest, auth, queries } = load();

    await sync.deleteCloudBackup();

    expect(rest.deleteBackupDocument).toHaveBeenCalledWith({ apiKey: 'key', projectId: 'project' }, SESSION);
    expect(auth.recordBackupAt).toHaveBeenCalledWith('');
    expect(queries.replaceAllData).not.toHaveBeenCalled();
  });

  it('signs in first when there is no session', async () => {
    const { sync, auth } = load();
    auth.currentSession.mockResolvedValue(null);

    await sync.deleteCloudBackup();

    expect(auth.signIn).toHaveBeenCalled();
  });

  it('keeps the last-backup time when the delete fails', async () => {
    const { sync, rest, auth } = load();
    rest.deleteBackupDocument.mockRejectedValue(new Error('offline'));

    await expect(sync.deleteCloudBackup()).rejects.toThrow('offline');
    expect(auth.recordBackupAt).not.toHaveBeenCalled();
  });

  it('still reports the delete as done when the keychain will not forget the time', async () => {
    const { sync, auth } = load();
    auth.recordBackupAt.mockRejectedValue(new Error('keychain'));

    await expect(sync.deleteCloudBackup()).resolves.toBeUndefined();
  });
});
