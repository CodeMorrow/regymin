import type { SQLiteDatabase } from 'expo-sqlite';

import { getDataGeneration, subscribeDataGeneration } from '@/db/data-generation';
import { addToSavedWater, getDailyEntry } from '@/db/queries';
import { serializeRead, serializeWrite } from '@/db/write-queue';
import { roundMeasurement, toDateKey } from '@/lib/calculations';
import { deleteWater, readWaterOz, saveWater } from '@/lib/health-source';
import { withDecimalPoint } from '@/lib/measure';

export const MAX_DRINK_OZ = 128;
export const STALE_DAY = "Apple Health is up to date, but that day's saved log is not. Check its Water on the Log tab.";
export const NOT_LOGGED =
  'Apple Health did not take it. In iOS Settings > Privacy & Security > Health > Regymin, allow writing Water, then try again.';

export interface Drink {
  /** The Health sample, for undo. */
  uuid: string;
  oz: number;
  date: string;
  /** Health has the drink but the saved day could not be updated. */
  dayFailed: boolean;
}

/** The drink Today offers to undo, whether the card or a notification button logged it. */
let lastDrink: Drink | null = null;
const listeners = new Set<() => void>();

export const getLastDrink = () => lastDrink;

export function setLastDrink(drink: Drink | null): void {
  lastDrink = drink;
  listeners.forEach((listener) => listener());
}

export function subscribeLastDrink(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// A restore or Reset replaced the day the drink was in, so undoing it would take it off other data.
let generation = getDataGeneration();
subscribeDataGeneration(() => {
  if (generation === getDataGeneration()) return;
  generation = getDataGeneration();
  setLastDrink(null);
});

type Move = (date: string, oz: number) => void;
const moveListeners = new Set<Move>();

/** Hears every drink logged or undone, so a form holding that day's water can move with it. */
export function subscribeDrinkMoves(listener: Move): () => void {
  moveListeners.add(listener);
  return () => moveListeners.delete(listener);
}

/** The typed amount in ounces, to a tenth, or null when it is not a drink. */
export function drinkOz(text: string): number | null {
  const oz = roundMeasurement(Number(withDecimalPoint(text)));
  return oz != null && oz > 0 && oz <= MAX_DRINK_OZ ? oz : null;
}

/** The day's water as the Log screen shows it: the saved figure, else Health's. */
export async function waterTotal(db: SQLiteDatabase, date: string): Promise<number | null> {
  const entry = await serializeRead(() => getDailyEntry(db, date));
  return entry?.water ?? (await readWaterOz(date));
}

/** Health already has the change: the open form and the saved day follow it. */
async function moveSavedDay(db: SQLiteDatabase, date: string, oz: number): Promise<boolean> {
  moveListeners.forEach((listener) => listener(date, oz));
  try {
    await serializeWrite(() => addToSavedWater(db, date, oz));
    return true;
  } catch (error) {
    console.error('Failed to update the saved day water:', error);
    return false;
  }
}

/** Health first: a drink it refused is not added anywhere. */
export async function logDrink(db: SQLiteDatabase, oz: number, now = new Date()): Promise<Drink> {
  const uuid = await saveWater(oz, now);
  const date = toDateKey(now);
  return { uuid, oz, date, dayFailed: !(await moveSavedDay(db, date, oz)) };
}

export async function undoDrink(db: SQLiteDatabase, drink: Drink): Promise<{ dayFailed: boolean }> {
  await deleteWater(drink.uuid);
  // A day that never got the drink must not lose it.
  if (drink.dayFailed) {
    moveListeners.forEach((listener) => listener(drink.date, -drink.oz));
    return { dayFailed: false };
  }
  return { dayFailed: !(await moveSavedDay(db, drink.date, -drink.oz)) };
}
