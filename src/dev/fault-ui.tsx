import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import {
  FAULTS,
  clearFaults,
  setFault,
  useFaults,
  type FaultInfo,
  type FaultMode,
} from '@/dev/faults';
import { useTheme } from '@/hooks/use-theme';

/**
 * The screens for failing things on purpose. See `faults.ts` for what exists and when.
 */

const MODE_LABELS = ['Off', 'Once', 'On'] as const;
type ModeLabel = (typeof MODE_LABELS)[number];

const labelFor = (mode: FaultMode): ModeLabel => (mode === 'on' ? 'On' : mode === 'once' ? 'Once' : 'Off');
const modeFor = (label: ModeLabel): FaultMode => (label === 'On' ? 'on' : label === 'Once' ? 'once' : 'off');

const GROUPS = [...new Set(FAULTS.map((fault) => fault.group))];

/** The card at the bottom of Settings. */
export function FaultMenu() {
  const faults = useFaults();
  const active = FAULTS.filter((fault) => faults[fault.kind] !== 'off').length;

  return (
    <Card style={styles.card}>
      <ThemedText type="sectionTitle" themeColor="textSecondary">
        DEVELOPER · FAULT INJECTION
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Make things fail on purpose to see the error states. “Once” fires on the next attempt;
        “On” keeps failing until you turn it off. Faults reset when the app restarts.
      </ThemedText>

      <ThemedView style={styles.summaryRow}>
        <ThemedText type="defaultBold" themeColor={active > 0 ? 'danger' : 'textSecondary'}>
          {active === 0 ? 'No faults active' : `${active} ${active === 1 ? 'fault' : 'faults'} active`}
        </ThemedText>
        <Button label="Clear all faults" variant="secondary" onPress={clearFaults} />
      </ThemedView>

      {GROUPS.map((group) => (
        <ThemedView key={group} style={styles.group}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            {group.toUpperCase()}
          </ThemedText>
          {FAULTS.filter((fault) => fault.group === group).map((fault) => (
            <FaultRow key={fault.kind} fault={fault} mode={faults[fault.kind]} />
          ))}
        </ThemedView>
      ))}
    </Card>
  );
}

function FaultRow({ fault, mode }: { fault: FaultInfo; mode: FaultMode }) {
  return (
    <ThemedView style={styles.row}>
      <ThemedText type="defaultBold">{fault.label}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {fault.expect}
      </ThemedText>
      <SegmentedControl
        options={MODE_LABELS}
        value={labelFor(mode)}
        onChange={(next) => setFault(fault.kind, modeFor(next))}
        accessibilityLabelFor={(option) => `${fault.label}: ${option}`}
      />
    </ThemedView>
  );
}

/**
 * A strip across the top, shown only while something is armed.
 *
 * A fault outlives the screen that set it, and an app that fails every save for no visible
 * reason looks broken, not tested. This is what stops you from forgetting. It takes no
 * touches, so it never gets between you and the screen beneath it.
 */
export function FaultBanner() {
  const faults = useFaults();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const active = FAULTS.filter((fault) => faults[fault.kind] !== 'off');
  if (active.length === 0) return null;

  return (
    <ThemedView
      testID="fault-banner"
      pointerEvents="none"
      type="backgroundElement"
      style={StyleSheet.flatten([styles.banner, { top: insets.top + 4, borderColor: theme.danger }])}>
      <ThemedText type="smallBold" themeColor="danger">
        Fault injection on: {active.map((fault) => fault.label).join(', ')}
      </ThemedText>
    </ThemedView>
  );
}

/**
 * Throws from inside the tree when the crash fault is armed, so the app's error boundary is
 * reached the way a real render error would reach it.
 *
 * It disarms itself as it throws. Left armed, Try Again would remount it and crash straight
 * back, and with the app down there would be no menu left to turn it off. The disarm is
 * deferred to a microtask because React renders a failed component a second time before
 * giving up on it: disarming inline would let that retry succeed and swallow the crash.
 */
export function FaultCrash() {
  const faults = useFaults();
  if (faults['render-crash'] !== 'off') {
    queueMicrotask(() => setFault('render-crash', 'off'));
    throw new Error('Injected fault: render crash');
  }
  return null;
}

const styles = StyleSheet.create({
  card: { gap: Spacing.three },
  summaryRow: { gap: Spacing.two, backgroundColor: 'transparent' },
  group: { gap: Spacing.three, backgroundColor: 'transparent' },
  row: { gap: Spacing.one, backgroundColor: 'transparent' },
  banner: {
    position: 'absolute',
    left: Spacing.three,
    right: Spacing.three,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
    borderRadius: Spacing.two,
    borderWidth: 1,
    zIndex: 1000,
  },
});
