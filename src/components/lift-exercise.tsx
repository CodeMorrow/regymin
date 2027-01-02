import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { Card } from '@/components/card';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import {
  exerciseByName,
  loadPlaceholder,
  swapsFor,
  type Equipment,
  type Metric,
  type ProgramEntry,
} from '@/constants/exercises';
import { Fonts, Spacing } from '@/constants/theme';
import type { LiftEntry } from '@/db/schema';
import { useTheme } from '@/hooks/use-theme';
import { formatDay } from '@/lib/dates';
import { BLANK_INPUT, type ExerciseInput } from '@/lib/lift-form';
import { describeLiftSession } from '@/lib/lift-format';
import { setRows, stepSet, stepWeight, toggleSet, type SetRow } from '@/lib/set-rows';
import { MAX_RIR } from '@/lib/strength';

const WEIGHT_STEP = 5;

/**
 * The reps-in-reserve scale, as chips.
 *
 * Zero to four, because past about four the set was a warm-up rather than working weight,
 * and the estimate stops crediting reps past about twelve. Chips rather than a
 * keyboard: this gets answered standing over a bar with the set still in your arms.
 */
const RIR_OPTIONS = Array.from({ length: MAX_RIR + 1 }, (_, i) => String(i));

/** Spoken label for one chip. "2" alone means nothing read out of context. */
function describeRirOption(value: string): string {
  return value === '0' ? 'taken to failure' : `${value} reps left in reserve`;
}

/** "Last: 185 lb × 8,8,7 (Aug 4)", or a nudge when there is nothing to beat yet. */
function describePrevious(entry: LiftEntry | null | undefined, metric: Metric): string {
  // Unread is not empty: only a read that found nothing may say there is nothing.
  if (entry === undefined) return 'Last session unavailable';
  if (entry === null) return 'No previous session logged';
  return `Last: ${describeLiftSession(entry, metric)} (${formatDay(entry.date)})`;
}

interface LiftExerciseProps {
  exercise: ProgramEntry;
  /** The scheduled exercise this one is standing in for, if any. */
  swappedFrom?: string;
  input: ExerciseInput | undefined;
  previous: LiftEntry | null | undefined;
  isDeload: boolean;
  disabled: boolean;
  equipment: Equipment[];
  swapOpen: boolean;
  /** Absent where there is nothing to swap. */
  onToggleSwap?: () => void;
  onSwap: (to: string | null) => void;
  onChange: (patch: Partial<ExerciseInput>) => void;
  onOpen: () => void;
}

