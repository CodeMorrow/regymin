import type { DailyEntryPatch } from '@/db/queries';
import type { DailyEntry, RunEffort } from '@/db/schema';
import { RUN_LABEL } from '@/lib/schedule';
import { formatDuration, numberProblem, parseDurationInput, parseIntInput, parseNumberInput, roundMeasurement } from '@/lib/calculations';

/** The seven value fields on the Log screen. Each is the name of the `DailyEntry` property it shows. */
export const LOG_FIELD_KEYS = ['weight', 'waistInches', 'calories', 'protein', 'water', 'sleepHours', 'steps'] as const;
export type LogFieldKey = (typeof LOG_FIELD_KEYS)[number];

/** What can carry a "From Health" note: the seven value fields, and the two run fields, which
 *  live on their own card. */
export type HealthKey = LogFieldKey | 'runDistance' | 'runDuration';

/** The Log screen's form: everything on screen that is typed or tapped, as text where it is text. */
export interface LogForm {
  values: Record<LogFieldKey, string>;
  workoutType: string;
  /**
   * Whether the workout label is yours. A day with no stored label opens on the one the schedule
   * suggests, and that suggestion is not a statement that you trained: stored, it counted as a completed
   * session. It becomes yours when the day already holds one or you tap a chip.
   */
  workoutChosen: boolean;
  /** Empty string means "not rated" -- no option is selected, and it saves as null. */
  energy: string;
  /** As `energy`. */
  sleepQuality: string;
  lifeHappened: boolean;
  runDistance: string;
  runDuration: string;
  /** Empty string means not rated, as `energy`. */
  runEffort: string;
  notes: string;
}

/** A day with nothing recorded, for a date that has no row. */
export function blankDailyEntry(date: string): DailyEntry {
  return {
    date,
    weight: null,
    waistInches: null,
    sleepQuality: null,
    lifeHappened: false,
    runDistanceMi: null,
    runDurationSec: null,
    runEffort: null,
    finisher: null,
    calories: null,
    protein: null,
    water: null,
    sleepHours: null,
    steps: null,
    energyRating: null,
    workoutType: null,
    notes: null,
  };
}

/** What the form shows for an entry. `defaultWorkoutType` is used when the entry has none. */
export function entryToForm(entry: DailyEntry, defaultWorkoutType: string): LogForm {
  return {
    values: {
      weight: entry.weight?.toString() ?? '',
      waistInches: entry.waistInches?.toString() ?? '',
      calories: entry.calories?.toString() ?? '',
      protein: entry.protein?.toString() ?? '',
      water: entry.water?.toString() ?? '',
      sleepHours: entry.sleepHours?.toString() ?? '',
      steps: entry.steps?.toString() ?? '',
    },
    workoutType: entry.workoutType ?? defaultWorkoutType,
    workoutChosen: entry.workoutType != null,
    energy: entry.energyRating?.toString() ?? '',
    sleepQuality: entry.sleepQuality?.toString() ?? '',
    lifeHappened: entry.lifeHappened,
    runDistance: entry.runDistanceMi?.toString() ?? '',
    runDuration: formatDuration(entry.runDurationSec),
    runEffort: entry.runEffort ?? '',
    notes: entry.notes ?? '',
  };
}

/** The water field after a drink of `oz` (negative for an undo). An empty or unreadable field is left alone. */
export function moveWater(text: string, oz: number): string {
  const water = parseNumberInput(text);
  return water == null ? text : Math.max(0, roundMeasurement(water + oz)!).toString();
}

/** The `DailyEntry` field each Health-able form field is written to. */
const COLUMN_OF: Record<HealthKey, Exclude<keyof DailyEntryPatch, 'date'>> = {
  weight: 'weight',
  waistInches: 'waistInches',
  calories: 'calories',
  protein: 'protein',
  water: 'water',
  sleepHours: 'sleepHours',
  steps: 'steps',
  runDistance: 'runDistanceMi',
  runDuration: 'runDurationSec',
};

/** Whether the form has a run on it: the day is labelled one, or a distance, time or rating is filled. */
export function showsRun(form: Pick<LogForm, 'workoutType' | 'runDistance' | 'runDuration' | 'runEffort'>): boolean {
  return form.workoutType === RUN_LABEL || form.runDistance !== '' || form.runDuration !== '' || form.runEffort !== '';
}

