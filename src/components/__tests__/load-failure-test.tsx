import { fireEvent, render, screen } from '@testing-library/react-native';

import { LoadFailure } from '@/components/load-failure';

/**
 * What the screens show in place of data they could not read.
 *
 * The wording is the part worth pinning: on a form it has to say that saving is paused, so a
 * disabled Save button is explained rather than mysterious; on a read-only screen it must not
 * mention saving at all.
 */

describe('LoadFailure', () => {
  it('names what could not be loaded', async () => {
    await render(<LoadFailure what="this day" onRetry={() => {}} />);

    expect(screen.getByText("Couldn't load this day")).toBeTruthy();
  });

  it('says saving is paused, by default, because a form is what usually fails', async () => {
    await render(<LoadFailure what="your settings" onRetry={() => {}} />);

    expect(screen.getByText(/saving is paused until it loads/)).toBeTruthy();
    expect(screen.queryByText('Nothing was changed.')).toBeNull();
  });

  it('says nothing was changed, and nothing about saving, on a read-only screen', async () => {
    await render(<LoadFailure what="your history" savingPaused={false} onRetry={() => {}} />);

    expect(screen.getByText('Nothing was changed.')).toBeTruthy();
    expect(screen.queryByText(/saving is paused/)).toBeNull();
  });

  it('offers Try again, which calls back once per press', async () => {
    const onRetry = jest.fn();
    await render(<LoadFailure what="this day" onRetry={onRetry} />);

    await fireEvent.press(screen.getByLabelText('Try again'));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
