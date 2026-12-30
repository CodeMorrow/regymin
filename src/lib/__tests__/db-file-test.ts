/**
 * Reading a `.db` export back. The file is whatever the person picked, so most of this is about what
 * gets refused. The SQLite underneath is real; only the picker and the deserialize call are stood in.
 */
import { createTestDb, seedV1Schema } from '@/db/__tests__/test-db';
import { upsertDailyEntry } from '@/db/queries';
import { DATABASE_VERSION, migrateDbIfNeeded } from '@/db/schema';
import { pickDatabaseFile } from '@/lib/db-file';

const mockPick = jest.fn();
jest.mock('expo-file-system', () => ({ File: { pickFileAsync: () => mockPick() } }));
const mockDeserialize = jest.fn();
jest.mock('expo-sqlite', () => ({ deserializeDatabaseAsync: (bytes: Uint8Array) => mockDeserialize(bytes) }));

const close = jest.fn();
/** A WAL database's header: bytes 18 and 19 are 2. */
const walBytes = () => Uint8Array.from({ length: 100 }, (_, i) => (i === 18 || i === 19 ? 2 : 7));

function picked(db: ReturnType<typeof createTestDb>, bytes = walBytes()) {
  mockPick.mockResolvedValue({ canceled: false, result: { bytes: async () => bytes } });
  mockDeserialize.mockResolvedValue(Object.assign(db, { closeAsync: close }));
}

async function current() {
  const db = createTestDb();
  await migrateDbIfNeeded(db);
  return db;
}

beforeEach(() => {
  jest.clearAllMocks();
  close.mockResolvedValue(undefined);
});

it('returns nothing when the picker is cancelled', async () => {
  mockPick.mockResolvedValue({ canceled: true, result: null });

  await expect(pickDatabaseFile()).resolves.toBeNull();
  expect(mockDeserialize).not.toHaveBeenCalled();
});

it('reads the days, lifts and settings out of an export, and closes it', async () => {
  const db = await current();
  await upsertDailyEntry(db, { date: '2026-03-01', weight: 228.5 });
  db.__raw.exec(`INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps) VALUES ('2026-03-02', 'A', 'Squat', 100, '5,5')`);
  db.__raw.exec('UPDATE settings SET goal_weight = 195');
  picked(db);

  const result = await pickDatabaseFile();

  if (!result?.ok) throw new Error('refused');
  expect(result.payload.dailyEntries).toMatchObject([{ date: '2026-03-01', weight: 228.5, calories: null }]);
  expect(result.payload.liftEntries).toMatchObject([{ exerciseName: 'Squat', reps: '5,5' }]);
  expect(result.payload.settings.goalWeight).toBe(195);
  // No createdAt: a file is not the cloud backup, so restoring it must not record one as current.
  expect(result.payload.createdAt).toBe('');
  expect(close).toHaveBeenCalled();
});

it('marks the copy as not WAL, which an in-memory database cannot open', async () => {
  picked(await current());

  await pickDatabaseFile();

  const opened = mockDeserialize.mock.calls[0][0] as Uint8Array;
  expect([opened[17], opened[18], opened[19], opened[20]]).toEqual([7, 1, 1, 7]);
});

it('upgrades a file from an older version before reading it', async () => {
  const db = createTestDb();
  seedV1Schema(db);
  db.__raw.exec(`INSERT INTO daily_entries (date, weight) VALUES ('2026-01-05', 240)`);
  picked(db);

  const result = await pickDatabaseFile();

  if (!result?.ok) throw new Error('refused');
  expect(result.payload.dailyEntries).toMatchObject([{ date: '2026-01-05', weight: 240 }]);
  // Filled in by an upgrade step, not by the reader.
  expect(result.payload.settings.deficitTarget).toBe(500);
});

const refusal = async () => {
  const result = await pickDatabaseFile();
  if (!result || result.ok) throw new Error('not refused');
  return result.reason;
};

it('refuses a file from a newer app', async () => {
  const db = await current();
  db.__raw.exec(`PRAGMA user_version = ${DATABASE_VERSION + 1}`);
  picked(db);

  expect(await refusal()).toMatch(/newer version/);
  expect(close).toHaveBeenCalled();
});

it.each([
  ['an empty database', ''],
  ['another app’s database', 'CREATE TABLE notes (body TEXT); PRAGMA user_version = 14;'],
])('refuses %s', async (_name, sql) => {
  const db = createTestDb();
  db.__raw.exec(sql);
  picked(db);

  expect(await refusal()).toMatch(/not a Regymin database/);
});

it('refuses another app’s database that happens to have a higher version', async () => {
  const db = createTestDb();
  db.__raw.exec(`PRAGMA user_version = ${DATABASE_VERSION + 1}`);
  picked(db);

  expect(await refusal()).toMatch(/not a Regymin database/);
});

it('refuses unversioned tables with the right names, which an upgrade would pass off as yours', async () => {
  const db = createTestDb();
  seedV1Schema(db);
  db.__raw.exec('PRAGMA user_version = 0');
  picked(db);

  expect(await refusal()).toMatch(/not a Regymin database/);
});

it('refuses a database with no settings row, rather than restoring defaults over yours', async () => {
  const db = await current();
  db.__raw.exec('DELETE FROM settings');
  picked(db);

  expect(await refusal()).toMatch(/not a Regymin database/);
});

it('refuses a row the cloud restore would refuse', async () => {
  const db = await current();
  db.__raw.exec(`INSERT INTO daily_entries (date) VALUES ('2026-02-30')`);
  picked(db);

  expect(await refusal()).toMatch(/not a real day/);
});

it('refuses a file that is not a database at all', async () => {
  mockPick.mockResolvedValue({ canceled: false, result: { bytes: async () => new Uint8Array([1, 2, 3]) } });
  mockDeserialize.mockRejectedValue(new Error('file is not a database'));

  expect(await refusal()).toMatch(/not a Regymin database/);
});
