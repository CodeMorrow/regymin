import { render, screen } from '@testing-library/react-native';
import { format, subDays } from 'date-fns';

import { WeightChart } from '@/components/weight-chart';
import { toDateKey } from '@/lib/calculations';
import { makeEntry } from '@/lib/__tests__/fixtures';

/**
 * The weight chart's footer, which names the first day of the window.
 *
 * Only the fallback is worth testing here: with no `asOfDate` the window ends today, and "today"
 * has to mean the same day to the label as it does to the line above it. The two disagreed when
 * the label took its date from UTC -- a day off for the few hours each day that the local date
 * and the UTC date differ, which is every evening behind UTC and every morning ahead of it.
 */

const WINDOW_DAYS = 7;

/** Instants chosen so the local date and the UTC date are different days: 8pm on the 14th in
 *  America/Los_Angeles, and 1am on the 15th in Asia/Tokyo. Each bites in any zone whose offset at
 *  that hour puts the two on different days, and in none whose offset is zero then -- UTC, and
 *  London in summer, cannot catch this. That is why CI also runs the suite in Tokyo and Los Angeles. */
const EVENINGS_BEHIND_UTC = '2026-08-15T03:00:00Z';
const MORNINGS_AHEAD_OF_UTC = '2026-08-14T16:00:00Z';

/** Only Date is faked -- fake timers would stall the async renders. */
function pinNow(instant: string) {
  jest.useFakeTimers({
    now: new Date(instant),
    doNotFake: [
      'nextTick',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
    ],
  });
}

afterEach(() => {
  jest.useRealTimers();
});

describe.each([
  ['an evening behind UTC', EVENINGS_BEHIND_UTC],
  ['a morning ahead of UTC', MORNINGS_AHEAD_OF_UTC],
])('the weight chart on %s', (_name, instant) => {
  it('starts its window the right number of days before the local today', async () => {
    pinNow(instant);
    const today = toDateKey(new Date());
    const entries = [makeEntry(today, { weight: 228 })];

    await render(<WeightChart entries={entries} firstEntryDate={today} windowDays={WINDOW_DAYS} />);

    // Worked out from the local date, which is the one the person is living in.
    expect(screen.getByText(format(subDays(new Date(), WINDOW_DAYS - 1), 'MMM d'))).toBeTruthy();
  });
});
