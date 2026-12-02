import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, StyleSheet, Switch } from 'react-native';

import { Button } from '@/components/button';
import { LoadFailure } from '@/components/load-failure';
import { Card } from '@/components/card';
import { PlanCard } from '@/components/plan-card';
import { DateStepper } from '@/components/date-stepper';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { getDataGeneration, subscribeDataGeneration } from '@/db/data-generation';
import { Spacing } from '@/constants/theme';
import {
  exercisesFor,
  warmUpFor,
  swapsFor,
  hasVariations,
  variationFor,
  variationsFor,
  type Equipment,
  type Variation,
  exerciseByName,
  loadLabel,
  loadPlaceholder,
  metricLabel,
  metricPlaceholder,
  type Metric,
  PROGRAMS,
  SELECTABLE_PROGRAMS,
  type ProgramName,
  type ScheduledProgram,
} from '@/constants/exercises';
import {
  deleteLiftEntry,
  getPreviousLiftEntry,
  getSettings,
  listAllLiftDates,
  listLiftEntriesForDate,
  serializeWrite,
  setFinisher,
  upsertLiftEntry,
} from '@/db/queries';
import type { LiftEntry } from '@/db/schema';
import { useAsyncAction } from '@/hooks/use-async-action';
import { useTheme } from '@/hooks/use-theme';
import { useFollowToday } from '@/hooks/use-follow-today';
import { useToday } from '@/hooks/use-today';
import { describeLiftSession } from '@/lib/lift-format';
import { drawWheel, finishersFor, type Finisher } from '@/constants/finishers';
import { FinisherWheel } from '@/components/finisher-wheel';
import { progressAgainst } from '@/lib/session';
import { deloadPlan, deloadStatus, deloadedExercises } from '@/lib/deload';
import { DEFAULT_TRAINING_DAYS, programForDate } from '@/lib/calculations';
import { formatDay } from '@/lib/dates';
import { linkedDay } from '@/lib/linked-day';
import { BLANK_INPUT, liftRowFor, type ExerciseInput } from '@/lib/lift-form';
import { MAX_RIR } from '@/lib/strength';

type ExerciseInputs = Record<string, ExerciseInput>;

/** Whether a routing parameter names a program this screen can actually show. Retired
 *  names still sit in old lift rows, and History can link to one. */
function isSelectableProgram(name: string | undefined): name is ProgramName {
  return name != null && (SELECTABLE_PROGRAMS as readonly string[]).includes(name);
}

function emptyInputsFor(program: ProgramName, variation: Variation): ExerciseInputs {
  const inputs: ExerciseInputs = {};
  for (const ex of exercisesFor(program, variation)) {
    inputs[ex.name] = { ...BLANK_INPUT };
  }
  return inputs;
}

