import { linkedDay } from '@/lib/linked-day';

describe('linkedDay', () => {
  it('returns a real day as it was written', () => {
    expect(linkedDay('2026-08-12')).toBe('2026-08-12');
    expect(linkedDay('2028-02-29')).toBe('2028-02-29');
  });

  it('refuses a day before the app existed, so 0000-01-01 is not a date', () => {
    expect(linkedDay('0000-01-01')).toBeNull();
    expect(linkedDay('1999-12-31')).toBeNull();
    expect(linkedDay('2000-01-01')).toBe('2000-01-01');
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
