import { StyleSheet } from 'react-native';

import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

interface PlanCardProps {
  headline: string;
  rationale: string;
  /** What to do about it, one line each. Omitted where the rationale is the whole message. */
  changes?: readonly string[];
  /** `warning` for something to act on, `plan` for something the app is telling you to do. */
  tone?: 'plan' | 'warning';
}

/**
 * A headline, a reason, and optionally what to change.
 *
 * The deload card was written out twice -- once on the dashboard and once on the Lifting
 * screen -- and the strength signal is the same shape again. The copy always lived in one
 * place; the markup did not, so the next change to it had two homes and would have found
 * one.
 */
export function PlanCard({ headline, rationale, changes, tone = 'plan' }: PlanCardProps) {
  return (
    <Card style={styles.card}>
      <ThemedText type="defaultBold" themeColor={tone === 'warning' ? 'danger' : 'accent'}>
        {headline}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {rationale}
      </ThemedText>
      {changes?.map((change) => (
        <ThemedText key={change} type="small" themeColor="textSecondary">
          · {change}
        </ThemedText>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.one },
});
