/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://reactnativeunistyles.vercel.app), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';

export const Colors = {
  light: {
    text: '#000000',
    background: '#ffffff',
    backgroundElement: '#F0F0F3',
    backgroundSelected: '#E0E1E6',
    textSecondary: '#60646C',
    // Lighter than textSecondary, for placeholders only. Sharing textSecondary made a
    // placeholder in a large bold input (e.g. reps "8,8,7,6") read as real entered data.
    textMuted: '#A2A8B0',
    accent: '#208AEF',
    accentText: '#ffffff',
    danger: '#D13438',
  },
  dark: {
    text: '#ffffff',
    background: '#000000',
    backgroundElement: '#212225',
    backgroundSelected: '#2E3135',
    textSecondary: '#B0B4BA',
    textMuted: '#63686F',
    accent: '#4FA8FF',
    accentText: '#000000',
    danger: '#FF6B6E',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

/** Vertical space the floating tab bar occupies, measured from the bottom of the screen
 *  including its outer margin. Content that must stay clear of it (scroll tails, pinned
 *  footers) pads by this. Measured against the iOS 26 floating tab bar, which sits well
 *  above the screen edge -- the old value of 50 left a pinned Save button half-covered. */
export const BottomTabInset = Platform.select({ ios: 96, android: 88 }) ?? 0;
export const MaxContentWidth = 800;
