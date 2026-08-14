import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';

interface ScreenProps {
  children: ReactNode;
  /** Pinned above the scrolling area (tab pickers, date steppers) so it stays put. */
  header?: ReactNode;
  /** Set false on a screen that sits under a native navigation header. The header already
   *  consumes the top inset, so applying it again leaves a band of dead space above the
   *  first card. */
  topInset?: boolean;
  /** Pinned below the scrolling area -- use for a primary action like Save. */
  footer?: ReactNode;
  /** Set false for a screen that manages its own scrolling (e.g. a FlatList). */
  scroll?: boolean;
  /** Lifts content above the keyboard. On for anything with a text field. */
  avoidKeyboard?: boolean;
}

/**
 * The single layout primitive every screen sits on: safe-area insets, a content column
 * capped at `MaxContentWidth` and centred on wide displays, keyboard avoidance, and bottom
 * padding clearing the floating tab bar.
 *
 * It exists because getting this right by hand on each screen went wrong the same way every
 * time. The trap: a parent with `alignItems: 'center'` makes a child ScrollView size to its
 * *content* on the cross axis instead of stretching to the parent. `width: '100%'` on the
 * content container then resolves against that content-driven width rather than the viewport,
 * so wide content silently pushes the whole column past the screen edge -- and `maxWidth`
 * never clamps it, because the ScrollView itself was never constrained to the screen.
 *
 * The fix, applied once here: the scroller always stretches full-width, and the max-width
 * cap plus centring live on the inner column via `alignSelf`, never on the scroller.
 */
export function Screen({ children, header, footer, scroll = true, avoidKeyboard = false, topInset = true }: ScreenProps) {
  // The keyboard covers the floating tab bar completely, so the gap reserved for it becomes
  // a band of dead space between the content and the keys -- on top of the padding
  // KeyboardAvoidingView is already adding. Only consulted when this screen actually avoids
  // the keyboard; elsewhere the tab bar stays visible and the inset is still needed.
  const keyboardVisible = useKeyboardVisible() && avoidKeyboard;

  const body = scroll ? (
    <ScrollView
      style={styles.scroller}
      // With a pinned footer, the footer already reserves the tab-bar gap -- adding it here
      // too would leave a dead band of empty scroll below the last card.
      contentContainerStyle={[
        styles.scrollContent,
        footer || keyboardVisible ? styles.scrollContentWithFooter : styles.scrollContentTail,
      ]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}>
      <View style={styles.column}>{children}</View>
    </ScrollView>
  ) : (
    <View style={styles.staticBody}>{children}</View>
  );

  const content = (
    <SafeAreaView style={styles.safeArea} edges={topInset ? ['top', 'left', 'right'] : ['left', 'right']}>
      {header ? (
        <View style={styles.bar}>
          <View style={styles.column}>{header}</View>
        </View>
      ) : null}
      {body}
      {footer ? (
        <View style={[styles.bar, keyboardVisible ? styles.footerBarKeyboard : styles.footerBar]}>
          <View style={styles.column}>{footer}</View>
        </View>
      ) : null}
    </SafeAreaView>
  );

  return (
    <ThemedView style={styles.container}>
      {avoidKeyboard ? (
        <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {content}
        </KeyboardAvoidingView>
      ) : (
        content
      )}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  // No alignItems here on purpose -- children must stretch to the full width. Centring the
  // content column is the inner column's job, via alignSelf.
  safeArea: { flex: 1 },
  scroller: { flex: 1, width: '100%' },
  scrollContent: {
    paddingTop: Spacing.three,
  },
  scrollContentTail: { paddingBottom: BottomTabInset + Spacing.four },
  scrollContentWithFooter: { paddingBottom: Spacing.four },
  staticBody: { flex: 1, width: '100%' },
  /** The readable column: full width on a phone, capped and centred on a tablet/web. */
  column: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    gap: Spacing.three,
  },
  bar: {
    width: '100%',
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
  },
  footerBar: {
    paddingBottom: BottomTabInset + Spacing.two,
  },
  /** Same bar with the tab-bar gap removed, for when the keyboard is covering it. */
  footerBarKeyboard: {
    paddingBottom: Spacing.two,
  },
});
