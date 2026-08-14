import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet, Switch } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { DateStepper } from '@/components/date-stepper';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import {
  EXERCISES_BY_PROGRAM,
  exerciseByName,
  loadLabel,
  loadPlaceholder,
  metricLabel,
  metricPlaceholder,
  type Metric,
  PROGRAMS,
  SELECTABLE_PROGRAMS,
  type ProgramName,
} from '@/constants/exercises';
import {
  deleteLiftEntry,
  getPreviousLiftEntry,
  listLiftEntriesForDate,
  serializeWrite,
  setFinisher,
  upsertLiftEntry,
} from '@/db/queries';
import type { LiftEntry } from '@/db/schema';
import { useAsyncAction } from '@/hooks/use-async-action';
import { useTheme } from '@/hooks/use-theme';
import { describeLiftSession } from '@/lib/lift-format';
import { drawWheel, finishersFor, type Finisher } from '@/constants/finishers';
import { FinisherWheel } from '@/components/finisher-wheel';
import { sessionProgress } from '@/lib/session';
import { DEFAULT_TRAINING_DAYS, parseNumberInput, programForDate, toDateKey } from '@/lib/calculations';

type ExerciseInputs = Record<string, { weight: string; reps: string; assisted: boolean }>;

function emptyInputsFor(program: ProgramName): ExerciseInputs {
  const inputs: ExerciseInputs = {};
  for (const ex of EXERCISES_BY_PROGRAM[program]) {
    inputs[ex.name] = { weight: '', reps: '', assisted: false };
  }
  return inputs;
}

