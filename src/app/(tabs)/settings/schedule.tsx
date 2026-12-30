import { useCallback, useState } from 'react';
import { StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Field } from '@/components/field';
import { LoadFailure } from '@/components/load-failure';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { WeekdayPicker } from '@/components/weekday-picker';
import { Spacing } from '@/constants/theme';
import type { Settings } from '@/db/schema';
import { useSaveSettings, useSettings } from '@/hooks/use-settings';
import { DEFAULT_TRAINING_DAYS, describeSchedule } from '@/lib/calculations';

export default function ScheduleScreen() {
  const [trainingDays, setTrainingDays] = useState<number[]>(DEFAULT_TRAINING_DAYS);
  // Separate from trainingDays on purpose: the lifting programs deal themselves across the
  // training days and cycle, so folding runs in would mean running on a different weekday
  // every week. Empty is a real answer -- you may not run at all.
  const [runDays, setRunDays] = useState<number[]>([]);
  /** When and where you train, in your own words. Free text on purpose: "after work" is a
   *  real answer, and a clock time would turn a plan you can keep into an appointment you
   *  can miss. */
  const [trainingTime, setTrainingTime] = useState('');
  const [trainingPlace, setTrainingPlace] = useState('');
  const apply = useCallback((s: Settings) => {
    setTrainingDays(s.trainingDays);
    setRunDays(s.runDays);
    setTrainingTime(s.trainingTime ?? '');
    setTrainingPlace(s.trainingPlace ?? '');
  }, []);
  const form = useSettings(apply);
  const { isBusy, save, label } = useSaveSettings(form);
  const isLoading = form.isLoading;
  /** Marks the form unsaved, so coming back to the tab does not put the stored value over it. */
  const typed =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      form.edited();
      set(value);
    };

  return (
    <Screen avoidKeyboard topInset={false}>
      {form.loadFailed ? <LoadFailure what="your settings" onRetry={form.retry} /> : null}

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Training days
        </ThemedText>
        <WeekdayPicker value={trainingDays} onChange={typed(setTrainingDays)} disabled={isBusy || isLoading} />
        <ThemedText type="small" themeColor="textSecondary">
          {describeSchedule(trainingDays)}
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          A plan, not a rule. Train on a day you did not pick and it still counts toward the
          week — this only decides what the app suggests. Save to apply.
        </ThemedText>

        {/* When and where, which the app has always known the days of and never asked the
            rest. Deciding both in advance is among the cheapest things in the behavioural
            literature, and it is two fields. */}
        <ThemedView style={styles.intentionRow}>
          <ThemedView style={styles.intentionCell}>
            <Field
              label="When"
              value={trainingTime}
              onChangeText={typed(setTrainingTime)}
              placeholder="6pm"
              hint="Whatever you would actually say"
              editable={!isBusy && !isLoading}
            />
          </ThemedView>
          <ThemedView style={styles.intentionCell}>
            <Field
              label="Where"
              value={trainingPlace}
              onChangeText={typed(setTrainingPlace)}
              placeholder="the garage"
              editable={!isBusy && !isLoading}
            />
          </ThemedView>
        </ThemedView>
      </Card>

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Run days
        </ThemedText>
        {/* Kept apart from the training days rather than folded in. The lifting programs
            deal themselves across the training days and cycle, so a run in that rotation
            would land on a different weekday every week. Empty is allowed here. */}
        <WeekdayPicker value={runDays} onChange={typed(setRunDays)} disabled={isBusy || isLoading} allowEmpty />
        <ThemedText type="small" themeColor="textSecondary">
          {runDays.length === 0
            ? 'No runs scheduled.'
            : `${runDays.length} run${runDays.length === 1 ? '' : 's'} a week, on top of your lifting days.`}
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          A run counts as a session, so these add to the week&apos;s total. Pick none if you do
          not run — nothing else changes.
        </ThemedText>
      </Card>

      <Button
        label={label}
        onPress={() =>
          save({
            trainingDays,
            runDays,
            trainingTime: trainingTime.trim() || null,
            trainingPlace: trainingPlace.trim() || null,
          })
        }
        disabled={isBusy || isLoading}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  splitCard: { gap: Spacing.two },
  intentionRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // minWidth:0 so a long place name wraps inside its half rather than widening the row.
  intentionCell: { flex: 1, minWidth: 0, backgroundColor: 'transparent' },
});