export default function LiftingScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const theme = useTheme();
  const today = useToday();
  // History links straight to a logged session, so both can arrive as parameters.
  const { date: dateParam, program: programParam } = useLocalSearchParams<{ date?: string; program?: string }>();
  const linkedProgram = isSelectableProgram(programParam) ? programParam : null;
  const linkedDate = linkedDay(dateParam);
  const [date, setDate] = useState(linkedDate ?? today);
  /** A program you tapped or followed a link to. Null means "whatever the schedule gives the date". */
  const [chosenProgram, setChosenProgram] = useState<ProgramName | null>(linkedProgram);
  /** Your schedule from settings; the default one until they load. */
  const [trainingDays, setTrainingDays] = useState<readonly number[]>(DEFAULT_TRAINING_DAYS);
  // The schedule's program for the date on screen, purely to save a tap. Every program stays
  // selectable on every date -- an unscheduled session is a normal thing to log, not an error.
  const dayType: ProgramName = chosenProgram ?? programForDate(date, trainingDays) ?? PROGRAMS[0];
  const [inputs, setInputs] = useState<ExerciseInputs>(emptyInputsFor(dayType, 'A'));
  /** Previous session per exercise, so you can see what to beat without leaving the screen. */
  const [previous, setPrevious] = useState<Record<string, LiftEntry | null>>({});
  const [saved, setSaved] = useState(false);
  const { isBusy: isSaving, run } = useAsyncAction();
  // Tracks whether `inputs` has caught up to the current date/dayType. Save must wait
  // for this -- otherwise a day-type switch followed immediately by Save reads `inputs`
  // still keyed by the *previous* day's exercise names, and inputs[ex.name] is undefined
  // for the new day's exercises.
  const [isFetching, setIsFetching] = useState(false);
  /** The day's sets or the settings behind them failed to load, so what is on screen is not
   *  what is stored. Held as still loading for every control: a save from here would write
   *  the empty (or the previous session's) form over a real one. */
  const [entriesFailed, setEntriesFailed] = useState(false);
  const [settingsFailed, setSettingsFailed] = useState(false);
  const loadFailed = entriesFailed || settingsFailed;
  /** Bumped by Try again; both loads depend on it, so changing it re-runs them. */
  const [loadKey, setLoadKey] = useState(0);
  const isLoading = isFetching || loadFailed;
  /** The wheel is revealed on demand rather than always shown: a finisher is optional, and
   *  a wheel sitting at the bottom of every session reads as something you owe. */
  const [wheel, setWheel] = useState<Finisher[] | null>(null);
  /** The cut of each program you are on, and the kit you have. Both come from settings and
   *  both change which exercises this screen shows. */
  const [savedVariations, setSavedVariations] = useState<Partial<Record<ScheduledProgram, Variation>>>({});
  /** A different cut, chosen for this session only. Null means "whatever settings say".
   *
   *  Derived rather than stored as one piece of state, because the two are not the same
   *  fact: the settings value is your programme, the override is today. Keeping them apart
   *  is what stops the load effect from reverting a tap -- it used to set the variation
   *  while depending on it, so choosing B re-ran the effect, which read A back out. */
  const [variationOverride, setVariationOverride] = useState<Variation | null>(null);
  const variation = variationOverride ?? variationFor(dayType, savedVariations);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  /** True once anything on screen has been typed and not yet saved. Only used to ask before
   *  throwing it away. */
  const [dirty, setDirty] = useState(false);
  /** For the settings load, which must not move the program under typed sets. Layout, not passive:
   *  set in the same commit as the keystroke, before a settings promise can resolve. */
  const dirtyRef = useRef(dirty);
  useLayoutEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  /** Per-session substitutions, keyed by the exercise they replace. Deliberately not
   *  persisted: swapping a lift because the rack is busy is a fact about today, not a
   *  change to your program. */
  const [swapped, setSwapped] = useState<Record<string, string>>({});
  const [swapFor, setSwapFor] = useState<string | null>(null);
  // A cut or a swap belongs to the session you were on: this date and this program. Carrying "B"
  // onto another day or program would silently pick a cut you never chose for it. Reset during
  // render, as state that follows a value.
  const sessionKey = `${date}|${dayType}`;
  const [cutFor, setCutFor] = useState(sessionKey);
  if (cutFor !== sessionKey) {
    setCutFor(sessionKey);
    setVariationOverride(null);
    setSwapped({});
  }
  /** Every date with a lift on it, for reading the deload cycle. Whole history rather than
   *  a window: a windowed count would truncate a long streak and drift out of step. */
  const [liftDates, setLiftDates] = useState<string[]>([]);

  // Read against the date on screen rather than today, so date-stepping back into a past
  // week shows the week as it actually was.
  const deload = useMemo(() => deloadStatus(liftDates, date), [liftDates, date]);
  const plan = deloadPlan(deload);

  // What to do before the first working set. Null for Mobility and Core, which are this.
  const warmUp = useMemo(() => warmUpFor(dayType, variation), [dayType, variation]);

  // The session as it will actually be performed: the variation's list, lightened if this
  // is a deload week, with any substitution made for today applied in place so the order
  // is unchanged.
  const session = useMemo(
    () =>
      (deload.isDeloadWeek
        ? deloadedExercises(dayType, exercisesFor(dayType, variation))
        : exercisesFor(dayType, variation)
      ).map((entry) =>
        swapped[entry.name] ? { ...entry, name: swapped[entry.name], swappedFrom: entry.name } : entry
      ),
    [dayType, variation, swapped, deload.isDeloadWeek]
  );


  // Settings on focus. Safe to reload here, unlike the sets below: changing your kit or
  // your programme in Settings should be visible when you come back, and none of it is
  // something you typed on this screen.
  useFocusEffect(
    useCallback(() => {
      // Try again re-runs this too, by changing the key rather than by calling the load.
      void loadKey;
      let cancelled = false;
      (async () => {
        try {
          const settings = await getSettings(db);
          if (cancelled) return;
          setEquipment(settings.equipment);
          // Skipped under typed sets: a new cut or schedule would change the exercises and discard them unasked.
          if (!dirtyRef.current) {
            setSavedVariations(settings.variations);
            setTrainingDays(settings.trainingDays);
          }
          setSettingsFailed(false);
        } catch (error) {
          console.error('Failed to load settings:', error);
          if (!cancelled) setSettingsFailed(true);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [db, loadKey])
  );

  // A restore or Reset replaced every row behind this screen; reload, discarding unsaved input you chose to overwrite.
  const dataGeneration = useSyncExternalStore(subscribeDataGeneration, getDataGeneration);

  // The day's sets, deliberately on useEffect and NOT useFocusEffect: reloading these every
  // time the screen regains focus would discard weights typed but not yet saved when you
  // tab away mid-workout. Lift entries are only edited here, so apart from a restore or
  // Reset (the data generation below) they cannot go stale behind your back -- the freshness
  // a focus reload would buy is worth less than the data it would throw away.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsFetching(true);
      setEntriesFailed(false);
      try {
        const [existing, allLiftDates] = await Promise.all([
          listLiftEntriesForDate(db, date, dayType),
          listAllLiftDates(db),
        ]);
        if (cancelled) return;
        setLiftDates(allLiftDates);
        const base = emptyInputsFor(dayType, variation);
        for (const entry of existing) {
          base[entry.exerciseName] = {
            // One field on screen: a numeric weight and a band label are the same input,
            // and which one it is comes from the exercise, not the stored row.
            weight: entry.weight?.toString() ?? entry.loadLabel ?? '',
            reps: entry.reps ?? '',
            assisted: entry.assisted,
            // Empty string is "not rated", which is not the same chip as 0.
            rir: entry.rir?.toString() ?? '',
          };
        }
        setInputs(base);
        setDirty(false);
        setSaved(false);
      } catch (error) {
        console.error('Failed to load lifting entries:', error);
        if (!cancelled) setEntriesFailed(true);
      } finally {
        if (!cancelled) setIsFetching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [date, dayType, db, variation, loadKey, dataGeneration]);

  const retryLoad = () => setLoadKey((key) => key + 1);

  // The "Last:" line is read-only, so refreshing it on focus costs nothing and cannot
  // discard input. Fetched per exercise rather than in one query: each needs its own most
  // recent session, which may be a different date for each.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          const pairs = await Promise.all(
            session.map(async (ex) => [ex.name, await getPreviousLiftEntry(db, ex.name, date)] as const)
          );
          if (!cancelled) setPrevious(Object.fromEntries(pairs));
        } catch (error) {
          console.error('Failed to load previous sessions:', error);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [db, date, session])
  );

  // Derived from what is on screen, so the action updates as you type rather than only
  // after a save. There is no stored "complete" flag to disagree with the sets.
  // Measured against the session as it will actually be performed, swaps included -- the
  // program's own list would leave a swapped session permanently one exercise short.
  const progress = progressAgainst(
    session.map((e) => e.name),
    Object.entries(inputs).map(([exerciseName, v]) => ({ exerciseName, reps: v.reps }))
  );

  /**
   * Runs `change`, asking first if there is unsaved input to throw away.
   *
   * Switching the program or the variation changes which exercises are on screen, so what
   * was typed against the old list has nowhere to go. Carrying the values across by
   * position would put a bench-press weight on a push-up, so they are discarded -- but that
   * is an argument for asking, not for doing it silently.
   */
  const discardPromptOpen = useRef(false);
  const confirmDiscard = useCallback(
    (change: () => void) => {
      if (!dirty) {
        change();
        return;
      }
      // One question at a time: a second step or link while this is up would stack another alert on it.
      if (discardPromptOpen.current) return;
      discardPromptOpen.current = true;
      Alert.alert('Discard what you typed?', 'This session has sets that have not been saved.', [
        {
          text: 'Cancel',
          style: 'cancel',
          onPress: () => {
            discardPromptOpen.current = false;
          },
        },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            discardPromptOpen.current = false;
            change();
          },
        },
      ]);
    },
    [dirty]
  );

  /** Stepping the date throws away what was typed against the day you were on, so it asks too. */
  const changeDate = (next: string) => confirmDiscard(() => setDate(next));
  const isDirty = useCallback(() => dirty, [dirty]);
  // A program picked for the day that ended is not a pick for the new one.
  const followToday = useCallback((next: string) => {
    setChosenProgram(null);
    setDate(next);
  }, []);
  const leftOnPastDay = useFollowToday(date, today, isDirty, followToday);

  // The Lifting tab stays mounted, so a link from History arrives while it is open and has to move the
  // screen, not only seed the initial state. It goes through the same question as the stepper, since
  // following it throws away anything typed. The link is used up once acted on: two taps on one day's Edit
  // are two identical sets of params, and an unchanged param is not a change a screen can see. A link
  // that names no real day or program is cleared too. `handledLink` stops one that has been acted on but
  // not yet cleared from being acted on twice, and it waits for a write to finish, as the Log screen does.
  const handledLink = useRef('');
  useEffect(() => {
    if (dateParam === undefined && programParam === undefined) {
      handledLink.current = '';
      return;
    }
    const key = `${dateParam ?? ''}|${programParam ?? ''}`;
    if (isSaving || key === handledLink.current) return;
    handledLink.current = key;
    router.setParams({ date: undefined, program: undefined });
    if (!linkedDate && !linkedProgram) return;
    confirmDiscard(() => {
      if (linkedDate) setDate(linkedDate);
      if (linkedProgram) setChosenProgram(linkedProgram);
    });
  }, [dateParam, programParam, isSaving, linkedDate, linkedProgram, router, confirmDiscard]);

  const openWheel = () => {
    // Drawn once when the wheel opens rather than per spin, so pressing Spin again does
    // not quietly reshuffle the board you were looking at.
    setWheel(drawWheel(finishersFor(dayType)));
  };

  const handleLanded = (circuit: Finisher) => {
    // Written the moment it lands, not on a confirm: closing the app between the two would
    // otherwise lose the result of a spin you already saw.
    serializeWrite(() => setFinisher(db, date, circuit.name)).catch((error) => {
      console.error('Failed to record finisher:', error);
      Alert.alert('Finisher not saved', `${circuit.name} could not be saved to this day. Spin again to record it.`);
    });
    setWheel(null);
    router.push({ pathname: '/finisher', params: { name: circuit.name } });
  };

  /** Edits one exercise's inputs. An exercise with no entry yet (a swapped-in one) starts blank. */
  const setField = (name: string, patch: Partial<ExerciseInput>) => {
    setDirty(true);
    setInputs((prev) => ({ ...prev, [name]: { ...(prev[name] ?? BLANK_INPUT), ...patch } }));
  };

  const handleSave = () => {
    const generationAtTap = getDataGeneration();
    run(
      async () => {
        // withTransactionAsync (not withExclusiveTransactionAsync) works on web too;
        // its callback closures over `db` directly rather than a separate txn handle.
        // Wrapped in serializeWrite so another screen's write can't land inside this
        // open (non-exclusive) transaction and get rolled back with it.
        // A restore or Reset queued ahead of this bumps the generation before this task runs;
        // writing the form captured at tap would replace the rows it just brought in (item 48).
        const wrote = await serializeWrite(async () => {
          if (getDataGeneration() !== generationAtTap) return false;
          await db.withTransactionAsync(async () => {
            for (const ex of session) {
              // `inputs` is keyed by the *scheduled* names, and a swapped-in exercise has no
              // key until it is typed into; liftRowFor reads that as blank.
              const row = liftRowFor({ date, dayType, variation, exerciseName: ex.name, input: inputs[ex.name] });
              if (row) await upsertLiftEntry(db, row);
              else await deleteLiftEntry(db, date, ex.name, dayType);
            }
          });
          return true;
        });
        if (!wrote) {
          Alert.alert(
            'Not saved',
            'A restore or Reset replaced your data while saving, so these sets were not written; the screen now shows the replaced data.'
          );
          return;
        }
        setSaved(true);
        setDirty(false);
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
          <DateStepper date={date} onChange={changeDate} disabled={isSaving} />
          {/* Every program, including the extras -- they are pickable any day but never
              scheduled, so they appear here and never in programForDate. `wrap` because five
              chips do not fit one row on a phone. */}
          <SegmentedControl
            options={SELECTABLE_PROGRAMS}
            value={dayType}
            onChange={(next) => confirmDiscard(() => setChosenProgram(next))}
            wrap
            disabled={isSaving}
          />
          {variationsFor(dayType).length > 1 ? (
            <SegmentedControl
              options={[...variationsFor(dayType)]}
              value={variation}
              onChange={(v) =>
                confirmDiscard(() => {
                  // For this session only -- Settings still holds the cut you are running.
                  setVariationOverride(v as Variation);
                  setSwapped({});
                })
              }
              accessibilityLabelFor={(v) => `Variation ${v}`}
              disabled={isSaving || isLoading}
            />
          ) : null}
        </ThemedView>
      }
      footer={
        <Button
          label={isSaving ? 'Saving…' : saved ? 'Saved' : 'Save'}
          onPress={handleSave}
          disabled={isSaving || isLoading}
        />
      }>
      {loadFailed ? <LoadFailure what="this session" onRetry={retryLoad} /> : null}
      {leftOnPastDay ? (
        <ThemedView style={styles.pastDay}>
          <ThemedText type="small" themeColor="textSecondary">
            {`This is ${formatDay(date, { weekday: true })}, not today.`}
          </ThemedText>
          <Button label="Move to today" variant="secondary" onPress={() => changeDate(today)} />
        </ThemedView>
      ) : null}
      {/* Above the exercises, because the numbers below it have already been adjusted and
          a note underneath them would explain the change after you had read it. */}
      {plan ? <PlanCard headline={plan.headline} rationale={plan.rationale} changes={plan.changes} /> : null}

      {/* Before the exercises, because that is when it is any use. The Mobility program
          existed and nothing linked it to the start of a lifting day, which left Posterior
          opening on a barbell deadlift off a cold hip. */}
      {warmUp ? (
        <Card style={styles.warmUpCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            First
          </ThemedText>
          <ThemedView style={styles.warmUpRow}>
            {warmUp.movements.map((movement) => (
              <Pressable
                key={movement}
                onPress={() => router.push({ pathname: '/exercise', params: { name: movement } })}
                accessibilityRole="link"
                accessibilityLabel={`${movement}, how to do it`}
                style={({ pressed }) => [pressed && styles.pressed]}>
                <ThemedText type="small" themeColor="accent">
                  {movement}
                </ThemedText>
              </Pressable>
            ))}
          </ThemedView>
          {/* The ramp matters as much as the mobility, and it is the part that gets skipped
              precisely because it was never written down. */}
          {warmUp.rampFor ? (
            <ThemedText type="small" themeColor="textMuted">
              Then two ramp-up sets of {warmUp.rampFor}: about half your working weight, then most
              of it. Neither counts as a set.
            </ThemedText>
          ) : null}
        </Card>
      ) : null}

      {session.map((ex) => {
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
            {/* Marked rather than left to be noticed: the same exercise showing 2 sets
                this week and 3 the next is a change worth naming where it happens. */}
            <ThemedText type="small" themeColor={plan ? 'accent' : 'textSecondary'}>
              {ex.targetSets} × {ex.targetReps}
              {plan && hasVariations(dayType) ? ' · deload' : ''}
            </ThemedText>
          </ThemedView>

          {/* Swapping is per-session and never written to settings: doing push-ups because
              the bench is taken is a fact about today, not a change to your program. */}
          <ThemedView style={styles.swapRow}>
            {'swappedFrom' in ex && ex.swappedFrom ? (
              <ThemedText type="small" themeColor="textMuted">
                {/* Says out loud that this is not a change to the programme. Swaps vanish
                    on the next load, and the only way to find that out was to come back
                    tomorrow. */}
                Just for today, in for {String(ex.swappedFrom)}
              </ThemedText>
            ) : (
              <ThemedView style={styles.spacer} />
            )}
            <Pressable
              onPress={() => setSwapFor(swapFor === ex.name ? null : ex.name)}
              disabled={isSaving || isLoading}
              accessibilityRole="button"
              accessibilityLabel={`Swap ${ex.name} for something else`}
              style={({ pressed }) => [pressed && styles.pressed]}>
              <ThemedText type="small" themeColor="accent">
                {swapFor === ex.name ? 'Cancel' : 'Swap'}
              </ThemedText>
            </Pressable>
          </ThemedView>

          {swapFor === ex.name ? <SwapList name={ex.name} equipment={equipment} disabled={isSaving || isLoading} onPick={(to) => {
            // Keyed by the *scheduled* name, so swapping twice replaces rather than stacks
            // and "undo" can simply delete the key.
            const from = ('swappedFrom' in ex && ex.swappedFrom ? String(ex.swappedFrom) : ex.name);
            setSwapped((prev) => {
              const next = { ...prev };
              if (to === null) delete next[from];
              else next[from] = to;
              return next;
            });
            setSwapFor(null);
            // Unsaved like a typed set: a step, link or midnight move asks before dropping it.
            setDirty(true);
          }} /> : null}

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
                onChangeText={(text) => setField(ex.name, { weight: text })}
                keyboardType={load === 'band' ? 'default' : 'decimal-pad'}
                inputMode={load === 'band' ? 'text' : 'decimal'}
                style={styles.input}
                placeholder={loadPlaceholder(load)}
                // "lb" alone is meaningless out of context: VoiceOver reads controls in
                // isolation, so each input names its exercise.
                accessibilityLabel={`${ex.name}, ${load === 'band' ? 'which band' : 'weight in pounds'}`}
                editable={!isLoading && !isSaving}
              />
            </ThemedView>
            )}
            <ThemedView style={styles.repsCol}>
              <ThemedText type="sectionTitle" themeColor="textSecondary">
                {metricLabel(metric)}
              </ThemedText>
              <ThemedTextInput
                value={inputs[ex.name]?.reps ?? ''}
                onChangeText={(text) => setField(ex.name, { reps: text })}
                style={styles.input}
                placeholder={metricPlaceholder(metric)}
                accessibilityLabel={`${ex.name}, ${metricLabel(metric).toLowerCase()}`}
                accessibilityHint={metric === 'reps' ? 'Comma separated, one number per set' : undefined}
                editable={!isLoading && !isSaving}
              />
            </ThemedView>
          </ThemedView>

          {/* Only where reps are what is being counted. "How many did you have left" is a
              question about reps, and a timed plank or a loaded carry has no answer to it. */}
          {metric === 'reps' ? (
            <ThemedView style={styles.effortRow}>
              <ThemedText type="sectionTitle" themeColor="textSecondary">
                Left in the tank
              </ThemedText>
              <SegmentedControl
                options={RIR_OPTIONS}
                value={inputs[ex.name]?.rir ?? ''}
                // Re-tapping clears back to unrated, like the energy and sleep scales. An
                // unrated session is a real state: it means the estimate reads the set the
                // way it always has, rather than assuming anything about the effort.
                onChange={(v) => {
                  setDirty(true);
                  setInputs((prev) => ({
                    ...prev,
                    [ex.name]: { ...(prev[ex.name] ?? BLANK_INPUT), rir: prev[ex.name]?.rir === v ? '' : v },
                  }));
                }}
                accessibilityLabelFor={(v) => `${ex.name}, ${describeRirOption(v)}`}
                disabled={isSaving || isLoading}
              />
            </ThemedView>
          ) : null}

          {details?.canBeAssisted && (
            <ThemedView style={styles.assistedRow}>
              <ThemedText type="small" themeColor="textSecondary">
                Assisted
              </ThemedText>
              <Switch
                value={inputs[ex.name]?.assisted ?? false}
                onValueChange={(next) => setField(ex.name, { assisted: next })}
                accessibilityLabel={`${ex.name}, assisted`}
                disabled={isSaving || isLoading}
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
              Finisher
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
function describePrevious(entry: LiftEntry | null | undefined, metric?: Metric): string {
  if (!entry) return 'No previous session logged';
  const parts = describeLiftSession(entry, metric);
  const when = formatDay(entry.date);
  return `Last: ${parts} (${when})`;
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
    <ThemedView style={styles.swapList}>
      {options.map((option) => (
        <Pressable
          key={option.name}
          onPress={() => onPick(option.name)}
          disabled={disabled}
          accessibilityRole="button"
          style={({ pressed }) => [styles.swapOption, pressed && styles.pressed]}>
          <ThemedText type="small">{option.name}</ThemedText>
        </Pressable>
      ))}
      <Pressable
        onPress={() => onPick(null)}
        disabled={disabled}
        accessibilityRole="button"
        style={({ pressed }) => [styles.swapOption, pressed && styles.pressed]}>
        <ThemedText type="small" themeColor="textSecondary">
          Put the original back
        </ThemedText>
      </Pressable>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two },
  pastDay: { gap: Spacing.two, backgroundColor: 'transparent' },
  swapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  spacer: { flex: 1, backgroundColor: 'transparent' },
  swapList: { gap: Spacing.one, backgroundColor: 'transparent' },
  swapOption: { paddingVertical: Spacing.one },
  finishCard: { gap: Spacing.two },
  effortRow: { gap: Spacing.one, backgroundColor: 'transparent' },
  warmUpCard: { gap: Spacing.two },
  // Wrapping, because four movement names do not fit one phone row.
  warmUpRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: Spacing.three,
    rowGap: Spacing.one,
    backgroundColor: 'transparent',
  },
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
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    minHeight: 44,
    paddingVertical: Spacing.one,
  },
});