/** One exercise: its load, a row per set, and the effort question once they are all done. */
export function LiftExercise({ exercise, input = BLANK_INPUT, previous, disabled, onChange, ...props }: LiftExerciseProps) {
  const theme = useTheme();
  const { name, targetSets, targetReps } = exercise;
  const details = exerciseByName(name);
  const metric = details?.metric ?? 'reps';
  const load = details?.load ?? 'lb';
  const rows = setRows(input.reps, targetSets, previous?.reps ?? null, targetReps);
  const done = rows.filter((row) => row.done).length;
  const lastLoad = load === 'none' ? '' : (previous?.weight?.toString() ?? previous?.loadLabel ?? '');

  const toggle = (index: number, row: SetRow) => {
    const reps = toggleSet(input.reps, index, row.value);
    const patch: Partial<ExerciseInput> = { reps };
    // A set ticked under an empty field was done at last time's load, the one shown as its placeholder.
    if (!row.done && input.weight === '') patch.weight = lastLoad;
    // And unticking the only set takes that back, or a weight alone would save as a session.
    else if (reps === '' && input.weight === lastLoad) patch.weight = '';
    onChange(patch);
  };

  const step = (text: string, label: string, onPress: () => void, off = disabled) => (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      style={[styles.step, { backgroundColor: theme.backgroundSelected }, off && styles.off]}>
      <ThemedText type="defaultBold">{text}</ThemedText>
    </Pressable>
  );
  const pill = (text: string, label: string, onPress: () => void, off = false) => (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.pill, { borderColor: theme.border }, off && styles.off]}>
      <ThemedText type="smallBold">{text}</ThemedText>
    </Pressable>
  );
  const weightStep = (delta: number) => {
    const next = stepWeight(input.weight, previous?.weight ?? null, delta);
    return step(
      delta > 0 ? '+' : '−',
      `${name}, ${Math.abs(delta)} pounds ${delta > 0 ? 'more' : 'less'}`,
      () => onChange({ weight: next! }),
      disabled || next == null
    );
  };

  return (
    <Card style={styles.card}>
      <View style={styles.heading}>
        <View style={styles.titles}>
          <Pressable
            onPress={props.onOpen}
            accessibilityRole="link"
            accessibilityLabel={`${name}, how to do it`}
            style={styles.nameLink}>
            <ThemedText type="subtitle">{name}</ThemedText>
          </Pressable>
          <ThemedText type="small" themeColor={props.isDeload ? 'accent' : 'textSecondary'}>
            {targetSets} sets of {targetReps}
            {props.isDeload ? ' · deload' : ''}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {describePrevious(previous, metric)}
          </ThemedText>
          {props.swappedFrom ? (
            // Says out loud that this is not a change to the programme: it is for this session only.
            <ThemedText type="small" themeColor="textMuted">
              Just for today, in for {props.swappedFrom}
            </ThemedText>
          ) : null}
        </View>
        {props.onToggleSwap
          ? pill(
              props.swapOpen ? 'Cancel' : 'Swap',
              props.swapOpen ? `Cancel swapping ${name}` : `Swap ${name} for something else`, props.onToggleSwap, disabled)
          : null}
      </View>

      {props.swapOpen ? (
        <SwapList name={name} equipment={props.equipment} disabled={disabled} onPick={props.onSwap} />
      ) : null}

      {load === 'lb' ? (
        <View style={[styles.weight, { backgroundColor: theme.background }]}>
          {weightStep(-WEIGHT_STEP)}
          <ThemedTextInput
            value={input.weight}
            onChangeText={(text) => onChange({ weight: text })}
            keyboardType="decimal-pad"
            inputMode="decimal"
            style={styles.weightInput}
            placeholder={lastLoad || loadPlaceholder(load)}
            accessibilityLabel={`${name}, weight in pounds`}
            editable={!disabled}
          />
          <ThemedText type="smallBold" themeColor="textSecondary">
            lb
          </ThemedText>
          {weightStep(WEIGHT_STEP)}
        </View>
      ) : load === 'band' ? (
        <ThemedTextInput
          value={input.weight}
          onChangeText={(text) => onChange({ weight: text })}
          placeholder={lastLoad || loadPlaceholder(load)}
          accessibilityLabel={`${name}, which band`}
          editable={!disabled}
        />
      ) : null}

      {rows.map((row, i) => {
        const value = metric === 'reps' && /^\d+$/.test(row.value) ? `${row.value} reps` : row.value;
        return (
          <View
            key={i}
            style={[
              styles.set,
              { borderColor: row.done ? theme.accent : theme.border },
              row.done && { backgroundColor: theme.backgroundSelected },
            ]}>
            <Pressable
              onPress={() => toggle(i, row)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`${name}, set ${i + 1}, ${value}, ${row.done ? 'done' : 'tap when done'}`}
              accessibilityState={{ disabled, selected: row.done }}
              style={styles.setTap}>
              <ThemedText type="smallBold" themeColor="textSecondary">
                Set {i + 1}
              </ThemedText>
              <ThemedText type="defaultBold" style={styles.setValue}>
                {value}
              </ThemedText>
              <View
                style={[
                  styles.dot,
                  { borderColor: row.done ? theme.accent : theme.textMuted },
                  row.done && { backgroundColor: theme.accent },
                ]}>
                {row.done ? (
                  <ThemedText type="smallBold" themeColor="accentText">
                    ✓
                  </ThemedText>
                ) : null}
              </View>
            </Pressable>
            {row.done ? (
              <>
                {step('−', `${name}, set ${i + 1}, one fewer`, () => onChange({ reps: stepSet(input.reps, i, -1) }))}
                {step('+', `${name}, set ${i + 1}, one more`, () => onChange({ reps: stepSet(input.reps, i, 1) }))}
              </>
            ) : null}
          </View>
        );
      })}

      {/* Only where reps are what is being counted: a timed plank has no "how many left".
          A rating already stored stays visible, or it could not be cleared. */}
      {metric === 'reps' && (done >= targetSets || input.rir !== '') ? (
        <View style={styles.effort}>
          <ThemedText type="smallBold" themeColor="goal">
            How many more could you have done?
          </ThemedText>
          <SegmentedControl
            options={RIR_OPTIONS}
            value={input.rir}
            // Re-tapping clears back to unrated: the estimate then assumes nothing about effort.
            onChange={(v) => onChange({ rir: input.rir === v ? '' : v })}
            accessibilityLabelFor={(v) => `${name}, ${describeRirOption(v)}`}
            disabled={disabled}
          />
        </View>
      ) : null}

      {details?.canBeAssisted ? (
        <View style={styles.assisted}>
          <ThemedText type="small" themeColor="textSecondary">
            Assisted
          </ThemedText>
          <Switch
            value={input.assisted}
            onValueChange={(next) => onChange({ assisted: next })}
            accessibilityLabel={`${name}, assisted`}
            disabled={disabled}
            trackColor={{ true: theme.accent, false: theme.border }}
            ios_backgroundColor={theme.border}
          />
        </View>
      ) : null}
    </Card>
  );
}

