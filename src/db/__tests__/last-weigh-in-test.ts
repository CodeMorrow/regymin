import { getLastWeighInDate, getLastWeightBefore, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';

import { createTestDb } from './test-db';

it('finds the latest day with a weight, up to the day asked about', async () => {
  const db = createTestDb();
  await migrateDbIfNeeded(db);
  expect(await getLastWeighInDate(db, '2026-08-20')).toBeNull();

  await upsertDailyEntry(db, { date: '2026-08-10', weight: 229 });
  await upsertDailyEntry(db, { date: '2026-08-12', calories: 2000 });
  await upsertDailyEntry(db, { date: '2026-08-25', weight: 227 });

  expect(await getLastWeighInDate(db, '2026-08-20')).toBe('2026-08-10');
});

it('gives the last weight strictly before a day, never that day itself', async () => {
  const db = createTestDb();
  await migrateDbIfNeeded(db);
  expect(await getLastWeightBefore(db, '2026-08-20')).toBeNull();

  await upsertDailyEntry(db, { date: '2026-08-01', weight: 231 });
  await upsertDailyEntry(db, { date: '2026-08-10', weight: 229 });
  await upsertDailyEntry(db, { date: '2026-08-12', calories: 2000 });
  await upsertDailyEntry(db, { date: '2026-08-20', weight: 228 });
  await upsertDailyEntry(db, { date: '2026-08-25', weight: 227 });

  expect(await getLastWeightBefore(db, '2026-08-20')).toBe(229);
});
