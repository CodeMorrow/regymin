/** The one place "is this a usable number" is defined -- null for NaN/Infinity. */
export function toFiniteOrNull(n: number): number | null {
  return Number.isFinite(n) ? n : null;
}

/**
 * Decimal places kept for every measurement in the app -- body weight, lift weight, water,
 * sleep, height.
 *
 * One, not zero: scales report tenths, and the suggestion engine treats a week as flat
 * within 0.5 lb, so whole-pound rounding would inject error the same size as the signal it
 * acts on. Not more than one either -- past a tenth it is noise nobody weighs to.
 */
const MEASUREMENT_DECIMALS = 1;
const MEASUREMENT_FACTOR = 10 ** MEASUREMENT_DECIMALS;

/**
 * Parses a form text field into a finite number, or null for empty/invalid input (e.g. ".", "-").
 *
 * Rounds to `MEASUREMENT_DECIMALS` at this boundary so binary-float artifacts can never be
 * persisted: 228.8 + 0.4 is 229.20000000000002, and a value like that stored once shows up
 * verbatim on every screen that renders it afterwards.
 */
export function parseNumberInput(text: string): number | null {
  if (!text.trim()) return null;
  const parsed = toFiniteOrNull(parseFloat(text));
  if (parsed == null) return null;
  return roundMeasurement(parsed);
}

/** Rounds to `MEASUREMENT_DECIMALS`. For anything that arrives from somewhere other than a text
 *  box -- Health, say -- so the figure shown is the figure `parseNumberInput` will save. */
export function roundMeasurement(value: number): number {
  return Math.round(value * MEASUREMENT_FACTOR) / MEASUREMENT_FACTOR;
}

/**
 * Renders a weight for display, always at one decimal.
 *
 * Exists so the decision lives in one place: History used to interpolate the raw number,
 * which is how 229.20000000000002 reached the screen while every other surface, already
 * calling toFixed, looked fine.
 */
export function formatWeight(lb: number): string {
  return lb.toFixed(MEASUREMENT_DECIMALS);
}

/**
 * Renders a lift load, dropping a trailing `.0`.
 *
 * Deliberately different from `formatWeight`: body weight is read as a trend where the
 * tenth carries signal, but a barbell load is a whole number nobody writes as "245.0".
 * The half still survives, because 2.5 lb jumps are how the progression scheme works.
 */
export function formatLiftWeight(lb: number): string {
  const fixed = lb.toFixed(MEASUREMENT_DECIMALS);
  return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed;
}

/** Parses a form text field into a finite integer, or null for empty/invalid input. */
export function parseIntInput(text: string): number | null {
  if (!text.trim()) return null;
  return toFiniteOrNull(parseInt(text, 10));
}
