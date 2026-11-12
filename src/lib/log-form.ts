import type { DailyEntryPatch } from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import { formatDuration, parseDurationInput, parseIntInput, parseNumberInput } from '@/lib/calculations';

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
  /** Empty string means "not rated" -- no option is selected, and it saves as null. */
  energy: string;
  /** As `energy`. */
  sleepQuality: string;
  lifeHappened: boolean;
  runDistance: string;
  runDuration: string;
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
    energy: entry.energyRating?.toString() ?? '',
    sleepQuality: entry.sleepQuality?.toString() ?? '',
    lifeHappened: entry.lifeHappened,
    runDistance: entry.runDistanceMi?.toString() ?? '',
    runDuration: formatDuration(entry.runDurationSec),
    notes: entry.notes ?? '',
  };
}

/** What Save writes. */
export function formToPatch(date: string, form: LogForm): DailyEntryPatch {
  const { values } = form;
  return {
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
    // `finisher` is deliberately absent. The wheel owns that column and writes it the
    // moment it lands; including it here would write the screen's copy back over a
    // finisher spun on the Lifting screen since the screen was last read.
    notes: form.notes || null,
  };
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
