import { linkedDay } from '@/lib/linked-day';

describe('linkedDay', () => {
  it('returns a real day as it was written', () => {
    expect(linkedDay('2026-08-12')).toBe('2026-08-12');
    expect(linkedDay('2028-02-29')).toBe('2028-02-29');
  });

  it('refuses a year-zero date, but accepts any day a phone clock can actually produce', () => {
    // A clock reset to 1970 (a dead battery) logs 1970-01-01, or 1969-12-31 west of Greenwich. The app
    // wrote that row, so a link to it and a restore of it must work.
    expect(linkedDay('0000-01-01')).toBeNull();
    expect(linkedDay('1899-12-31')).toBeNull();
    expect(linkedDay('1900-01-01')).toBe('1900-01-01');
    expect(linkedDay('1969-12-31')).toBe('1969-12-31');
    expect(linkedDay('1970-01-01')).toBe('1970-01-01');
  });

  it('accepts a day after today, since a stored day can be ahead in another timezone', () => {
    expect(linkedDay('2099-01-01')).toBe('2099-01-01');
  });

  it.each([
    ['not a date', 'banana'],
    ['a day that does not exist', '2026-02-30'],
    ['a leap day in a year that has none', '2027-02-29'],
    ['the wrong shape', '8/12/2026'],
    ['no dashes', '20260812'],
    ['a time on the end', '2026-08-12T10:00:00'],
    ['a formula', '=HYPERLINK("x")'],
    ['empty', ''],
  ])('refuses %s', (_name, link) => {
    expect(linkedDay(link)).toBeNull();
  });

  it.each([[undefined], [null], [20260812], [['2026-08-12']], [{}]])('refuses %j, which is not a string', (value) => {
    // A repeated query parameter arrives as an array whatever the hook's type says.
    expect(linkedDay(value)).toBeNull();
  });
});
