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

/** A comma typed as the decimal mark ("228,5"). One or two digits only, so "1,500" is not read as 1.5. */
export function withDecimalPoint(text: string): string {
  return text.trim().replace(/^(\d*),(\d{1,2})$/, '$1.$2');
}

type Rule = { label: string; whole?: boolean; range?: { min: number; max: number; unit: string } };

const BODY_WEIGHT = { min: 70, max: 600, unit: 'lb' };

/** What Save checks each typed number against. Ranges are wide on purpose: they are there for typos. */
const RULES = {
  weight: { label: 'Weight', range: BODY_WEIGHT },
  waistInches: { label: 'Waist', range: { min: 15, max: 80, unit: 'in' } },
  startWeight: { label: 'Starting weight', range: BODY_WEIGHT },
  goalWeight: { label: 'Goal weight', range: BODY_WEIGHT },
  heightInches: { label: 'Height', range: { min: 36, max: 96, unit: 'in' } },
  age: { label: 'Age', whole: true, range: { min: 13, max: 120, unit: 'years' } },
  calories: { label: 'Calories', whole: true },
  protein: { label: 'Protein', whole: true },
  steps: { label: 'Steps', whole: true },
  water: { label: 'Water' },
  sleepHours: { label: 'Sleep' },
  runDistance: { label: 'Distance' },
  runDuration: { label: 'Time' },
} satisfies Record<string, Rule>;

export type NumberField = keyof typeof RULES;

/** Why Save must refuse this text, or null. Blank passes: it is how a value is cleared. */
export function numberProblem(field: NumberField, text: string): string | null {
  const { label, whole, range }: Rule = RULES[field];
  const typed = text.trim();
  if (!typed) return null;
  const value = withDecimalPoint(typed);
  if (value.includes(',') || (whole && typed.includes(','))) {
    return `${label} "${typed}" has a comma that cannot be read.`;
  }
  if (!range) return null;
  const readable = /^(\d+(\.\d*)?|\.\d+)$/.test(value);
  if (readable && Number(value) >= range.min && Number(value) <= range.max) return null;
  return `${label} has to be between ${range.min} and ${range.max} ${range.unit}.`;
}

/**
 * Parses a form text field into a finite number, or null for empty/invalid input (e.g. ".", "-").
 *
 * Rounds to `MEASUREMENT_DECIMALS` at this boundary so binary-float artifacts can never be
 * persisted: 228.8 + 0.4 is 229.20000000000002, and a value like that stored once shows up
 * verbatim on every screen that renders it afterwards.
 */
export function parseNumberInput(text: string): number | null {
  if (!text.trim()) return null;
  const parsed = toFiniteOrNull(parseFloat(withDecimalPoint(text)));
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