export default function LiftingScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const theme = useTheme();
  const today = toDateKey(new Date());
  // Opens on whatever your schedule suggests for today, purely to save a tap. Every
  // program stays selectable on every date -- an unscheduled session is a normal thing to
  // log, not an error, so this only ever picks a starting point. The schedule is read
  // below and corrects this once settings load.
  const initialDay = programForDate(today, DEFAULT_TRAINING_DAYS) ?? PROGRAMS[0];
  const [dayType, setDayType] = useState<ProgramName>(initialDay);
  const [date, setDate] = useState(today);
  const [inputs, setInputs] = useState<ExerciseInputs>(emptyInputsFor(initialDay));
  /** Previous session per exercise, so you can see what to beat without leaving the screen. */
  const [previous, setPrevious] = useState<Record<string, LiftEntry | null>>({});
  const [saved, setSaved] = useState(false);
  const { isBusy: isSaving, run } = useAsyncAction();
  // Tracks whether `inputs` has caught up to the current date/dayType. Save must wait
  // for this -- otherwise a day-type switch followed immediately by Save reads `inputs`
  // still keyed by the *previous* day's exercise names, and inputs[ex.name] is undefined
  // for the new day's exercises.
  const [isLoading, setIsLoading] = useState(false);
  /** The wheel is revealed on demand rather than always shown: a finisher is optional, and
   *  a wheel sitting at the bottom of every session reads as something you owe. */
  const [wheel, setWheel] = useState<Finisher[] | null>(null);

  // Deliberately useEffect on date/dayType, NOT useFocusEffect: reloading the inputs every
  // time the screen regains focus would discard weights typed but not yet saved when you
  // tab away mid-workout. Lift entries are only edited here, so they cannot go stale behind
  // your back -- the freshness a focus reload would buy is worth less than the data it
  // would throw away.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      try {
        const existing = await listLiftEntriesForDate(db, date, dayType);
        if (cancelled) return;
        const base = emptyInputsFor(dayType);
        for (const entry of existing) {
          base[entry.exerciseName] = {
            // One field on screen: a numeric weight and a band label are the same input,
            // and which one it is comes from the exercise, not the stored row.
            weight: entry.weight?.toString() ?? entry.loadLabel ?? '',
            reps: entry.reps ?? '',
            assisted: entry.assisted,
          };
        }
        setInputs(base);
        setSaved(false);
      } catch (error) {
        console.error('Failed to load lifting entries:', error);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [date, dayType, db]);

  // The "Last:" line is read-only, so refreshing it on focus costs nothing and cannot
  // discard input. Fetched per exercise rather than in one query: each needs its own most
  // recent session, which may be a different date for each.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          const pairs = await Promise.all(
            EXERCISES_BY_PROGRAM[dayType].map(
              async (ex) => [ex.name, await getPreviousLiftEntry(db, ex.name, date)] as const
            )
          );
          if (!cancelled) setPrevious(Object.fromEntries(pairs));
        } catch (error) {
          console.error('Failed to load previous sessions:', error);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [db, date, dayType])
  );

  // Derived from what is on screen, so the action updates as you type rather than only
  // after a save. There is no stored "complete" flag to disagree with the sets.
  const progress = sessionProgress(
    dayType,
    Object.entries(inputs).map(([exerciseName, v]) => ({ exerciseName, reps: v.reps }))
  );

  const openWheel = () => {
    // Drawn once when the wheel opens rather than per spin, so pressing Spin again does
    // not quietly reshuffle the board you were looking at.
    setWheel(drawWheel(finishersFor(dayType)));
  };

  const handleLanded = (circuit: Finisher) => {
    // Written the moment it lands, not on a confirm: closing the app between the two would
    // otherwise lose the result of a spin you already saw.
    serializeWrite(() => setFinisher(db, date, circuit.name)).catch((error) =>
      console.error('Failed to record finisher:', error)
    );
    setWheel(null);
    router.push({ pathname: '/finisher', params: { name: circuit.name } });
  };

  const handleSave = () => {
    run(
      async () => {
        // withTransactionAsync (not withExclusiveTransactionAsync) works on web too;
        // its callback closures over `db` directly rather than a separate txn handle.
        // Wrapped in serializeWrite so another screen's write can't land inside this
        // open (non-exclusive) transaction and get rolled back with it.
        await serializeWrite(() =>
          db.withTransactionAsync(async () => {
            for (const ex of EXERCISES_BY_PROGRAM[dayType]) {
              const { weight, reps, assisted } = inputs[ex.name];
              if (!weight && !reps && !assisted) {
                await deleteLiftEntry(db, date, ex.name);
                continue;
              }
              const kind = exerciseByName(ex.name)?.load ?? 'lb';
              await upsertLiftEntry(db, {
                date,
                dayType,
                exerciseName: ex.name,
                // A band goes to the label column, never to the numeric one -- parsing
                // "Green" as a number would silently store null and lose it.
                weight: kind === 'band' ? null : parseNumberInput(weight),
                loadLabel: kind === 'band' ? weight || null : null,
                reps: reps || null,
                assisted,
              });
            }
          })
        );
        setSaved(true);
      },
      'Save failed',
      'Your lifting data could not be saved. Please try again.'
    );
  };

  return (
    <Screen
      avoidKeyboard
      header={
        <ThemedView style={styles.header}>
          {/* Date first: the floating settings button overlays the top-right corner, and
              the program names are long enough that the third chip lands underneath it. */}
          <DateStepper date={date} onChange={setDate} disabled={isSaving} />
          {/* Every program, including the extras -- they are pickable any day but never
              scheduled, so they appear here and never in programForDate. `wrap` because five
              chips do not fit one row on a phone. */}
          <SegmentedControl
            options={SELECTABLE_PROGRAMS}
            value={dayType}
            onChange={setDayType}
            wrap
            disabled={isSaving}
          />
        </ThemedView>
      }
      footer={
        <Button
          label={isSaving ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
          onPress={handleSave}
          disabled={isSaving || isLoading}
        />
      }>
      {EXERCISES_BY_PROGRAM[dayType].map((ex) => {
        const details = exerciseByName(ex.name);
        const metric = details?.metric ?? 'reps';
        const load = details?.load ?? 'lb';
        const loadHeading = loadLabel(load);
        return (
        <Card key={ex.name} style={styles.exerciseCard}>
          <ThemedView style={styles.exerciseHeading}>
            {/* Opens the detail screen rather than expanding in place -- a list you are
                working through mid-session should not reflow under your thumb. */}
            <Pressable
              onPress={() => router.push({ pathname: '/exercise', params: { name: ex.name } })}
              style={({ pressed }) => [styles.exerciseName, pressed && styles.pressed]}
              accessibilityRole="link"
              accessibilityLabel={`${ex.name}, how to do it`}>
              <ThemedText type="defaultBold" themeColor="accent">
                {ex.name}
              </ThemedText>
            </Pressable>
            <ThemedText type="small" themeColor="textSecondary">
              {ex.targetSets} × {ex.targetReps}
            </ThemedText>
          </ThemedView>

          {/* The number you actually need mid-set. Without it the only way to find last
              week's load was to date-step backwards through the screen. */}
          <ThemedText type="small" themeColor={previous[ex.name] ? 'accent' : 'textMuted'}>
            {describePrevious(previous[ex.name], metric)}
          </ThemedText>

          <ThemedView style={styles.inputsRow}>
            {loadHeading && (
            <ThemedView style={styles.weightCol}>
              <ThemedText type="sectionTitle" themeColor="textSecondary">
                {loadHeading}
              </ThemedText>
              <ThemedTextInput
                value={inputs[ex.name]?.weight ?? ''}
                onChangeText={(text) =>
                  setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], weight: text } }))
                }
                keyboardType={load === 'band' ? 'default' : 'decimal-pad'}
                inputMode={load === 'band' ? 'text' : 'decimal'}
                style={styles.input}
                placeholder={loadPlaceholder(load)}
                // "LB" alone is meaningless out of context: VoiceOver reads controls in
                // isolation, so each input names its exercise.
                accessibilityLabel={`${ex.name}, ${load === 'band' ? 'which band' : 'weight in pounds'}`}
                editable={!isLoading}
              />
            </ThemedView>
            )}
            <ThemedView style={styles.repsCol}>
              <ThemedText type="sectionTitle" themeColor="textSecondary">
                {metricLabel(metric)}
              </ThemedText>
              <ThemedTextInput
                value={inputs[ex.name]?.reps ?? ''}
                onChangeText={(text) => setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], reps: text } }))}
                style={styles.input}
                placeholder={metricPlaceholder(metric)}
                accessibilityLabel={`${ex.name}, ${metricLabel(metric).toLowerCase()}`}
                accessibilityHint={metric === 'reps' ? 'Comma separated, one number per set' : undefined}
                editable={!isLoading}
              />
            </ThemedView>
          </ThemedView>

          {details?.canBeAssisted && (
            <ThemedView style={styles.assistedRow}>
              <ThemedText type="small" themeColor="textSecondary">
                Assisted
              </ThemedText>
              <Switch
                value={inputs[ex.name]?.assisted ?? false}
                onValueChange={(next) =>
                  setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], assisted: next } }))
                }
                disabled={isLoading}
                trackColor={{ true: theme.accent, false: theme.backgroundSelected }}
              />
            </ThemedView>
          )}
        </Card>
        );
      })}

      <Card style={styles.finishCard}>
        {wheel ? (
          <>
            <ThemedText type="sectionTitle" themeColor="textSecondary">
              FINISHER
            </ThemedText>
            <FinisherWheel wedges={wheel} onLand={handleLanded} disabled={isSaving} />
            <Button label="Not today" variant="secondary" onPress={() => setWheel(null)} />
          </>
        ) : progress.isComplete ? (
          <>
            <ThemedText type="defaultBold">Session complete — {progress.total} of {progress.total} logged.</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Five to ten minutes of bodyweight work, chosen for you. Entirely optional.
            </ThemedText>
            {/* Two paths, and ending the workout is a first-class one. That is what makes
                the finisher optional -- not a wedge on the wheel that randomly excuses
                you, which would make skipping assigned rather than chosen. */}
            <Button label="Spin for a finisher" onPress={openWheel} disabled={isSaving} />
            <Button label="End workout" variant="secondary" onPress={() => router.push('/')} />
          </>
        ) : (
          <ThemedText type="small" themeColor="textMuted">
            {progress.logged} of {progress.total} logged. Fill in the rest to finish the session.
          </ThemedText>
        )}
      </Card>
    </Screen>
  );
}

/** "Last: 185 lb × 8,8,7 (Aug 4)", or a nudge when there is nothing to beat yet. */
function describePrevious(entry: LiftEntry | null | undefined, metric?: Metric): string {
  if (!entry) return 'No previous session logged';
  const parts = describeLiftSession(entry, metric);
  const when = new Date(`${entry.date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `Last: ${parts} (${when})`;
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two },
  finishCard: { gap: Spacing.two },
  exerciseCard: {
    gap: Spacing.two,
  },
  exerciseHeading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Shrinkable so a long exercise name wraps instead of shoving the target off the row.
  exerciseName: { flexShrink: 1 },
  pressed: { opacity: 0.6 },
  assistedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  inputsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Weight is a short number, reps is a comma list -- splitting the row 1:2 instead of
  // 1:1 is what stops the old "Reps (e.g. 8,8,7,6)" label from wrapping onto three lines.
  weightCol: { flex: 1, minWidth: 0, gap: Spacing.half, backgroundColor: 'transparent' },
  repsCol: { flex: 2, minWidth: 0, gap: Spacing.half, backgroundColor: 'transparent' },
  input: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minHeight: 44,
    paddingVertical: Spacing.one,
  },
});
