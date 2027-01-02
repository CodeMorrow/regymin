/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://reactnativeunistyles.vercel.app), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';

/**
 * Palette derived from the app icon: `accent` is the teal sampled straight off the mark
 * (#0FD1D0), and the card surface is the icon's own charcoal-slate backdrop, so the app
 * and its home-screen icon read as one thing.
 *
 * The app is pinned to dark via `userInterfaceStyle: "dark"` in app.json, so `light` is
 * not rendered today. It is kept complete and coherent rather than deleted so flipping
 * back to "automatic" is a one-line change -- but note the accent differs there on
 * purpose: #0FD1D0 on white is ~1.9:1, unreadable, so light mode uses a deepened teal.
 */
export const Colors = {
  light: {
    text: '#0B0F12',
    background: '#ffffff',
    backgroundElement: '#F1F4F5',
    backgroundSelected: '#E2E7E9',
    textSecondary: '#56616B',
    // Lighter than textSecondary, for placeholders only. Sharing textSecondary made a
    // placeholder in a large bold input (e.g. reps "8,8,7,6") read as real entered data.
    // Dark enough to clear 4.5:1 on the card surface -- placeholders are text, so 1.4.3
    // applies to them like anything else.
    textMuted: '#646D75',
    // Boundary for interactive surfaces (input fields, chart axis rules). Meets 3:1
    // against both the page background and the card fill, per WCAG 1.4.11.
    border: '#767F88',
    // Deepened further than a "readable on white" eyeball would suggest: it has to clear
    // 4.5:1 twice over -- as link text on the card, and as a button fill under white text.
    accent: '#077271',
    accentText: '#ffffff',
    danger: '#C62B2E',
    // Goal progress and finished work; teal stays for actions and your own data line.
    goal: '#8A5300',
  },
  dark: {
    text: '#ffffff',
    background: '#000000',
    // Charcoal slate, sampled from the icon's backdrop. Slightly lifted off pure black so
    // cards read as surfaces rather than dissolving into the background.
    backgroundElement: '#141B21',
    backgroundSelected: '#1E272E',
    textSecondary: '#9AA7B1',
    // 4.55:1 on the card surface. Still dimmer than textSecondary (7.06:1), so a
    // placeholder stays visibly a placeholder rather than reading as entered data.
    textMuted: '#788490',
    // One token for input boundaries and chart axis rules: 3.65:1 against the black
    // background and 3.02:1 against the card, so it satisfies 1.4.11 on both edges.
    border: '#50697B',
    accent: '#0FD1D0',
    // Near-black rather than pure black: still ~11:1 on the accent, but carries a hint of
    // the brand rather than reading as a flat cut-out.
    accentText: '#00201F',
    danger: '#FF6B6E',
    goal: '#FFB454',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

/** The native splash background. Must stay in sync with the expo-splash-screen plugin's
 *  `backgroundColor` in app.json -- the JS launch overlay paints the same colour so the
 *  handoff between them is invisible rather than a flash. */
export const SPLASH_BACKGROUND = '#162126';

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

/** How far Dynamic Type may grow text. The layouts break past about this. */
export const MAX_FONT_SCALE = 1.4;
