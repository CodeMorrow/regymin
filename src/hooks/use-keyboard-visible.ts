import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Whether the software keyboard is currently on screen.
 *
 * Used by `Screen` to drop the padding it reserves for the floating tab bar: the keyboard
 * covers the tab bar completely, so continuing to hold a gap for it leaves a band of dead
 * space between the content and the keys.
 *
 * iOS gets the `Will` events so the layout changes with the keyboard animation rather than
 * a frame after it; Android only fires the `Did` pair.
 */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () =>
      setVisible(true)
    );
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setVisible(false)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return visible;
}
