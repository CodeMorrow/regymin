import { formatDay } from '@/lib/dates';

describe('formatDay', () => {
  it('writes a short month and the day', () => {
    expect(formatDay('2026-08-03')).toBe('Aug 3');
  });

  it('can lead with the weekday', () => {
    expect(formatDay('2026-08-03', { weekday: true })).toBe('Mon, Aug 3');
  });

  it('can end with the year', () => {
    expect(formatDay('2026-08-03', { year: true })).toBe('Aug 3, 2026');
  });

  it('can have both', () => {
    expect(formatDay('2026-08-03', { weekday: true, year: true })).toBe('Mon, Aug 3, 2026');
  });

  it('does not pad the day', () => {
    expect(formatDay('2026-11-09')).toBe('Nov 9');
  });

  it('reads the ends of the year', () => {
    expect(formatDay('2026-01-01', { year: true })).toBe('Jan 1, 2026');
    expect(formatDay('2026-12-31', { year: true })).toBe('Dec 31, 2026');
  });

  it('names a day the local zone skipped as that day, not its neighbour', () => {
    // Samoa went from Dec 29 to Dec 31 in 2011: Dec 30 never happened on the clocks there,
    // and a label built from local midnight reads it as the 31st. The CI run under
    // Pacific/Apia is what makes this case bite.
    expect(formatDay('2011-12-30')).toBe('Dec 30');
    expect(formatDay('2011-12-30', { weekday: true })).toBe('Fri, Dec 30');
    // Kiritimati skipped 31 December 1994, which is what its CI run is for.
    expect(formatDay('1994-12-31')).toBe('Dec 31');
  });
});
