import type { Settings } from '@/db/schema';
import { bodySummary, deficitClearingFloor, reminderSummary } from '@/lib/settings-summary';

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
});

it('names no deficit when even maintenance is under the floor', () => {
  expect(deficitClearingFloor(2200)).toBe(0);
  expect(deficitClearingFloor(2199)).toBeNull();
});
