import { roundMeasurement } from '@/lib/measure';

/** US adequate intake from drinks for a man is about 100 oz: a starting point, not a target. */
export const SUGGESTED_WATER_GOAL_OZ = 100;
export const MAX_WATER_GOAL_OZ = 300;

/** A daily goal to a tenth of an ounce, or null when the number is not one. */
export function goalFrom(oz: number | null): number | null {
  if (oz == null) return null;
  const rounded = roundMeasurement(oz);
  return rounded > 0 && rounded <= MAX_WATER_GOAL_OZ ? rounded : null;
}