/** The alternatives to one exercise: same movement pattern, filtered to kit you have. */
function SwapList({
  name,
  equipment,
  disabled,
  onPick,
}: {
  name: string;
  equipment: Equipment[];
  disabled: boolean;
  onPick: (to: string | null) => void;
}) {
  const options = swapsFor(name, equipment);
  if (options.length === 0) {
    return (
      <ThemedText type="small" themeColor="textMuted">
        Nothing else here trains this pattern with the kit you have. Add equipment in Settings.
      </ThemedText>
    );
  }
  return (
    <View style={styles.swapList}>
      {options.map((option) => (
        <Pressable
          key={option.name}
          onPress={() => onPick(option.name)}
          disabled={disabled}
          accessibilityRole="button"
          style={({ pressed }) => [styles.swapOption, pressed && styles.off]}>
          <ThemedText type="small">{option.name}</ThemedText>
        </Pressable>
      ))}
      <Pressable
        onPress={() => onPick(null)}
        disabled={disabled}
        accessibilityRole="button"
        style={({ pressed }) => [styles.swapOption, pressed && styles.off]}>
        <ThemedText type="small" themeColor="textSecondary">
          Put the original back
        </ThemedText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  titles: { flex: 1 },
  nameLink: { minHeight: 44, justifyContent: 'center' },
  pill: {
    minHeight: 44,
    paddingHorizontal: Spacing.three,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapList: { gap: Spacing.one },
  swapOption: { minHeight: 44, justifyContent: 'center' },
  weight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.one,
    borderRadius: Spacing.four,
  },
  weightInput: {
    flex: 1,
    minHeight: 56,
    borderWidth: 0,
    textAlign: 'center',
    fontFamily: Fonts.rounded,
    fontSize: 40,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  step: { minWidth: 48, minHeight: 48, borderRadius: Spacing.three, alignItems: 'center', justifyContent: 'center' },
  set: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    minHeight: 56,
    paddingHorizontal: Spacing.two,
    borderRadius: Spacing.three,
    borderWidth: 1.5,
  },
  setTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 52, paddingLeft: Spacing.two },
  setValue: { flex: 1, fontFamily: Fonts.rounded, fontVariant: ['tabular-nums'] },
  dot: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  effort: { gap: Spacing.one },
  assisted: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  off: { opacity: 0.4 },
});
