import { fireEvent, render, screen } from '@testing-library/react-native';
import { addDays } from 'date-fns';

import { DateStepper } from '@/components/date-stepper';
import { toDateKey } from '@/lib/calculations';

/**
 * The control that steps a screen between days.
 *
 * What matters is where it stops: the day after today is not a day to log, so "Next day" ends at
 * today -- and a screen opened on a day already past today (a stored row dated in another
 * timezone, reached from History) must not be able to wander further on.
 */

const from = (offset: number) => toDateKey(addDays(new Date(), offset));

async function renderStepper(date: string, extra: { disabled?: boolean } = {}) {
  const onChange = jest.fn();
  await render(<DateStepper date={date} onChange={onChange} {...extra} />);
  return onChange;
}

describe('the date stepper stops at the earliest day the app takes', () => {
  // The restore refuses a day before 1900 and so does a link, so stepping back into one would write
  // a row the app itself then could not take back.
  it('has nowhere further back to go from the earliest day, and says so', async () => {
    const onChange = await renderStepper('1900-01-01');

    expect(screen.getByLabelText('Previous day').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Previous day'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still steps back onto the earliest day from the day after it', async () => {
    const onChange = await renderStepper('1900-01-02');

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(onChange).toHaveBeenCalledWith('1900-01-01');
  });
});

describe('the date stepper', () => {
  it('steps back one day, from today and from anywhere', async () => {
    const onChange = await renderStepper(from(0));

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(onChange).toHaveBeenCalledWith(from(-1));
  });

  it('steps forward one day from a past day', async () => {
    const onChange = await renderStepper(from(-3));

    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(onChange).toHaveBeenCalledWith(from(-2));
  });

  it('can step forward onto today', async () => {
    const onChange = await renderStepper(from(-1));

    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(onChange).toHaveBeenCalledWith(from(0));
  });

  it('does not step past today', async () => {
    const onChange = await renderStepper(from(0));

    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Next day').props.accessibilityState?.disabled).toBe(true);
  });

  it('does not step forward from a day that is already past today either', async () => {
    // A stored day dated ahead of local today, opened from History. Stepping on from it would
    // lead further into days that cannot have happened.
    const onChange = await renderStepper(from(2));

    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Next day').props.accessibilityState?.disabled).toBe(true);
  });

  it('can still step back from a day past today, toward the present', async () => {
    const onChange = await renderStepper(from(2));

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(onChange).toHaveBeenCalledWith(from(1));
  });

  it('calls today "Today"', async () => {
    await renderStepper(from(0));
    expect(screen.getByText('Today')).toBeTruthy();
  });

  it('does not call a day past today "Today"', async () => {
    await renderStepper(from(2));
    expect(screen.queryByText('Today')).toBeNull();
  });

  it('disables both arrows when told to', async () => {
    const onChange = await renderStepper(from(-3), { disabled: true });

    await fireEvent.press(screen.getByLabelText('Previous day'));
    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the date stepper in a timezone that skipped a day', () => {
  // Samoa (Pacific/Apia) went from 29 December 2011 to 31 December, and Kiritimati from 30 December 1994 to
  // 1 January 1995. Midnight of the skipped day does not exist there, so adding days with local clock time
  // landed back on the day it started from and the stepper stuck. CI also runs this file with TZ set to each.
  it.each([
    ['2011-12-31', '2011-12-30'],
    ['2011-12-30', '2011-12-29'],
    ['1995-01-01', '1994-12-31'],
    ['1994-12-31', '1994-12-30'],
  ])('steps back from %s to %s', async (date, expected) => {
    const onChange = await renderStepper(date);

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(onChange).toHaveBeenCalledWith(expected);
  });

  it.each([
    ['2011-12-29', '2011-12-30'],
    ['1994-12-30', '1994-12-31'],
  ])('steps forward from %s to %s', async (date, expected) => {
    const onChange = await renderStepper(date);

    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(onChange).toHaveBeenCalledWith(expected);
  });

  it('labels a day by its own date, not by the next day that does exist', async () => {
    await renderStepper('2011-12-30');

    expect(screen.getByText('Fri, Dec 30')).toBeTruthy();
  });

  it('labels the day Kiritimati skipped by its own date too', async () => {
    await renderStepper('1994-12-31');

    expect(screen.getByText('Sat, Dec 31')).toBeTruthy();
  });
});
