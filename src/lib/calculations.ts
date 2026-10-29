import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek, subDays } from 'date-fns';

import { EXTRA_PROGRAMS, PROGRAMS, RETIRED_PROGRAMS, type ScheduledProgram } from '@/constants/exercises';
import type { DailyEntry } from '@/db/schema';

export function toDateKey(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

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

/** Size of the rolling weight-average window. Anything that needs to fetch enough
 *  history for rolling7DayAvg to be accurate (e.g. the dashboard chart's lookback
 *  padding) should derive from this instead of hardcoding "6" or "7" independently. */
export const ROLLING_AVG_WINDOW_DAYS = 7;

/**
 * Trailing 7-calendar-day average of logged weight, ending at `forDate` (inclusive).
 * Averages whatever weight entries exist in that window (nulls/missing days are skipped,
 * not interpolated) but only returns a value once at least 7 calendar days have passed
 * since the first-ever logged entry -- a 1-3 day "average" is misleading, not a trend.
 */
export function rolling7DayAvg(entries: DailyEntry[], forDate: string, firstEntryDate: string | null): number | null {
  if (!firstEntryDate) return null;
  const lookbackDays = ROLLING_AVG_WINDOW_DAYS - 1;
  const daysSinceStart = differenceInCalendarDays(parseISO(forDate), parseISO(firstEntryDate));
  if (daysSinceStart < lookbackDays) return null;

  const windowStart = toDateKey(subDays(parseISO(forDate), lookbackDays));
  const values = entries
    .filter((e) => e.date >= windowStart && e.date <= forDate && e.weight != null)
    .map((e) => e.weight as number);

  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Mifflin-St Jeor activity multiplier for lifting 3x/week + running 2-3x/week. */
const ACTIVITY_MULTIPLIER = 1.45;
/** Default daily deficit, ~1 lb/week. User-adjustable; it's the one manual calorie knob. */
export const DEFAULT_DEFICIT_CALORIES = 500;

/** What you are currently asking your bodyweight to do. */
export type TrainingPhase = 'cut' | 'maintain' | 'surplus';

/** Deficits inside this band count as maintenance -- they are smaller than the error on the
 *  TDEE estimate they are subtracted from. */
const MAINTENANCE_BAND_CALORIES = 100;
const PROTEIN_G_PER_LB = 0.9;
const FAT_PCT_OF_CALORIES = 0.28;
const CAL_PER_G_PROTEIN = 4;
const CAL_PER_G_CARB = 4;
const CAL_PER_G_FAT = 9;
/** The plan explicitly avoids targets below this -- lower risks muscle loss and rebound.
 *  Surfaced as a warning rather than a clamp: silently overriding the deficit you chose
 *  would hide the very tradeoff you need to see. */
export const CALORIE_FLOOR = 2200;

/** The cut the weekly review suggests, as a calorie change per day: the larger first. */
const CUT_RANGE_CAL = [-150, -100] as const;
/** The trim suggested at maintenance and in a surplus. */
const TRIM_RANGE_CAL = [-200, -100] as const;

/**
 * A hold, in place of a cut or trim whose largest end would take the target under the calorie floor,
 * or null when it would not (or the target is not known). Held rather than shrunk: a smaller cut would
 * be a different suggestion from the one the rules justify, and there are other causes worth looking at.
 */
function floorHold(
  calorieTarget: number | null,
  range: readonly [number, number],
  lead: string,
  next: string,
  verb = 'a cut'
): CalorieSuggestion | null {
  if (calorieTarget == null || calorieTarget + range[0] >= CALORIE_FLOOR) return null;
  const largest = -range[0];
  const under = calorieTarget < CALORIE_FLOOR;
  const reason = under
    ? `your target is ${calorieTarget} cal, already under the ${CALORIE_FLOOR} cal floor this plan avoids`
    : `your target is ${calorieTarget} cal, and ${verb} of up to ${largest} cal would take it under the ${CALORIE_FLOOR} cal floor this plan avoids`;
  return {
    kind: 'hold',
    deltaRange: null,
    headline: under ? 'Hold — you are under your calorie floor' : 'Hold — near your calorie floor',
    rationale: `${lead}, but ${reason}. Hold here; ${next}, check that your logging is complete and look at activity and sleep before eating less. The review will keep holding while the target is this close to the floor; the target follows the deficit you set in Settings.`,
  };
}

export interface MacroTargets {
  bmr: number;
  tdee: number;
  calorieTarget: number;
  proteinTarget: number;
  fatTarget: number;
  carbTarget: number;
  /** True when the chosen deficit pushes calories under CALORIE_FLOOR. */
  isBelowFloor: boolean;
}

export interface TargetInputs {
  weightLb: number | null;
  heightInches: number | null;
  age: number | null;
  deficitCalories: number | null;
}

/**
 * Mifflin-St Jeor -> TDEE -> calorie and macro targets, recomputed from whatever weight is
 * passed in rather than stored. Returns null when an input is missing, so callers show
 * "set your height/age" instead of a confidently wrong number built on a default.
 *
 * Male formula, matching the blueprint this app implements.
 */
export function calculateTargets({ weightLb, heightInches, age, deficitCalories }: TargetInputs): MacroTargets | null {
  if (weightLb == null || heightInches == null || age == null) return null;
  if (weightLb <= 0 || heightInches <= 0 || age <= 0) return null;

  const deficit = deficitCalories ?? DEFAULT_DEFICIT_CALORIES;
  const bmr = 10 * (weightLb * 0.453592) + 6.25 * (heightInches * 2.54) - 5 * age + 5;
  const tdee = bmr * ACTIVITY_MULTIPLIER;
  // Rounded to the nearest 10: the underlying estimate is nowhere near 1-calorie precise,
  // and a target of "2,450" is something you can actually hold in your head.
  const calorieTarget = Math.round((tdee - deficit) / 10) * 10;
  const proteinTarget = Math.round(weightLb * PROTEIN_G_PER_LB);
  const fatTarget = Math.round((calorieTarget * FAT_PCT_OF_CALORIES) / CAL_PER_G_FAT);
  const carbTarget = Math.round(
    (calorieTarget - proteinTarget * CAL_PER_G_PROTEIN - fatTarget * CAL_PER_G_FAT) / CAL_PER_G_CARB
  );

  return {
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    calorieTarget,
    proteinTarget,
    fatTarget,
    carbTarget,
    isBelowFloor: calorieTarget < CALORIE_FLOOR,
  };
}

/**
 * The weight targets should be computed from, most trustworthy source first:
 * the 7-day rolling average, then the most recent weigh-in, then the starting weight.
 *
 * The rolling average leads deliberately -- targets driven by a raw daily weigh-in would
 * swing with the same water-weight noise the whole app exists to look past, and a
 * high-sodium meal would quietly move your calorie target by 50-100 the next morning.
 */
export function weightForTargets(
  entries: DailyEntry[],
  asOfDate: string,
  firstEntryDate: string | null,
  startWeight: number | null
): number | null {
  const avg = rolling7DayAvg(entries, asOfDate, firstEntryDate);
  if (avg != null) return avg;

  const logged = entries
    .filter((e) => e.weight != null && e.date <= asOfDate)
    .sort((a, b) => b.date.localeCompare(a.date));
  return logged[0]?.weight ?? startWeight;
}

export function bmi(weightLb: number, heightInches: number): number | null {
  if (!weightLb || !heightInches) return null;
  return (weightLb / (heightInches * heightInches)) * 703;
}

export function lbsToGoal(currentAvg: number | null, goalWeight: number | null): number | null {
  if (currentAvg == null || goalWeight == null) return null;
  return currentAvg - goalWeight;
}

/**
 * Which way you are currently trying to move, derived from the one calorie knob.
 *
 * Derived rather than stored, for the same reason the targets and the pace are: a stored
 * phase could disagree with the deficit that is supposed to describe it, and nothing would
 * say which was right. Change the deficit and the phase follows.
 */
export function trainingPhase(deficitCalories: number | null): TrainingPhase {
  // Null only happens before settings load -- the column is backfilled to 500 everywhere.
  if (deficitCalories == null) return 'cut';
  // A deficit smaller than the error bars on the TDEE estimate is not a deficit. Calling it
  // one would have the app chasing a trend it has no ability to produce.
  if (deficitCalories > MAINTENANCE_BAND_CALORIES) return 'cut';
  if (deficitCalories < -MAINTENANCE_BAND_CALORIES) return 'surplus';
  return 'maintain';
}

/** True once the average has reached the goal. Compared against the weekly average rather
 *  than a single morning, which can cross the line and be back over it by Thursday. */
export function hasReachedGoal(currentAvg: number | null, goalWeight: number | null): boolean {
  if (currentAvg == null || goalWeight == null) return false;
  return currentAvg <= goalWeight;
}

export function lbsLost(currentAvg: number | null, startWeight: number | null): number | null {
  if (currentAvg == null || startWeight == null) return null;
  return startWeight - currentAvg;
}

/** A scheduled run. A workout type like the lifting programs, not an extra: it counts
 *  toward the week the same way a lift does. */
export const RUN_LABEL = 'Run';

/** Shown on a day you did not schedule. */
export const REST_LABEL = 'Rest/Walk';
/** Sunday's default when it is not a training day -- kept from the original split. */
export const GOLF_LABEL = 'Golf/Rest';

/** Mon-first, because the whole app treats Monday as the start of the week (see
 *  weeklySummaryForDate). JS numbers Sunday 0, which left alone would make Sunday the
 *  first training day of the week and shift every program assignment by one. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Mon/Wed/Fri -- three sessions, which is what the TDEE multiplier already assumes. */
export const DEFAULT_TRAINING_DAYS = [1, 3, 5];

/** A sensible spread for a given number of training days, used to seed the picker. The
 *  days are yours to change afterwards; this only decides where the picker starts. */
export function suggestedTrainingDays(count: number): number[] {
  const spreads: Record<number, number[]> = {
    1: [3],
    2: [1, 4],
    3: [1, 3, 5],
    4: [1, 2, 4, 5],
    5: [1, 2, 3, 4, 5],
    6: [1, 2, 3, 4, 5, 6],
    7: [0, 1, 2, 3, 4, 5, 6],
  };
  return spreads[Math.min(7, Math.max(1, Math.round(count)))];
}

/** Weekday numbers in Mon-first order, deduplicated -- the canonical shape everything
 *  downstream expects, regardless of the order they were picked or stored in. */
function orderTrainingDays(days: readonly number[]): number[] {
  return WEEK_ORDER.filter((d) => days.includes(d));
}

/** Serializes a weekday set for storage. Weekday numbers, Mon-first, comma separated --
 *  readable in the database and in a CSV export, unlike a bitmask. Shared by both
 *  schedules; only the parsing differs between them. */
export function serializeWeekdays(days: readonly number[]): string {
  return orderTrainingDays(days).join(',');
}

export const serializeTrainingDays = serializeWeekdays;

/**
 * Parses the `run_days` column.
 *
 * Identical to `parseTrainingDays` except in the one way that matters: an empty result
 * stays empty. Not running at all is an ordinary answer, so falling back to a default the
 * way the training schedule does would invent runs for someone who never asked for one,
 * and make every past week read as incomplete.
 */
export function parseRunDays(stored: string | null): number[] {
  return orderTrainingDays([...new Set(parseWeekdayList(stored))]);
}

/** Parses the stored column. Anything that would leave no training days at all falls back
 *  to the default: the schedule runs 1-7 days, so an empty week is not a choice you can
 *  make, and treating a corrupt value as "never train" would quietly make every week
 *  0 of 0 and the Training non-negotiable meaningless. */
export function parseTrainingDays(stored: string | null): number[] {
  const ordered = orderTrainingDays([...new Set(parseWeekdayList(stored))]);
  return ordered.length > 0 ? ordered : DEFAULT_TRAINING_DAYS;
}

/** The shared half: valid weekday numbers, in the order they were stored. */
function parseWeekdayList(stored: string | null): number[] {
  return (stored ?? '')
    .split(',')
    // Empty parts are dropped before Number(), because Number('') is 0 -- a valid weekday.
    // Without this an empty column parsed as "train on Sunday" rather than falling back.
    .filter((part) => part.trim() !== '')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

/**
 * The program scheduled for a date, or null when it is not a training day.
 *
 * Programs are dealt out across the chosen days in week order and cycle once they run out,
 * so training five days a week runs Full Body / Posterior / Push/Pull / Full Body / Posterior.
 */
export function programForDate(date: string, trainingDays: readonly number[]): ScheduledProgram | null {
  const ordered = orderTrainingDays(trainingDays);
  const index = ordered.indexOf(parseISO(date).getDay());
  if (index === -1) return null;
  return PROGRAMS[index % PROGRAMS.length];
}

/** The Log screen's workout label for a date: the scheduled program, or a rest label.
 *  Only ever a default -- the label is editable per entry, and logging a session on an
 *  unscheduled day is normal rather than exceptional. */
export function workoutTypeForDate(
  date: string,
  trainingDays: readonly number[],
  runDays: readonly number[] = []
): string {
  // The lift wins a day that is both. Only one workout type fits on a daily entry, and the
  // lift is the one with a program behind it. Editable either way, so this is a default.
  const program = programForDate(date, trainingDays);
  if (program) return program;
  if (runDays.includes(parseISO(date).getDay())) return RUN_LABEL;
  return parseISO(date).getDay() === 0 ? GOLF_LABEL : REST_LABEL;
}

/** Mon-first, matching how the rest of the app counts a week. Indexed by JS weekday, so
 *  Sunday is 0 and sorts last through WEEK_ORDER. */
const WEEKDAY_NAMES: Record<number, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  0: 'Sun',
};

/** "Mon, Wed, Fri" from the stored weekday numbers, in week order rather than the order
 *  they happen to be stored in. */
export function weekdayNames(days: readonly number[]): string {
  return orderTrainingDays(days)
    .map((day) => WEEKDAY_NAMES[day])
    .filter(Boolean)
    .join(', ');
}

/**
 * The training plan said back to you: which days, at what time, in what place.
 *
 * This is an implementation intention, which is a specific and well-evidenced thing rather
 * than a nicety: deciding *when* and *where* in advance is among the cheapest interventions
 * in the behavioural literature, and the app knew the days and had never asked the rest.
 *
 * Null until there is something to say. A line reading "Mon, Wed, Fri" on its own is the
 * schedule, which is already visible everywhere else -- the point here is the time and the
 * place, so without either of those there is no intention to restate.
 */
export function describeIntention(input: {
  trainingDays: readonly number[];
  trainingTime: string | null;
  trainingPlace: string | null;
}): string | null {
  const time = input.trainingTime?.trim();
  const place = input.trainingPlace?.trim();
  if (!time && !place) return null;
  const days = weekdayNames(input.trainingDays);
  if (!days) return null;
  return [days, time ? `at ${time}` : null, place ? `in ${place}` : null].filter(Boolean).join(', ');
}

/**
 * How many sessions a week is planned to hold.
 *
 * A union, not a sum: one daily entry per date carries one workout type, so a day you both
 * lift and run can only ever be logged as one session. Counting it twice would make a
 * perfectly adherent week read as 4 of 5 forever.
 */
export function plannedSessionDays(trainingDays: readonly number[], runDays: readonly number[]): number {
  return new Set([...trainingDays, ...runDays]).size;
}

/**
 * Reads a run duration typed as "29:42", "1:05:30", or a bare number of minutes.
 *
 * A bare number means minutes, not seconds. Typing "30" for a half-hour run is the obvious
 * thing to do, and reading it as thirty seconds would record a pace around 30 seconds a
 * mile -- wrong in a way that looks like a number rather than an error.
 */
export function parseDurationInput(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;

  if (!text.includes(':')) {
    const minutes = Number(text);
    if (!Number.isFinite(minutes) || minutes < 0) return null;
    return Math.round(minutes * 60);
  }

  const parts = text.split(':');
  if (parts.length > 3) return null;
  const numbers = parts.map((part) => Number(part.trim()));
  if (numbers.some((n) => !Number.isInteger(n) || n < 0)) return null;
  // Every field but the first is a sixtieth of the one before it, so 5:75 is not a time.
  // Accepting it would silently mean 6:15.
  if (numbers.slice(1).some((n) => n > 59)) return null;

  return numbers.reduce((total, n) => total * 60 + n, 0);
}

/** The inverse, for showing a stored duration back in the field it was typed into. */
export function formatDuration(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
  return `${hours > 0 ? `${hours}:` : ''}${mm}:${String(secs).padStart(2, '0')}`;
}

/**
 * Minutes per mile, as a clock string, or null when there is nothing to divide.
 *
 * Derived rather than stored, like the calorie targets: a saved pace could disagree with
 * the distance and time it came from, and there would be no way to tell which was right.
 */
export function runPace(distanceMi: number | null, durationSec: number | null): string | null {
  if (distanceMi == null || durationSec == null) return null;
  if (!(distanceMi > 0) || !(durationSec > 0)) return null;
  // Rounded to whole seconds *before* splitting, so 599.7s becomes 10:00 rather than the
  // 9:60 you get from rounding the seconds independently of the minutes.
  const secondsPerMile = Math.round(durationSec / distanceMi);
  const minutes = Math.floor(secondsPerMile / 60);
  const seconds = secondsPerMile % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')} /mi`;
}

/**
 * True for anything that counts as a training session.
 *
 * Includes the retired upper/lower names, so past weeks keep the completion they were
 * logged with. Deliberately excludes the extra programs: ten minutes of mobility is not one
 * of your three training days, and counting it would let a Tuesday stretch read as 4 of 3
 * and make the Training non-negotiable stop meaning anything.
 */
export function isTrainingProgram(label: string | null): boolean {
  if (label == null) return false;
  if (label === RUN_LABEL) return true;
  return (PROGRAMS as readonly string[]).includes(label) || (RETIRED_PROGRAMS as readonly string[]).includes(label);
}

/** Every label the Log screen offers. Extras sit after the scheduled programs and before
 *  the rest days -- pickable any day, never assigned to one. */
export const WORKOUT_TYPE_OPTIONS: readonly string[] = [
  ...PROGRAMS,
  RUN_LABEL,
  ...EXTRA_PROGRAMS,
  REST_LABEL,
  GOLF_LABEL,
];

/** The 1-5 subjective energy/mood scale, as display strings (the Log screen renders them
 *  as a segmented control rather than a free-text field, so the domain stays 1-5). */
export const ENERGY_RATING_OPTIONS: readonly string[] = ['1', '2', '3', '4', '5'];

/** The 1-5 subjective sleep-quality scale, rendered as a segmented control like energy.
 *  Separate from sleepHours on purpose -- a watch can report how long you were asleep, but
 *  only you can say whether it was any good. */
export const SLEEP_QUALITY_OPTIONS: readonly string[] = ['1', '2', '3', '4', '5'];

export interface WeeklySummary {
  weekStart: string;
  avgWeight: number | null;
  changeFromPriorWeek: number | null;
  /** Waist for the week, in inches. Usually a single measurement rather than an average --
   *  it is measured weekly, not daily. */
  avgWaist: number | null;
  /** Inches gained (+) or lost (-) versus the prior week, or null if either week has no
   *  measurement. Skipping a week must not read as a change of zero. */
  waistChangeFromPriorWeek: number | null;
  avgCalories: number | null;
  avgProtein: number | null;
  avgWater: number | null;
  avgSleepHours: number | null;
  avgSleepQuality: number | null;
  avgSteps: number | null;
  avgEnergy: number | null;
  daysLogged: number;
  /** Days this week with a weight -- what `avgWeight` stands on. Not `daysLogged`, which also
   *  counts a day with only calories. Derived, never stored. */
  weighIns: number;
  /** The same count for the week before, which `changeFromPriorWeek` is measured against. */
  priorWeighIns: number;
}

/**
 * Whether a day was actually logged.
 *
 * Weight or calories, because those are the two the daily entry exists for -- and because
 * a row is not proof of one. The finisher wheel writes a row on its own, so a day that
 * exists only because you spun a wheel has to stay distinguishable from a day you filled
 * in. Defined once here and shared, so the weekly count and the 30-day count cannot
 * quietly disagree about what "logged" means.
 */
export function isDayLogged(entry: DailyEntry): boolean {
  return entry.weight != null || entry.calories != null;
}

function avgOf(values: (number | null)[]): number | null {
  const nonNull = values.filter((v): v is number => v != null);
  if (nonNull.length === 0) return null;
  return nonNull.reduce((sum, v) => sum + v, 0) / nonNull.length;
}

/** Mon-Sun ISO week summary for the week containing `date`. */
export function weeklySummaryForDate(entries: DailyEntry[], date: string): WeeklySummary {
  const weekStart = toDateKey(startOfWeek(parseISO(date), { weekStartsOn: 1 }));
  const weekEnd = toDateKey(addDays(parseISO(weekStart), 6));
  const priorWeekStart = toDateKey(subDays(parseISO(weekStart), 7));
  const priorWeekEnd = toDateKey(subDays(parseISO(weekStart), 1));

  const thisWeek = entries.filter((e) => e.date >= weekStart && e.date <= weekEnd);
  const priorWeek = entries.filter((e) => e.date >= priorWeekStart && e.date <= priorWeekEnd);

  const avgWeight = avgOf(thisWeek.map((e) => e.weight));
  const priorAvgWeight = avgOf(priorWeek.map((e) => e.weight));
  const avgWaist = avgOf(thisWeek.map((e) => e.waistInches));
  const priorAvgWaist = avgOf(priorWeek.map((e) => e.waistInches));

  return {
    weekStart,
    avgWeight,
    changeFromPriorWeek: avgWeight != null && priorAvgWeight != null ? avgWeight - priorAvgWeight : null,
    avgWaist,
    waistChangeFromPriorWeek: avgWaist != null && priorAvgWaist != null ? avgWaist - priorAvgWaist : null,
    avgCalories: avgOf(thisWeek.map((e) => e.calories)),
    avgProtein: avgOf(thisWeek.map((e) => e.protein)),
    avgWater: avgOf(thisWeek.map((e) => e.water)),
    avgSleepHours: avgOf(thisWeek.map((e) => e.sleepHours)),
    avgSleepQuality: avgOf(thisWeek.map((e) => e.sleepQuality)),
    avgSteps: avgOf(thisWeek.map((e) => e.steps)),
    avgEnergy: avgOf(thisWeek.map((e) => e.energyRating)),
    daysLogged: thisWeek.filter(isDayLogged).length,
    weighIns: thisWeek.filter((e) => e.weight != null).length,
    priorWeighIns: priorWeek.filter((e) => e.weight != null).length,
  };
}

/**
 * All ISO weeks (Mon-Sun) from the first logged entry through the week containing `asOfDate`
 * (today when omitted), most recent first.
 *
 * Takes the day rather than reading the clock for the callers that already have one: the
 * weekly review is asked about a specific day, and a list that quietly stopped at the real
 * today would review the wrong week for any other.
 */
export function allWeeklySummaries(entries: DailyEntry[], asOfDate?: string): WeeklySummary[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const firstWeekStart = startOfWeek(parseISO(sorted[0].date), { weekStartsOn: 1 });
  const asOf = asOfDate ? parseISO(asOfDate) : new Date();

  const summaries: WeeklySummary[] = [];
  let cursor = firstWeekStart;
  while (cursor <= asOf) {
    summaries.push(weeklySummaryForDate(entries, toDateKey(cursor)));
    cursor = addDays(cursor, 7);
  }
  return summaries.reverse();
}

/**
 * Filters to weeks that have fully elapsed as of `asOfDate`, most recent first.
 *
 * The current in-progress week is deliberately excluded from anything that draws a
 * conclusion from a trend: its average covers however many days happen to have been
 * logged so far, so a Monday weigh-in alone becomes a whole "week" that reads as a
 * huge swing against the prior full week. Display surfaces (History) can happily show
 * the partial week; the review and the suggestion engine must not act on it.
 */
export function completedWeeks(weeks: WeeklySummary[], asOfDate: string): WeeklySummary[] {
  return weeks.filter((w) => toDateKey(addDays(parseISO(w.weekStart), 6)) < asOfDate);
}

/**
 * Percentage of the week's seven calendar days that hit the protein target.
 *
 * Denominated by all 7 days, not by days logged: a day with no protein entry is a day
 * the target wasn't demonstrably hit, and dividing by days-logged would let someone who
 * logged only their two best days show 100% adherence.
 */
export function proteinAdherencePct(
  entries: DailyEntry[],
  weekStart: string,
  proteinTarget: number | null
): number | null {
  if (proteinTarget == null || proteinTarget <= 0) return null;
  const weekEnd = toDateKey(addDays(parseISO(weekStart), 6));
  const hits = entries.filter(
    (e) => e.date >= weekStart && e.date <= weekEnd && e.protein != null && e.protein >= proteinTarget
  ).length;
  return Math.round((hits / 7) * 100);
}

/**
 * Training days completed in the week, against the split's planned lift days.
 *
 * A day counts if it was tagged with a lifting day type on the Log screen *or* has lift
 * entries recorded on the Lifting screen. Counting only the tag reported real sessions as
 * missed -- you can log every set and rep for an exercise without ever touching the Log
 * tab's workout picker, and that undercount feeds the weekly review and the adherence
 * picture behind the calorie suggestion.
 */
export function workoutCompletion(
  entries: DailyEntry[],
  weekStart: string,
  liftDates: readonly string[] = [],
  plannedSessions: number = DEFAULT_TRAINING_DAYS.length
): { logged: number; planned: number; pct: number } {
  const weekEnd = toDateKey(addDays(parseISO(weekStart), 6));
  const inWeek = (date: string) => date >= weekStart && date <= weekEnd;
  const planned = Math.max(0, plannedSessions);

  // A Set of dates, so a day that is both tagged and lifted counts once. Note this counts
  // sessions, not scheduled sessions: a Monday workout done on Tuesday still counts, which
  // is the whole point of the schedule being a recommendation.
  const trainedDates = new Set<string>();
  for (const e of entries) {
    if (inWeek(e.date) && isTrainingProgram(e.workoutType)) trainedDates.add(e.date);
  }
  for (const date of liftDates) {
    if (inWeek(date)) trainedDates.add(date);
  }

  const logged = trainedDates.size;
  // planned can only be 0 through a corrupt setting, but dividing by it would put NaN on
  // the dashboard rather than failing anywhere visible.
  const pct = planned === 0 ? 0 : Math.round((Math.min(logged, planned) / planned) * 100);
  return { logged, planned, pct };
}

/**
 * The fewest weigh-ins a week may stand on before its average is compared with another's.
 *
 * Weight moves a pound or two overnight on water and salt alone, which is why the app reads the
 * weekly average and never a single morning. A "week" averaged from one weigh-in is that single
 * morning again, and a change between two such weeks can be nothing but noise -- enough to
 * suggest a cut or an increase. Three of seven is the least that still smooths a bad morning.
 */
const MIN_WEIGH_INS_PER_WEEK = 3;

/** A week's change counts as "flat" within this much noise, in lb. A fortnight of weeks that are each
 *  inside it is a stall in the cut phase, whichever way they lean -- unless the two average a loss of
 *  this much, which is losing at pace (so two weeks of exactly -0.5 are on pace, and a week at -0.5
 *  beside one at 0 is still a stall). The band's edge is a definition, and this is where it bites. */
const FLAT_WEEK_LB = 0.5;
/** Losing faster than this per week risks muscle loss, per the tracking system's rules. */
const FAST_LOSS_LB_PER_WEEK = 1.5;
/**
 * The band worth gaining in, per week.
 *
 * Below the floor the surplus is not producing anything and is probably not real. Above the
 * ceiling it is outrunning what can be built with it and the extra is mostly fat. Both are
 * narrower than the cutting thresholds because a surplus is a smaller number to begin with
 * -- reusing FLAT_WEEK_LB here would have called a textbook lean-gain rate a stall.
 */
const SURPLUS_FLOOR_LB_PER_WEEK = 0.2;
const SURPLUS_CEILING_LB_PER_WEEK = 1;
/** "Solid adherence" is defined by the weekly review question "Did I hit my protein target
 *  most days (5+/7)?" -- expressed as days rather than a round percentage so the threshold
 *  stays tied to that definition instead of drifting to an invented number. */
const SOLID_ADHERENCE_DAYS = 5;
const SOLID_ADHERENCE_PCT = Math.round((SOLID_ADHERENCE_DAYS / 7) * 100);
/**
 * Waist loss, in inches, big enough to be a measurement rather than tape noise.
 *
 * A quarter inch is about what a tape resolves on a soft edge with any repeatability.
 * Below this the reading tells you nothing, and treating it as progress would suppress a
 * calorie cut on the strength of how you happened to hold the tape.
 */
const MEANINGFUL_WAIST_LOSS_IN = 0.25;
/** Energy/mood ratings strictly below this count as a "low" day. */
const LOW_ENERGY_RATING = 3;
/** This many low-energy days in a week means sleep/stress is the problem, not calories. */
const LOW_ENERGY_DAYS_TRIGGER = 3;
/** Sleep-quality ratings strictly below this count as a badly-slept night. */
const LOW_SLEEP_QUALITY_RATING = 3;

/** Days in the week rated below 3 on the 1-5 energy scale. Unrated days don't count --
 *  a day you never rated is not evidence of a bad one. */
export function lowEnergyDayCount(entries: DailyEntry[], weekStart: string): number {
  const weekEnd = toDateKey(addDays(parseISO(weekStart), 6));
  return entries.filter(
    (e) => e.date >= weekStart && e.date <= weekEnd && e.energyRating != null && e.energyRating < LOW_ENERGY_RATING
  ).length;
}

/** Nights in the week rated below 3 on the 1-5 sleep-quality scale. Unrated nights don't
 *  count -- a night you never rated is not evidence of a bad one. */
export function lowSleepQualityDayCount(entries: DailyEntry[], weekStart: string): number {
  const weekEnd = toDateKey(addDays(parseISO(weekStart), 6));
  return entries.filter(
    (e) => e.date >= weekStart && e.date <= weekEnd && e.sleepQuality != null && e.sleepQuality < LOW_SLEEP_QUALITY_RATING
  ).length;
}

/**
 * Percentage of the week's seven days that came in at or under the calorie target.
 *
 * Denominated by all 7 days for the same reason as protein: a day with nothing logged is
 * not a day you demonstrably stayed under anything.
 */
export function calorieAdherencePct(
  entries: DailyEntry[],
  weekStart: string,
  calorieTarget: number | null
): number | null {
  if (calorieTarget == null || calorieTarget <= 0) return null;
  const weekEnd = toDateKey(addDays(parseISO(weekStart), 6));
  const hits = entries.filter(
    (e) => e.date >= weekStart && e.date <= weekEnd && e.calories != null && e.calories <= calorieTarget
  ).length;
  return Math.round((hits / 7) * 100);
}

/** One of the plan's three non-negotiables, scored for a week. */
export interface NonNegotiable {
  label: string;
  /** null when it cannot be scored at all (no targets set) -- which is not the same as
   *  failed, and must not render as three broken promises because height is blank. */
  met: boolean | null;
  detail: string;
}

/**
 * The three things the week is held to: protein, calories, training.
 *
 * Protein and calories use the same 5-of-7 bar as the suggestion engine's adherence gate,
 * so "solid adherence" means one thing across the app. Training is all-or-nothing against
 * the split's planned days -- there is no partial credit for three of four sessions here,
 * because the point of a non-negotiable is that it is binary.
 */
export function nonNegotiables(
  entries: DailyEntry[],
  weekStart: string,
  targets: { calorieTarget: number; proteinTarget: number } | null,
  liftDates: readonly string[] = [],
  plannedSessions: number = DEFAULT_TRAINING_DAYS.length
): NonNegotiable[] {
  const proteinPct = proteinAdherencePct(entries, weekStart, targets?.proteinTarget ?? null);
  const caloriePct = calorieAdherencePct(entries, weekStart, targets?.calorieTarget ?? null);
  const workouts = workoutCompletion(entries, weekStart, liftDates, plannedSessions);

  const daysOf = (pct: number) => Math.round((pct / 100) * 7);
  const score = (pct: number | null): Omit<NonNegotiable, 'label'> =>
    pct == null
      ? { met: null, detail: 'No target set' }
      : { met: daysOf(pct) >= SOLID_ADHERENCE_DAYS, detail: `${daysOf(pct)} of 7 days` };

  return [
    { label: 'Protein', ...score(proteinPct) },
    { label: 'Calories', ...score(caloriePct) },
    {
      label: 'Training',
      met: workouts.logged >= workouts.planned,
      detail: `${workouts.logged} of ${workouts.planned} sessions`,
    },
  ];
}

export interface CalorieSuggestion {
  kind: 'cut' | 'add' | 'hold' | 'insufficient-data';
  /** Signed cal/day range to apply, e.g. [-150, -100]. Null when nothing is suggested. */
  deltaRange: readonly [number, number] | null;
  headline: string;
  rationale: string;
}

export interface WeeklyReviewInputs {
  /** The day the review is being run. The week containing it is excluded as in-progress. */
  asOfDate: string;
  firstEntryDate: string | null;
  heightInches: number | null;
  age: number | null;
  deficitCalories: number | null;
  startWeight: number | null;
  /** Dates with lift entries, so a logged session counts as a completed workout even if
   *  the day was never tagged on the Log screen. */
  liftDates?: readonly string[];
  /** Weekday numbers you intend to train. Only its length is used here -- the review asks
   *  how many sessions you meant to do, never which days they landed on, because a session
   *  moved from Monday to Tuesday is not a missed session. */
  trainingDays?: readonly number[];
  /** Weekday numbers you intend to run. Counted alongside the training days, because a run
   *  is a session -- unlike Mobility, which deliberately does not count. Unioned with them
   *  rather than added, since a day you both lift and run is still one logged session. */
  runDays?: readonly number[];
}

export interface WeeklyReview {
  week: WeeklySummary;
  adherencePct: number | null;
  lowEnergyDays: number;
  lowSleepQualityDays: number;
  /** Days you marked as "life happened". Context only -- deliberately absent from every
   *  adherence denominator, so the percentages stay honest. */
  lifeHappenedDays: number;
  nonNegotiables: NonNegotiable[];
  workouts: ReturnType<typeof workoutCompletion>;
  /** Targets from today's trend weight, for showing what a suggestion would change. */
  currentTargets: MacroTargets | null;
  suggestion: CalorieSuggestion;
}

/**
 * Assembles everything the weekly review shows for the most recent *completed* week, or
 * null when no week has finished yet.
 *
 * Lives here rather than in the screen so the rules stay testable: which week is reviewed,
 * which weight each target is computed from, and how the suggestion is reached are all
 * decisions worth pinning down independently of any UI.
 */
export function buildWeeklyReview(entries: DailyEntry[], inputs: WeeklyReviewInputs): WeeklyReview | null {
  const weeks = completedWeeks(allWeeklySummaries(entries, inputs.asOfDate), inputs.asOfDate);
  if (weeks.length === 0) return null;

  const week = weeks[0];
  const macroInputs = {
    heightInches: inputs.heightInches,
    age: inputs.age,
    deficitCalories: inputs.deficitCalories,
  };

  // Adherence is judged against the protein target that applied *during that week*, which
  // follows from that week's average weight -- not from today's, which has since moved.
  const weekTargets = calculateTargets({ ...macroInputs, weightLb: week.avgWeight });
  const currentTargets = calculateTargets({
    ...macroInputs,
    weightLb: weightForTargets(entries, inputs.asOfDate, inputs.firstEntryDate, inputs.startWeight),
  });

  const adherencePct = proteinAdherencePct(entries, week.weekStart, weekTargets?.proteinTarget ?? null);
  const lowEnergyDays = lowEnergyDayCount(entries, week.weekStart);
  const lowSleepQualityDays = lowSleepQualityDayCount(entries, week.weekStart);
  const weekEnd = toDateKey(addDays(parseISO(week.weekStart), 6));
  // Lift days and run days, unioned rather than summed -- a day you do both still carries
  // one workout type and can only be logged as one session.
  const plannedSessions = plannedSessionDays(inputs.trainingDays ?? DEFAULT_TRAINING_DAYS, inputs.runDays ?? []);

  return {
    week,
    adherencePct,
    lowEnergyDays,
    lowSleepQualityDays,
    lifeHappenedDays: entries.filter((e) => e.date >= week.weekStart && e.date <= weekEnd && e.lifeHappened).length,
    nonNegotiables: nonNegotiables(
      entries,
      week.weekStart,
      weekTargets,
      inputs.liftDates ?? [],
      plannedSessions
    ),
    currentTargets,
    workouts: workoutCompletion(
      entries,
      week.weekStart,
      inputs.liftDates ?? [],
      plannedSessions
    ),
    suggestion: suggestCalorieAdjustment(weeks, {
      adherencePct,
      lowEnergyDays,
      lowSleepQualityDays,
      phase: trainingPhase(inputs.deficitCalories),
      calorieTarget: currentTargets?.calorieTarget ?? null,
    }),
  };
}

/**
 * The rules once you are no longer trying to lose.
 *
 * Kept apart from the cutting rules rather than folded in, because the same fortnight means
 * opposite things in the two phases: flat while cutting is a stall to fix, and flat while
 * maintaining is the plan working. Running both through one set of thresholds is how the
 * engine came to answer "consider a small cut" to someone deliberately holding steady.
 */
function steadyStateSuggestion(
  phase: TrainingPhase,
  avgChange: number,
  calorieTarget: number | null
): CalorieSuggestion {
  if (phase === 'maintain') {
    if (avgChange <= -FLAT_WEEK_LB) {
      return {
        kind: 'add',
        deltaRange: [100, 200],
        headline: 'Eat a little more',
        rationale: `Down ${Math.abs(avgChange).toFixed(1)} lb/week on average. At maintenance that means the target is set below what you actually burn — however slow the drift, it is still a deficit.`,
      };
    }
    if (avgChange >= FLAT_WEEK_LB) {
      const held = floorHold(calorieTarget, TRIM_RANGE_CAL, `Up ${avgChange.toFixed(1)} lb/week`, 'if the scale keeps rising', 'a trim');
      if (held) return held;
      return {
        kind: 'cut',
        deltaRange: [-200, -100],
        headline: 'Trim it back a little',
        rationale: `Up ${avgChange.toFixed(1)} lb/week on average. A small reduction should settle it without turning maintenance into another cut.`,
      };
    }
    return {
      kind: 'hold',
      deltaRange: null,
      headline: 'Holding — nothing to change',
      rationale: 'Weight is steady across two weeks, which is exactly what maintenance is meant to look like. Progress now shows up in the gym rather than on the scale.',
    };
  }

  // Surplus. Past about a pound a week the extra is mostly fat whatever the training looks
  // like, and nothing at all means the surplus is not real.
  if (avgChange >= SURPLUS_CEILING_LB_PER_WEEK) {
    const held = floorHold(calorieTarget, TRIM_RANGE_CAL, `Up ${avgChange.toFixed(1)} lb/week`, 'if the scale keeps rising', 'a trim');
    if (held) return held;
    return {
      kind: 'cut',
      deltaRange: [-200, -100],
      headline: 'Gaining faster than you can use',
      rationale: `Up ${avgChange.toFixed(1)} lb/week. Past about ${SURPLUS_CEILING_LB_PER_WEEK} lb/week the extra is mostly fat regardless of how the training is going.`,
    };
  }
  if (avgChange < SURPLUS_FLOOR_LB_PER_WEEK) {
    return {
      kind: 'add',
      deltaRange: [100, 200],
      headline: 'Eat a little more',
      rationale: 'Barely moving across two weeks on a surplus, which means the surplus is not one. Add calories until the scale does something.',
    };
  }
  return {
    kind: 'hold',
    deltaRange: null,
    headline: 'Stay the course',
    rationale: `Up ${avgChange.toFixed(1)} lb/week, which is about the rate worth gaining at. No change needed.`,
  };
}

/** "up 0.8 lb" / "down 0.7 lb" / "no change", for a weekly change. A week that rounds to zero at
 *  the precision shown says so, rather than being "up 0.0 lb" -- a sign on nothing. */
function signedLb(change: number): string {
  if (Number(change.toFixed(1)) === 0) return 'no change';
  return `${change < 0 ? 'down' : 'up'} ${Math.abs(change).toFixed(1)} lb`;
}

function capitalize(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/**
 * A two-week average for the "too close to call" hold, to the hundredth: this message sits
 * inside the half-pound band, so at one decimal an average of 0.46 would print as the 0.5 it
 * is said to be inside. One that rounds to zero at the precision the weeks are shown at is
 * "no net change" rather than a signed zero.
 */
function averagePhrase(avg: number): string {
  if (Number(avg.toFixed(1)) === 0) return 'no net change';
  return `average ${avg < 0 ? 'down' : 'up'} ${Math.abs(avg).toFixed(2)} lb a week`;
}

export interface AdjustmentContext {
  /** Protein adherence for the week under review, or null when no target is set. */
  adherencePct: number | null;
  /** Days rated below 3 on the energy scale (see `lowEnergyDayCount`). */
  lowEnergyDays: number;
  /** Nights rated below 3 on the sleep-quality scale (see `lowSleepQualityDayCount`). */
  lowSleepQualityDays: number;
  /** Which way you are trying to move. Defaults to cutting, which is what every caller
   *  meant before phases existed. */
  phase?: TrainingPhase;
  /** The daily calorie target now, or null when it cannot be worked out. The cut, and the maintenance
   *  and surplus trims, read it: one that would take it under `CALORIE_FLOOR` is held instead. Unknown
   *  means no check. */
  calorieTarget?: number | null;
}

/**
 * The tracking system's adjustment rules, as a suggestion the user approves rather than an
 * automatic change. Takes *completed* weeks, most recent first (see `completedWeeks`).
 *
 * Rule precedence matters and is deliberate:
 *   1. Losing too fast wins outright -- adding calories back is protective, and low energy
 *      alongside fast loss corroborates it rather than contradicting it.
 *   2. Low energy then blocks any *cut*. Per the rules, "if energy/mood is consistently low,
 *      don't touch calories, look at sleep and stress first" -- cutting into a sleep problem
 *      makes it worse, and a stall caused by wrecked sleep won't respond to fewer calories.
 *   3. A flat scale with a shrinking waist is recomposition, not a stall, and blocks the cut
 *      too. It sits above the adherence gate deliberately: adherence is a process metric,
 *      while the tape is the outcome that process exists to produce, so evidence of the
 *      result outranks evidence of the effort.
 *   4. Only then does a genuine stall justify cutting: two weeks each inside the flat band,
 *      or the scale climbing by half a pound a week or more on average. Climbing runs through
 *      the same tape and adherence gates and says "up", never "flat". Losing half a pound a
 *      week or more on average is on pace; weeks that disagree with an average inside the
 *      band are too close to call, and claim nothing either way.
 *
 * Which weeks it reads: exactly the last two, consecutive, each change standing on at least
 * `MIN_WEIGH_INS_PER_WEEK` weigh-ins at both ends. That gate sits in front of every rule,
 * the protective fast-loss one included -- one weigh-in can show pounds gone on water alone,
 * and a rule that fired on it would be advising from noise. The cost is that someone who
 * weighs in rarely is told they need more weigh-ins, whichever way the scale is moving.
 *
 * Note: the rules also list "strength declining across multiple sessions" as a trigger to eat
 * more. That needs lift-history analysis and is deliberately not implemented here rather than
 * approximated -- weight trend alone drives this for now.
 */
export function suggestCalorieAdjustment(
  weeks: WeeklySummary[],
  { adherencePct, lowEnergyDays, lowSleepQualityDays, phase = 'cut', calorieTarget = null }: AdjustmentContext
): CalorieSuggestion {
  // The last two completed weeks, exactly. Not the last two that happen to have a weight: a
  // suggestion is a statement about the weeks just ended, and reaching back past blank ones for
  // an older trend would answer a question nobody asked about a month that is over.
  const recent = weeks.slice(0, 2);
  const wellSampled = (w: WeeklySummary) =>
    w.changeFromPriorWeek != null &&
    w.weighIns >= MIN_WEIGH_INS_PER_WEEK &&
    w.priorWeighIns >= MIN_WEIGH_INS_PER_WEEK;
  // Consecutive, whatever the caller passed: a list with the middle week filtered out would
  // otherwise read as two adjacent ones.
  const consecutive =
    recent.length === 2 &&
    differenceInCalendarDays(parseISO(recent[0].weekStart), parseISO(recent[1].weekStart)) === 7;
  if (!consecutive || recent.some((w) => w.changeFromPriorWeek == null)) {
    return {
      kind: 'insufficient-data',
      deltaRange: null,
      headline: 'Not enough history yet',
      rationale: 'Two complete weeks in a row, each with weigh-ins to compare against the week before it, are needed before a trend means anything.',
    };
  }
  if (!recent.every(wellSampled)) {
    // The weeks are there; they are just too thinly weighed to average. Said as that, with the
    // counts, so it is clear what would fix it. The three counts are the three weeks the two
    // changes stand on.
    return {
      kind: 'insufficient-data',
      deltaRange: null,
      headline: 'Not enough weigh-ins',
      rationale: `Each of the last two weeks, and the one before them, needs at least ${MIN_WEIGH_INS_PER_WEEK} weigh-ins to average. Last week had ${recent[0].weighIns}, the week before ${recent[1].weighIns}, and the week before that ${recent[1].priorWeighIns}.`,
    };
  }

  // A change is a difference of two averages, so what History shows as -0.5 arrives as
  // -0.4999999999999716 or -0.5000000000000284. Rounded to a tenth first, as History shows it, so the
  // boundaries below are decided by the figure on screen and not by floating-point noise.
  const changes = recent.map((w) => Number((w.changeFromPriorWeek as number).toFixed(1)));
  const avgChange = changes.reduce((sum, c) => sum + c, 0) / changes.length;

  if (avgChange <= -FAST_LOSS_LB_PER_WEEK) {
    return {
      kind: 'add',
      deltaRange: [100, 150],
      headline: 'Eat a little more',
      rationale: `Averaging ${Math.abs(avgChange).toFixed(1)} lb/week over the last two weeks, faster than the ${FAST_LOSS_LB_PER_WEEK} lb/week ceiling. Adding calories back protects muscle and strength.`,
    };
  }

  // Energy and sleep quality are two readings of the same underlying problem, so either
  // one alone is enough to block a cut. The rationale names only what actually fired --
  // being told to fix your sleep on a week you slept fine would read as noise.
  const causes = [
    lowEnergyDays >= LOW_ENERGY_DAYS_TRIGGER ? `energy was low on ${lowEnergyDays} days` : null,
    lowSleepQualityDays >= LOW_ENERGY_DAYS_TRIGGER ? `you slept badly on ${lowSleepQualityDays} nights` : null,
  ].filter((c): c is string => c != null);

  if (causes.length > 0) {
    const joined = causes.join(' and ');
    return {
      kind: 'hold',
      deltaRange: null,
      headline: 'Hold — look at sleep and stress first',
      rationale: `${joined.charAt(0).toUpperCase()}${joined.slice(1)} this week. When that happens, sleep and stress are usually the real driver, not calories. Cutting further here tends to make both worse.`,
    };
  }

  if (phase !== 'cut') return steadyStateSuggestion(phase, avgChange, calorieTarget);

  // A stall: every week within the band, and not already losing at pace on average. Two weeks at exactly
  // -0.5 are losing half a pound a week and are on pace, however the band's edge is drawn for one week.
  const isFlat = changes.every((c) => Math.abs(c) <= FLAT_WEEK_LB) && avgChange > -FLAT_WEEK_LB;
  // Up by half a pound a week or more on average is not flat and not noise: the deficit is not
  // showing on the scale. It goes through the same gates as a stall -- the tape, then adherence
  // -- and gets its own words, because "flat" would be untrue and "on track" worse.
  const isRising = !isFlat && avgChange >= FLAT_WEEK_LB;
  // The largest cut on offer would take the target under the floor the Settings screen warns about.
  // Known here so the holds ahead of it do not promise a cut the next review will hold anyway.
  const atFloor = calorieTarget != null && calorieTarget + CUT_RANGE_CAL[0] < CALORIE_FLOOR;

  if (isFlat || isRising) {
    const weight = isFlat ? 'Weight is flat' : `Weight is up ${avgChange.toFixed(1)} lb/week`;
    // Read from the week under review, not an older one: a waist that shrank a fortnight
    // ago says nothing about the stall being examined now.
    const waistChange = recent[0].waistChangeFromPriorWeek;
    if (waistChange != null && waistChange <= -MEANINGFUL_WAIST_LOSS_IN) {
      const waist = `your waist is down ${String(Number(Math.abs(waistChange).toFixed(2)))} in`;
      return {
        kind: 'hold',
        deltaRange: null,
        headline: 'Hold — the tape is moving',
        rationale: isFlat
          ? `Weight is flat, but ${waist}. That is recomposition, not a stall: you are losing fat and holding muscle, which is the outcome this plan is built for. Cutting now would be treating a problem you do not have.`
          : `${weight}, but ${waist}. Hold and see whether the scale follows next week before cutting into it.`,
      };
    }

    if (adherencePct != null && adherencePct < SOLID_ADHERENCE_PCT) {
      return {
        kind: 'hold',
        deltaRange: null,
        headline: 'Hold — tighten adherence first',
        rationale: `${weight}, but you hit protein on fewer than ${SOLID_ADHERENCE_DAYS} of 7 days (${adherencePct}%). Hit the targets you already have for a week${atFloor ? '.' : ' before cutting calories further.'}`,
      };
    }
    const held = floorHold(calorieTarget, CUT_RANGE_CAL, weight, isFlat ? 'if the scale stays put' : 'if the scale keeps rising');
    if (held) return held;
    return {
      kind: 'cut',
      deltaRange: [CUT_RANGE_CAL[0], CUT_RANGE_CAL[1]],
      headline: 'Consider a small cut',
      rationale: isFlat
        ? 'Flat for two straight weeks with solid adherence. A 100-150 cal/day reduction should restart the trend.'
        : `Up ${avgChange.toFixed(1)} lb/week on average over two weeks with solid adherence, so the deficit is not showing on the scale. A 100-150 cal/day reduction should restart the trend.`,
    };
  }

  // Losing at least the half pound that counts as moving: the one case where "on pace" is true.
  if (avgChange <= -FLAT_WEEK_LB) {
    return {
      kind: 'hold',
      deltaRange: null,
      headline: 'Stay the course',
      rationale: `Down ${Math.abs(avgChange).toFixed(1)} lb/week on average, which is right where it should be. No change needed.`,
    };
  }

  // What is left: the weeks disagree and their average sits inside the band where week-to-week
  // noise lives. Neither a stall nor progress can honestly be claimed, so the numbers are shown.
  return {
    kind: 'hold',
    deltaRange: null,
    headline: 'Hold — too close to call',
    rationale: `${capitalize(signedLb(changes[0]))} last week and ${signedLb(changes[1])} the week before: ${averagePhrase(avgChange)}, inside the half pound where ordinary swings live. Give it another week before changing calories.`,
  };
}