/** The first typed number Save must refuse (item 45) and the field it sits in, or null. */
export function logFormProblem(form: LogForm): { key: HealthKey; message: string } | null {
  for (const key of LOG_FIELD_KEYS) {
    const message = numberProblem(key, form.values[key]);
    if (message) return { key, message };
  }
  for (const key of ['runDistance', 'runDuration'] as const) {
    const message = numberProblem(key, form[key]);
    if (message) return { key, message };
  }
  return null;
}

/**
 * What Save writes. Anything in `leaveOut` is left out of the patch entirely, which is not the same as
 * writing it blank: an absent field is not this write's to touch, so whatever is stored stays.
 */
export function formToPatch(date: string, form: LogForm, leaveOut: ReadonlySet<HealthKey> = new Set()): DailyEntryPatch {
  const { values } = form;
  const patch: DailyEntryPatch = {
    date,
    weight: parseNumberInput(values.weight),
    waistInches: parseNumberInput(values.waistInches),
    calories: parseIntInput(values.calories),
    protein: parseIntInput(values.protein),
    water: parseNumberInput(values.water),
    sleepHours: parseNumberInput(values.sleepHours),
    steps: parseIntInput(values.steps),
    energyRating: parseIntInput(form.energy),
    sleepQuality: parseIntInput(form.sleepQuality),
    lifeHappened: form.lifeHappened,
    workoutType: form.workoutType,
    runDistanceMi: parseNumberInput(form.runDistance),
    runDurationSec: parseDurationInput(form.runDuration),
    runEffort: (form.runEffort || null) as RunEffort | null,
    // `finisher` is deliberately absent. The wheel owns that column and writes it the
    // moment it lands; including it here would write the screen's copy back over a
    // finisher spun on the Lifting screen since the screen was last read.
    notes: form.notes || null,
  };
  for (const key of leaveOut) delete patch[COLUMN_OF[key]];
  // Absent, not null: a label already stored is not this write's to erase.
  if (!form.workoutChosen) delete patch.workoutType;
  return patch;
}

/**
 * The Health fields that keep growing until the day is over. A weigh-in or last night's sleep is whole
 * when it arrives; these are running totals, and a run later in the day adds to the day's run.
 */
export const COUNTING_KEYS = ['calories', 'protein', 'water', 'steps', 'runDistance', 'runDuration'] as const;

/**
 * The fields Save must not write yet: still marked as coming from Health, on a day that is not over.
 * Health only ever fills blanks, so a total saved at 7am would stay at its 7am value for good.
 * A total you have typed over is no longer "from Health" and is saved like anything else you typed.
 */
export function healthTotalsStillCounting(
  date: string,
  today: string,
  fromHealth: ReadonlySet<HealthKey>
): Set<HealthKey> {
  if (date !== today) return new Set();
  return new Set(COUNTING_KEYS.filter((key) => fromHealth.has(key)));
}

const COUNTING_LABEL: Record<(typeof COUNTING_KEYS)[number], string> = {
  calories: 'calories',
  protein: 'protein',
  water: 'water',
  steps: 'steps',
  runDistance: 'run distance',
  runDuration: 'run time',
};

/** The note shown while Save is leaving totals out, or null when it is not. */
export function describeStillCounting(leftOut: ReadonlySet<HealthKey>): string | null {
  const names = COUNTING_KEYS.filter((key) => leftOut.has(key)).map((key) => COUNTING_LABEL[key]);
  if (names.length === 0) return null;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `Today is still counting, so Save leaves out the ${list} from Health. Save this day again once it is over to keep them.`;
}

/** The fields Health filled in: blank when stored, present once merged. Health only ever
 *  fills blanks, so a value you typed is never in this set. */
export function healthFilledKeys(stored: DailyEntry, merged: DailyEntry): Set<HealthKey> {
  const filled = new Set<HealthKey>();
  for (const key of LOG_FIELD_KEYS) {
    if (stored[key] == null && merged[key] != null) filled.add(key);
  }
  if (stored.runDistanceMi == null && merged.runDistanceMi != null) filled.add('runDistance');
  if (stored.runDurationSec == null && merged.runDurationSec != null) filled.add('runDuration');
  return filled;
}
