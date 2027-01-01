import { useCallback, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  EQUIPMENT,
  PROGRAMS,
  VARIATIONS,
  describeEquipment,
  type Equipment,
  type ScheduledProgram,
  type Variation,
} from '@/constants/exercises';
import { Spacing } from '@/constants/theme';
import type { Settings } from '@/db/schema';
import { useSaveSettings, useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';

export default function ProgramScreen() {
  /** Kit you have access to. Filters what the app will offer when you swap an exercise. */
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  /** Which cut of each program you are on. Set here rather than only on the Lifting screen
   *  so all three are visible together -- that is what makes it a rotation rather than
   *  three independent switches. */
  const [variations, setVariations] = useState<Partial<Record<ScheduledProgram, Variation>>>({});
  const theme = useTheme();
  const apply = useCallback((s: Settings) => {
    setEquipment(s.equipment);
    setVariations(s.variations);
  }, []);
  const form = useSettings(apply);
  const { isBusy, save, label } = useSaveSettings(form);
  const isLoading = form.isLoading;

  return (
    <Screen topInset={false}>
      {form.loadFailed ? <LoadFailure what="your settings" onRetry={form.retry} /> : null}

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Program variation
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          Three cuts of each session. B is not harder than A — it is a different route through
          the same movements, so the fourth month does not look like the first.
        </ThemedText>
        {PROGRAMS.map((program) => (
          <ThemedView key={program} style={styles.variationRow}>
            <ThemedText style={styles.variationName}>{program}</ThemedText>
            <ThemedView style={styles.variationControl}>
              <SegmentedControl
                options={[...VARIATIONS]}
                value={variations[program] ?? 'A'}
                onChange={(v) => {
                  form.edited();
                  setVariations((prev) => ({ ...prev, [program]: v as Variation }));
                }}
                accessibilityLabelFor={(v) => `${program} variation ${v}`}
                disabled={isBusy || isLoading}
              />
            </ThemedView>
          </ThemedView>
        ))}
      </Card>

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Equipment
        </ThemedText>
        <ThemedView style={styles.equipmentRow}>
          {EQUIPMENT.map((kit) => {
            const selected = equipment.includes(kit);
            return (
              <Pressable
                key={kit}
                disabled={isBusy || isLoading}
                onPress={() => {
                  form.edited();
                  setEquipment((prev) => (selected ? prev.filter((k) => k !== kit) : [...prev, kit]));
                }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={kit}
                style={({ pressed }) => [
                  styles.equipmentChip,
                  {
                    backgroundColor: selected ? theme.accent : theme.backgroundElement,
                    borderColor: selected ? theme.accent : theme.border,
                  },
                  pressed && styles.pressedChip,
                ]}>
                <ThemedText type="small" themeColor={selected ? 'accentText' : 'text'}>
                  {kit}
                </ThemedText>
              </Pressable>
            );
          })}
        </ThemedView>
        <ThemedText type="small" themeColor="textSecondary">
          {describeEquipment(equipment)}
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          Only used when you swap an exercise — your programs are never filtered behind your
          back. Turning everything off leaves the bodyweight movements, which is the point.
        </ThemedText>
      </Card>

      <Button label={label} onPress={() => save({ equipment, variations })} disabled={isBusy || isLoading} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  splitCard: { gap: Spacing.two },
  variationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Fixed so the three controls line up under each other rather than stepping in and out
  // with the length of the program name.
  // Takes what the name leaves; without it the three segments size to their content and C runs off the card.
  variationControl: { flex: 1, minWidth: 0, backgroundColor: 'transparent' },
  variationName: { width: 92 },
  equipmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  equipmentChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.three,
    borderWidth: 1,
  },
  pressedChip: { opacity: 0.7 },
});
