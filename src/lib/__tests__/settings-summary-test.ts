import type { Settings } from '@/db/schema';
import { backupSummary, bodySummary, deficitClearingFloor, reminderSummary } from '@/lib/settings-summary';

const settings = (patch: Partial<Settings>) => ({ goalWeight: null, deficitTarget: null, ...patch }) as Settings;

describe('the Settings menu summaries', () => {
  it('names the knob by its sign, and says when there is no goal rather than inventing one', () => {
    expect(bodySummary(settings({}))).toBe('No goal weight, deficit 500');
    expect(bodySummary(settings({ goalWeight: 195, deficitTarget: 0 }))).toBe('Goal 195 lb, maintaining');
    expect(bodySummary(settings({ goalWeight: 195, deficitTarget: -300 }))).toBe('Goal 195 lb, surplus 300');
  });

  it('lists the reminders that are on', () => {
    expect(reminderSummary(settings({ dailyReminderMin: null, weeklyReminderMin: null }))).toBe('Off');
    expect(reminderSummary(settings({ dailyReminderMin: 20 * 60, weeklyReminderMin: null }))).toMatch(/^Log today 8:00/);
  });

  it('names water reminders among them', () => {
    expect(reminderSummary(settings({ dailyReminderMin: null, weeklyReminderMin: null, waterReminders: true, waterGoalOz: 90, healthSyncEnabled: true }))).toBe('Water 90 oz');
    // None are scheduled without Health, so none are listed.
    expect(reminderSummary(settings({ dailyReminderMin: null, weeklyReminderMin: null, waterReminders: true, waterGoalOz: 90, healthSyncEnabled: false }))).toBe('Off');
    expect(reminderSummary(settings({ dailyReminderMin: null, weeklyReminderMin: null, waterReminders: false, waterGoalOz: 90 }))).toBe('Off');
  });

  // Just after and just before local midnight: the UTC date differs on one side of UTC or the other.
  it('dates the last backup by the local day, and names the screen when there is none', () => {
    for (const at of [new Date(2026, 11, 17, 0, 30), new Date(2026, 11, 17, 23, 30)]) {
      expect(backupSummary(at.toISOString())).toBe('Last cloud backup Dec 17');
    }
    expect(backupSummary(null)).toBe('Cloud backup and file exports');
  });
});

it('names no deficit when even maintenance is under the floor', () => {
  expect(deficitClearingFloor(2200)).toBe(0);
  expect(deficitClearingFloor(2199)).toBeNull();
});
