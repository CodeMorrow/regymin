import { Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet } from 'react-native';

import { Card } from '@/components/card';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { finisherByName, finisherDurationSec, type FinisherStep } from '@/constants/finishers';
import { formatDuration } from '@/lib/calculations';

/**
 * One finisher circuit, written out in full.
 *
 * Where the wheel sends you when it lands, and reachable again from history. A list rather
 * than a running timer: the timer is worth building, but a circuit you can read and follow
 * off your own clock is useful today, and shipping the list first means the timer can be
 * designed against something real.
 *
 * The name arrives as a query parameter for the same reason the exercise screen does it --
 * consistency, and nothing stops a future circuit name containing a slash.
 */
export default function FinisherScreen() {
  const { name } = useLocalSearchParams<{ name?: string }>();
  const circuitName = name ?? '';
  const circuit = finisherByName(circuitName);

  if (!circuit) {
    // Reachable from history, which can hold a circuit name from a build that has since
    // renamed or dropped it.
    return (
      <Screen topInset={false}>
        <Stack.Screen options={{ title: circuitName || 'Finisher' }} />
        <Card style={styles.card}>
          <ThemedText themeColor="textSecondary">
            This finisher is not in the current set, so there is nothing to show for it.
          </ThemedText>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen topInset={false}>
      <Stack.Screen options={{ title: circuit.name }} />

      <ThemedText type="subtitle">{circuit.blurb}</ThemedText>

      <Card style={styles.card}>
        <ThemedView style={styles.statRow}>
          <Stat label="Time" value={formatDuration(finisherDurationSec(circuit))} />
          <Stat label="Rounds" value={String(circuit.rounds)} />
          <Stat label="Moves" value={String(circuit.steps.length)} />
        </ThemedView>
        <ThemedText type="small" themeColor="textMuted">
          No equipment. No rest between moves — rest between rounds if you need it.
        </ThemedText>
      </Card>

      <Card style={styles.card}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          {circuit.rounds > 1 ? `The circuit · ${circuit.rounds}×` : 'The circuit'}
        </ThemedText>
        {circuit.steps.map((step, index) => (
          <ThemedView key={step.movement} style={styles.stepRow}>
            {/* Numbered because the order is the circuit -- these are meant to be done in
                sequence, not picked from. */}
            <ThemedText type="small" themeColor="textMuted" style={styles.stepIndex}>
              {index + 1}
            </ThemedText>
            <ThemedText style={styles.stepName}>{step.movement}</ThemedText>
            <ThemedText type="defaultBold" themeColor="accent">
              {describeStep(step)}
            </ThemedText>
          </ThemedView>
        ))}
      </Card>
    </Screen>
  );
}

/** "45s", or "30s /side" -- the qualifier matters, because 30 seconds a side is a minute
 *  of work and reading it as 30 total would halve the circuit. */
function describeStep(step: FinisherStep): string {
  return step.perSide ? `${step.seconds}s /side` : `${step.seconds}s`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.stat}>
      <ThemedText type="defaultBold">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  statRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Transparent so the Card surface shows through, and minWidth 0 so three across still
  // fit on a narrow phone.
  stat: { flex: 1, minWidth: 0, backgroundColor: 'transparent' },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  stepIndex: { width: 16 },
  stepName: { flex: 1 },
});
