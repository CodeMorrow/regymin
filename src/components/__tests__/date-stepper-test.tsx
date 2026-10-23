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
