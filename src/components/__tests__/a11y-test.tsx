import { render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { LiftExercise } from '@/components/lift-exercise';
import { LoadFailure } from '@/components/load-failure';
import { StatusText } from '@/components/status-text';
import { ThemedText } from '@/components/themed-text';

/** What VoiceOver is told, and what a finger can hit (audit 2027-01-01 #8, #10, #12, #13). */

const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
beforeEach(() => announce.mockClear());

describe('results and errors are spoken', () => {
  it('says a status text when it appears and when it changes, once each', async () => {
    const view = await render(<StatusText>Reading…</StatusText>);
    await view.rerender(<StatusText>Reading…</StatusText>);
    await view.rerender(<StatusText>Steps 900</StatusText>);

    expect(announce.mock.calls).toEqual([['Reading…'], ['Steps 900']]);
  });

  it('says Saved when a button turns to it, and no other label', async () => {
    const view = await render(<Button label="Save" onPress={() => {}} />);
    expect(announce).not.toHaveBeenCalled();

    await view.rerender(<Button label="Saved" onPress={() => {}} />);

    expect(announce.mock.calls).toEqual([['Saved']]);
  });

  it('says what could not be loaded', async () => {
    await render(<LoadFailure what="this day" onRetry={() => {}} />);

    expect(announce).toHaveBeenCalledWith("Couldn't load this day");
  });
});

describe('headings', () => {
  it.each(['title', 'sectionTitle'] as const)('marks a %s as a header', async (type) => {
    await render(<ThemedText type={type}>Water</ThemedText>);

    expect(screen.getByRole('header', { name: 'Water' })).toBeTruthy();
  });

  it('leaves ordinary text alone, and a title that asks for another role', async () => {
    await render(
      <>
        <ThemedText>Body</ThemedText>
        <ThemedText type="sectionTitle" accessibilityRole="none">
          Field
        </ThemedText>
      </>
    );

    expect(screen.queryByRole('header')).toBeNull();
  });
});

describe('an exercise on Lifting', () => {
  const exercise = (swapOpen: boolean) => (
    <LiftExercise
      exercise={{ name: 'Goblet Squat', targetSets: 3, targetReps: '8' }}
      input={undefined}
      previous={null}
      isDeload={false}
      disabled={false}
      equipment={[]}
      swapOpen={swapOpen}
      onToggleSwap={() => {}}
      onSwap={() => {}}
      onChange={() => {}}
      onOpen={() => {}}
    />
  );

  it('names the open swap button for what it does, which is cancel', async () => {
    await render(exercise(true));

    expect(screen.getByLabelText('Cancel swapping Goblet Squat')).toBeTruthy();
    expect(screen.queryByLabelText('Swap Goblet Squat for something else')).toBeNull();
  });

  it('gives the exercise name a 44pt target', async () => {
    await render(exercise(false));

    const link = screen.getByLabelText('Goblet Squat, how to do it');
    expect(StyleSheet.flatten(link.props.style).minHeight).toBe(44);
  });
});
