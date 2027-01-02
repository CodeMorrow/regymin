import { bumpDataGeneration, setIsRestoring } from '@/db/data-generation';
import { createTestDb } from '@/db/__tests__/test-db';
import { getDailyEntry, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { deleteWater, readWaterOz, saveWater } from '@/lib/health-source';
import { moveWater } from '@/lib/log-form';
import { drinkOz, getLastDrink, logDrink, setLastDrink, subscribeDrinkMoves, subscribeLastDrink, undoDrink, waterTotal } from '@/lib/water';

jest.mock('@/lib/health-source', () => ({ saveWater: jest.fn(), deleteWater: jest.fn(), readWaterOz: jest.fn() }));

const now = new Date(2026, 7, 14, 12);
const DAY = '2026-08-14';
let db: ReturnType<typeof createTestDb>;
const saved = async () => (await getDailyEntry(db, DAY))?.water;

beforeEach(async () => {
  db = createTestDb();
  await migrateDbIfNeeded(db);
  jest.mocked(saveWater).mockReset().mockResolvedValue('drink-1');
  jest.mocked(deleteWater).mockReset().mockResolvedValue();
  jest.mocked(readWaterOz).mockReset().mockResolvedValue(30);
});
afterEach(() => jest.restoreAllMocks());

it('adds a drink to a saved day that has a water figure, and takes it back on undo', async () => {
  await upsertDailyEntry(db, { date: DAY, water: 40.2, weight: 220 });

  const drink = await logDrink(db, 12.1, now);
  expect(saveWater).toHaveBeenCalledWith(12.1, now);
  expect(drink).toEqual({ uuid: 'drink-1', oz: 12.1, date: DAY, dayFailed: false });
  expect(await saved()).toBe(52.3);
  expect((await getDailyEntry(db, DAY))?.weight).toBe(220);

  expect(await undoDrink(db, drink)).toEqual({ dayFailed: false });
  expect(deleteWater).toHaveBeenCalledWith('drink-1');
  expect(await saved()).toBe(40.2);
});

it('leaves a day with no water figure to Health, and makes no row for an unsaved day', async () => {
  await logDrink(db, 12, now);
  expect(await getDailyEntry(db, DAY)).toBeNull();

  await upsertDailyEntry(db, { date: DAY, weight: 220 });
  await logDrink(db, 12, now);
  expect(await saved()).toBeNull();
});

it('changes only the day of the drink', async () => {
  await upsertDailyEntry(db, { date: '2026-08-13', water: 40 });
  await upsertDailyEntry(db, { date: DAY, water: 40 });

  await logDrink(db, 10, now);
  expect((await getDailyEntry(db, '2026-08-13'))?.water).toBe(40);
});

it('takes the drink off a day saved with it in after it was logged, and never below zero', async () => {
  const drink = await logDrink(db, 12, now);
  await upsertDailyEntry(db, { date: DAY, water: 30 });
  await undoDrink(db, drink);
  expect(await saved()).toBe(18);

  await upsertDailyEntry(db, { date: DAY, water: 5 });
  await undoDrink(db, drink);
  expect(await saved()).toBe(0);
});

it('leaves the saved day alone when Health refuses the drink or the delete', async () => {
  await upsertDailyEntry(db, { date: DAY, water: 40 });
  jest.mocked(saveWater).mockRejectedValueOnce(new Error('denied'));
  await expect(logDrink(db, 12, now)).rejects.toThrow('denied');
  expect(await saved()).toBe(40);

  jest.mocked(deleteWater).mockRejectedValueOnce(new Error('locked'));
  await expect(undoDrink(db, { uuid: 'drink-1', oz: 12, date: DAY, dayFailed: false })).rejects.toThrow('locked');
  expect(await saved()).toBe(40);
});

it('says so when Health took the drink but the saved day did not, and does not subtract it later', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await upsertDailyEntry(db, { date: DAY, water: 40 });
  const run = db.runAsync.bind(db);
  jest.spyOn(db, 'runAsync').mockRejectedValueOnce(new Error('disk'));

  const drink = await logDrink(db, 12, now);
  expect(drink.dayFailed).toBe(true);

  db.runAsync = run;
  await undoDrink(db, drink);
  expect(await saved()).toBe(40);
});

