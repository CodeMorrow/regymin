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

/** Drinks whose write was still waiting when the data was replaced. */
const outdated = new WeakSet<Drink>();

export function setLastDrink(drink: Drink | null): void {
  // Ignored, not cleared: a newer drink's Undo may be showing.
  if (drink && outdated.has(drink)) return;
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

/** An open form follows only a change the saved day took, so a drink and its undo stay paired. */
async function moveSavedDay(db: SQLiteDatabase, date: string, oz: number): Promise<boolean> {
  try {
    await serializeWrite(() => addToSavedWater(db, date, oz));
    moveListeners.forEach((listener) => listener(date, oz));
    return true;
  } catch (error) {
    console.error('Failed to update the saved day water:', error);
    return false;
  }
}

/** Health first: a drink it refused is not added anywhere. */
export async function logDrink(db: SQLiteDatabase, oz: number, now = new Date()): Promise<Drink> {
  const before = getDataGeneration();
  const uuid = await saveWater(oz, now);
  const date = toDateKey(now);
  const drink = { uuid, oz, date, dayFailed: !(await moveSavedDay(db, date, oz)) };
  if (getDataGeneration() !== before) outdated.add(drink);
  return drink;
}

export async function undoDrink(db: SQLiteDatabase, drink: Drink): Promise<{ dayFailed: boolean }> {
  await deleteWater(drink.uuid);
  // A day that never got the drink must not lose it.
  if (drink.dayFailed) return { dayFailed: false };
  return { dayFailed: !(await moveSavedDay(db, drink.date, -drink.oz)) };
}
