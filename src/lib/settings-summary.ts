import { EQUIPMENT, PROGRAMS } from '@/constants/exercises';
import type { Settings } from '@/db/schema';
import { CALORIE_FLOOR, DEFAULT_DEFICIT_CALORIES } from '@/lib/targets';
import { formatDay, toDateKey } from '@/lib/dates';
import { formatTimeOfDay } from '@/lib/reminders';
import { weekdayNames } from '@/lib/schedule';

/** One line per Settings menu row, saying what its screen holds. */
export function bodySummary({ goalWeight, deficitTarget }: Settings): string {
  const deficit = deficitTarget ?? DEFAULT_DEFICIT_CALORIES;
  const knob = deficit > 0 ? `deficit ${deficit}` : deficit < 0 ? `surplus ${-deficit}` : 'maintaining';
  return `${goalWeight != null ? `Goal ${goalWeight} lb` : 'No goal weight'}, ${knob}`;
}

export function scheduleSummary({ trainingDays, trainingTime }: Settings): string {
  return [weekdayNames(trainingDays), trainingTime?.trim()].filter(Boolean).join(', ');
}

export function variationSummary({ variations }: Settings): string {
  const cuts = PROGRAMS.map((program) => variations[program] ?? 'A');
  return new Set(cuts).size === 1
    ? `${cuts[0]} for all three`
    : PROGRAMS.map((program, i) => `${program} ${cuts[i]}`).join(', ');
}

export const equipmentSummary = ({ equipment }: Settings) => `${equipment.length} of ${EQUIPMENT.length}`;

export function reminderSummary({ dailyReminderMin, weeklyReminderMin, waterReminders, waterGoalOz, healthSyncEnabled }: Settings): string {
  return (
    [
      dailyReminderMin != null ? `Log today ${formatTimeOfDay(dailyReminderMin)}` : null,
      weeklyReminderMin != null ? `Weekly review ${formatTimeOfDay(weeklyReminderMin)}` : null,
      waterReminders && healthSyncEnabled && waterGoalOz != null ? `Water ${waterGoalOz} oz` : null,
    ]
      .filter(Boolean)
      .join(', ') || 'Off'
  );
}

export function backupSummary(lastBackup: string | null): string {
  return lastBackup ? `Last cloud backup ${formatDay(toDateKey(new Date(lastBackup)))}` : 'Cloud backup and file exports';
}

/** A deficit, in tens, that keeps the target at or above the floor; rounding can allow 10 more. Null when none does. */
export function deficitClearingFloor(tdee: number): number | null {
  const room = Math.floor((tdee - CALORIE_FLOOR) / 10) * 10;
  return room >= 0 ? room : null;
}