it('says so when the undo reached Health but not the saved day', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await upsertDailyEntry(db, { date: DAY, water: 40 });
  jest.spyOn(db, 'runAsync').mockRejectedValueOnce(new Error('disk'));

  expect(await undoDrink(db, { uuid: 'drink-1', oz: 12, date: DAY, dayFailed: false })).toEqual({ dayFailed: true });
});

it('totals the saved figure when there is one, as the Log screen shows it, and Health otherwise', async () => {
  expect(await waterTotal(db, DAY)).toBe(30);
  await upsertDailyEntry(db, { date: DAY, water: 0 });
  expect(await waterTotal(db, DAY)).toBe(0);
});

it('drops the undo offer when a restore or Reset replaces the data, and not before', async () => {
  const drink = await logDrink(db, 12, now);
  setLastDrink(drink);
  const heard = jest.fn();
  const stop = subscribeLastDrink(heard);

  setIsRestoring(true);
  setIsRestoring(false);
  expect(getLastDrink()).toBe(drink);

  bumpDataGeneration();
  expect(getLastDrink()).toBeNull();
  expect(heard).toHaveBeenCalled();
  stop();
});

it('moves an open form only when the saved day moved too', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const moved = jest.fn();
  const stop = subscribeDrinkMoves(moved);
  jest.spyOn(db, 'runAsync').mockRejectedValueOnce(new Error('disk'));

  const drink = await logDrink(db, 12, now);
  await undoDrink(db, drink);
  expect(moved).not.toHaveBeenCalled();

  await logDrink(db, 12, now);
  expect(moved).toHaveBeenCalledWith(DAY, 12);
  stop();
  await logDrink(db, 12, now);
  expect(moved).toHaveBeenCalledTimes(1);
});

it.each([
  ['40', 12.1, '52.1'],
  ['50.2', 12.1, '62.3'],
  ['5', -12, '0'],
  ['', 12, ''],
  ['a lot', 12, 'a lot'],
])('moves the water field %j by %p to %j', (text, oz, expected) => {
  expect(moveWater(text, oz)).toBe(expected);
});

it.each([
  ['12', 12],
  [' 8,5 ', 8.5],
  ['8.55', 8.6],
  ['128', 128],
  ['', null],
  ['0', null],
  ['0.04', null],
  ['-3', null],
  ['129', null],
  ['a lot', null],
  ['1,500', null],
])('reads %j as a drink of %p oz', (text, oz) => {
  expect(drinkOz(text)).toBe(oz);
});

it.each([
  [0, 30],
  [23, 30],
])('dates a drink at %i:%i by the local day', async (hour, minute) => {
  await upsertDailyEntry(db, { date: DAY, water: 40 });
  expect((await logDrink(db, 10, new Date(2026, 7, 14, hour, minute))).date).toBe(DAY);
  expect(await saved()).toBe(50);
});

it('offers no undo for a drink Health took while the data was being replaced', async () => {
  jest.mocked(saveWater).mockImplementationOnce(async () => {
    bumpDataGeneration();
    return 'drink-1';
  });
  setLastDrink(await logDrink(db, 12, now));
  expect(getLastDrink()).toBeNull();

  const later = await logDrink(db, 12, now);
  setLastDrink(later);
  expect(getLastDrink()).toBe(later);
});

it('leaves a newer drink’s undo alone when an outdated one lands late', async () => {
  let finish = () => {};
  jest.mocked(saveWater).mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve('old'))));
  const old = logDrink(db, 12, now);
  bumpDataGeneration();
  const newer = await logDrink(db, 8, now);
  setLastDrink(newer);
  finish();
  setLastDrink(await old);
  expect(getLastDrink()).toBe(newer);
});
