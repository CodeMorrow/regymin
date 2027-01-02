import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { LoadFailure } from '@/components/load-failure';
import { Card } from '@/components/card';
import { PlanCard } from '@/components/plan-card';
import { LiftExercise } from '@/components/lift-exercise';
import { SessionPicker } from '@/components/session-picker';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { getDataGeneration, subscribeDataGeneration } from '@/db/data-generation';
import { Spacing } from '@/constants/theme';
import {
  exercisesFor,
  warmUpFor,
  hasVariations,
  variationFor,
  variationsFor,
  type Equipment,
  type Variation,
  exerciseByName,
  PROGRAMS,
  SELECTABLE_PROGRAMS,
  type ProgramEntry,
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
import { serializeRead } from '@/db/write-queue';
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
import { setRows, strongerThanLast } from '@/lib/set-rows';
import { BLANK_INPUT, inputFor, liftRowFor, storedCut, storedSwaps, type ExerciseInput } from '@/lib/lift-form';

type ExerciseInputs = Record<string, ExerciseInput>;

/** One card: from the plan, maybe standing in for another; or a saved row the plan no longer names. */
type SessionEntry = ProgramEntry & { swappedFrom?: string; stored?: Omit<LiftEntry, 'id'> };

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
  // Kept with the date it was read for: it fills the weight and reps of a ticked set, so another
  // day's answer must never stand in. A name missing from it has not been read.
  const [lastRead, setLastRead] = useState<{ key: string; byName: Record<string, LiftEntry | null> }>({ key: '', byName: {} });
  const previous = lastRead.key === `${date}|${dayType}` ? lastRead.byName : {};
  const [saved, setSaved] = useState(false);
  /** One exercise at a time, the whole session as a list, or the finished screen. */
  const [view, setView] = useState<'one' | 'list' | 'done'>('one');
  const [current, setCurrent] = useState(0);
  const [picking, setPicking] = useState(false);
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
  /** Bumped by Try again to re-run a load. Separate, so a settings retry cannot re-read the sets over typed ones. */
  const [settingsKey, setSettingsKey] = useState(0);
  const [entriesKey, setEntriesKey] = useState(0);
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
  /** The rows in the database for this date and program. Every one stays on screen. */
  const [savedRows, setSavedRows] = useState<{ key: string; rows: Omit<LiftEntry, 'id'>[] }>({ key: '', rows: [] });
  const sessionKey = `${date}|${dayType}`;
  const settingsCut = variationFor(dayType, savedVariations);
  // A session saved under another cut reopens in it, unless you have since picked one.
  const variation =
    variationOverride ?? (savedRows.key === sessionKey ? storedCut(savedRows.rows, settingsCut) : settingsCut);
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
  /** Per-session substitutions, keyed by the exercise they replace. Not persisted as such: swapping
   *  a lift because the rack is busy is a fact about today, not a change to your program. A saved
   *  one is read back from its sets. */
  const [swapped, setSwapped] = useState<Record<string, string>>({});
  const [swapFor, setSwapFor] = useState<string | null>(null);
  // A cut or a swap belongs to the session you were on: this date and this program. Carrying "B"
  // onto another day or program would silently pick a cut you never chose for it. Reset during
  // render, as state that follows a value.
  const [cutFor, setCutFor] = useState(sessionKey);
  if (cutFor !== sessionKey) {
    setCutFor(sessionKey);
    setVariationOverride(null);
    setSwapped({});
  }
  // A restore or Reset replaced every row behind this screen; reload, discarding unsaved input you chose to overwrite.
  const dataGeneration = useSyncExternalStore(subscribeDataGeneration, getDataGeneration);
  // A swap is unsaved input too.
  const [swapsFrom, setSwapsFrom] = useState(dataGeneration);
  if (swapsFrom !== dataGeneration) {
    setSwapsFrom(dataGeneration);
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
  const session = useMemo((): SessionEntry[] => {
    const planned = (
      deload.isDeloadWeek
        ? deloadedExercises(dayType, exercisesFor(dayType, variation))
        : exercisesFor(dayType, variation)
    ).map((entry) =>
      swapped[entry.name] ? { ...entry, name: swapped[entry.name], swappedFrom: entry.name } : entry
    );
    // Sets already saved are never hidden: one the plan no longer names goes on the end.
    const unplaced = (savedRows.key === sessionKey ? savedRows.rows : []).filter(
      (row) => !planned.some((entry) => entry.name === row.exerciseName)
    );
    return [
      ...planned,
      ...unplaced.map((row) => ({
        name: row.exerciseName,
        // The plan has no target for it, so: room for the usual three sets, or all that were logged.
        targetSets: Math.max(3, setRows(row.reps ?? '', 0, null, '').length),
        targetReps: row.reps?.split(',')[0] ?? '8',
        stored: row,
      })),
    ];
  }, [dayType, variation, swapped, deload.isDeloadWeek, savedRows, sessionKey]);


  // Settings on focus. Safe to reload here, unlike the sets below: changing your kit or
  // your programme in Settings should be visible when you come back, and none of it is
  // something you typed on this screen.
  useFocusEffect(
    useCallback(() => {
      // Try again re-runs this too, by changing the key rather than by calling the load.
      void settingsKey;
      let cancelled = false;
      (async () => {
        try {
          const settings = await serializeRead(() => getSettings(db));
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
    }, [db, settingsKey])
  );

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
        const [existing, allLiftDates] = await serializeRead(() =>
          Promise.all([
            listLiftEntriesForDate(db, date, dayType),
            listAllLiftDates(db),
          ])
        );
        if (cancelled) return;
        setLiftDates(allLiftDates);
        // If these rows were saved under another cut, `variation` follows them and this runs again.
        const swaps = storedSwaps(exercisesFor(dayType, variation), existing, variation);
        setSwapped(swaps);
        setSavedRows({ key: `${date}|${dayType}`, rows: existing });
        const base = emptyInputsFor(dayType, variation);
        for (const entry of existing) {
          base[entry.exerciseName] = inputFor(entry);
        }
        setInputs(base);
        // Opens where you left off: the first exercise with nothing logged.
        setCurrent(Math.max(0, exercisesFor(dayType, variation).findIndex((ex) => !base[swaps[ex.name] ?? ex.name]?.reps)));
        setView('one');
        setWheel(null);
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
  }, [date, dayType, db, variation, entriesKey, dataGeneration]);

  const retryLoad = () => {
    setSettingsKey((key) => key + 1);
    if (entriesFailed) setEntriesKey((key) => key + 1);
  };

  // The "Last:" line is read-only, so refreshing it on focus costs nothing and cannot
  // discard input. Fetched per exercise rather than in one query: each needs its own most
  // recent session, which may be a different date for each.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          const pairs = await serializeRead(() =>
            Promise.all(session.map(async (ex) => [ex.name, await getPreviousLiftEntry(db, ex.name, date, dayType)] as const))
          );
          if (!cancelled) setLastRead({ key: `${date}|${dayType}`, byName: Object.fromEntries(pairs) });
        } catch (error) {
          console.error('Failed to load previous sessions:', error);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [db, date, dayType, session])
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
          const rows: Omit<LiftEntry, 'id'>[] = [];
          await db.withTransactionAsync(async () => {
            for (const ex of session) {
              // `inputs` is keyed by the *scheduled* names, and a swapped-in exercise has no
              // key until it is typed into; liftRowFor reads that as blank.
              const input = inputs[ex.name];
              let row = liftRowFor({ date, dayType, variation, exerciseName: ex.name, input });
              if (ex.stored) {
                // Only listed, not part of this plan: left as recorded unless edited, and keeps its cut.
                const was = inputFor(ex.stored);
                if (input && (Object.keys(was) as (keyof ExerciseInput)[]).every((key) => input[key] === was[key])) {
                  rows.push(ex.stored);
                  continue;
                }
                if (row) row = { ...row, variation: ex.stored.variation };
              }
              if (row) {
                rows.push(row);
                await upsertLiftEntry(db, row);
              } else await deleteLiftEntry(db, date, ex.name, dayType);
            }
          });
          // Keeps what was just written on screen if it is swapped away before a reload.
          setSavedRows({ key: sessionKey, rows });
          // With nothing left to read the cut from, stay on the one on screen.
          if (storedCut(rows, settingsCut) !== variation) setVariationOverride(variation);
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

  const index = Math.min(current, session.length - 1);
  const exercise = session[index];
  const next = session[index + 1];
  const goTo = (i: number) => {
    setCurrent(i);
    setSwapFor(null);
    setView('one');
  };
  const openExercise = (name: string) => router.push({ pathname: '/exercise', params: { name } });
  const title = variationsFor(dayType).length > 1 ? `${dayType} ${variation}` : dayType;
  const doneSetsOf = (name: string) => setRows(inputs[name]?.reps ?? '', 0, null, '').length;
  const stronger = session.flatMap((ex) => {
    const row = liftRowFor({ date, dayType, variation, exerciseName: ex.name, input: inputs[ex.name] });
    return row && strongerThanLast(row, previous[ex.name])
      ? [`${ex.name}: ${describeLiftSession({ ...row, id: 0 }, exerciseByName(ex.name)?.metric)}`]
      : [];
  });

  return (
    <Screen
      avoidKeyboard
      header={
        <ThemedView style={styles.header}>
          <ThemedView style={styles.titles}>
            <ThemedText type="small" themeColor="textSecondary">
              {date === today ? 'Today' : formatDay(date, { weekday: true })}
            </ThemedText>
            <Pressable
              onPress={() => setPicking(true)}
              accessibilityRole="button"
              accessibilityLabel={`Choose session, ${title}`}
              style={styles.titleButton}>
              <ThemedText type="subtitle">
                {title} <ThemedText themeColor="accent">▾</ThemedText>
              </ThemedText>
            </Pressable>
          </ThemedView>
          <Button
            label={warmUp ? `Warm-up (${warmUp.movements.length})` : 'All exercises'}
            variant="secondary"
            onPress={() => setView('list')}
          />
        </ThemedView>
      }
      footer={
        <Button
          label={isSaving ? 'Saving…' : saved ? 'Saved' : 'Save'}
          onPress={handleSave}
          disabled={isSaving || isLoading}
        />
      }>
      <SessionPicker
        visible={picking}
        onClose={() => setPicking(false)}
        date={date}
        onDate={changeDate}
        program={dayType}
        onProgram={(next) => confirmDiscard(() => setChosenProgram(next))}
        variation={variation}
        onVariation={(v) =>
          v !== variation &&
          confirmDiscard(() => {
            // For this session only -- Settings still holds the cut you are running.
            setVariationOverride(v);
            setSwapped({});
          })
        }
        isSaving={isSaving}
        isLoading={isLoading}
      />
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

      {view === 'one' && exercise ? (
        <>
          <ThemedView
            style={styles.dots}
            accessible
            accessibilityLabel={`Exercise ${index + 1} of ${session.length}`}>
            {session.map((ex, i) => (
              <ThemedView
                key={ex.name}
                style={[
                  styles.dot,
                  // Not done is an outline: a solid grey is too close to a faded done dot to tell apart.
                  i === index || doneSetsOf(ex.name) > 0
                    ? { backgroundColor: theme.accent }
                    : { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.border },
                  i !== index && doneSetsOf(ex.name) > 0 && styles.faded,
                ]}
              />
            ))}
          </ThemedView>
          <LiftExercise
            key={exercise.name}
            exercise={exercise}
            swappedFrom={exercise.swappedFrom}
            input={inputs[exercise.name]}
            previous={previous[exercise.name]}
            isDeload={!!plan && hasVariations(dayType)}
            disabled={isSaving || isLoading}
            equipment={equipment}
            swapOpen={swapFor === exercise.name}
            // A listed exercise has no place in the plan to swap.
            onToggleSwap={
              exercise.stored ? undefined : () => setSwapFor(swapFor === exercise.name ? null : exercise.name)
            }
            onSwap={(to) => {
              // Keyed by the *scheduled* name, so swapping twice replaces rather than stacks
              // and "undo" can simply delete the key.
              const from = exercise.swappedFrom ?? exercise.name;
              setSwapped((prev) => {
                const nextSwaps = { ...prev };
                if (to === null) delete nextSwaps[from];
                else nextSwaps[from] = to;
                return nextSwaps;
              });
              setSwapFor(null);
              // Unsaved like a typed set: a step, link or midnight move asks before dropping it.
              setDirty(true);
            }}
            onChange={(patch) => setField(exercise.name, patch)}
            onOpen={() => openExercise(exercise.name)}
          />
          {next ? (
            <Pressable
              onPress={() => goTo(index + 1)}
              accessibilityRole="button"
              accessibilityLabel={`Next: ${next.name}`}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.rowText}>
                Next: <ThemedText type="smallBold">{next.name}</ThemedText>, {next.targetSets} sets of {next.targetReps}
              </ThemedText>
              <ThemedText themeColor="textSecondary">›</ThemedText>
            </Pressable>
          ) : null}
          {progress.isComplete ? (
            <Button label="Finish session" variant="secondary" onPress={() => setView('done')} />
          ) : null}
        </>
      ) : null}

      {view === 'list' ? (
        <>
          {/* Before the exercises, because that is when it is any use. */}
          {warmUp ? (
            <Card style={styles.warmUpCard}>
              <ThemedText type="sectionTitle" themeColor="textSecondary">
                Warm up first
              </ThemedText>
              <ThemedView style={styles.warmUpRow}>
                {warmUp.movements.map((movement) => (
                  <Pressable
                    key={movement}
                    onPress={() => openExercise(movement)}
                    accessibilityRole="link"
                    accessibilityLabel={`${movement}, how to do it`}
                    style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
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
          <Card style={styles.list}>
            {session.map((ex, i) => {
              const done = doneSetsOf(ex.name);
              const status = done
                ? `${done} of ${ex.targetSets} sets`
                : `${ex.targetSets} sets of ${ex.targetReps}`;
              return (
                <Pressable
                  key={ex.name}
                  onPress={() => goTo(i)}
                  accessibilityRole="button"
                  accessibilityLabel={`${ex.name}, ${status}`}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                  <ThemedView style={styles.rowText}>
                    <ThemedText type="defaultBold">{ex.name}</ThemedText>
                    <ThemedText type="small" themeColor={done >= ex.targetSets ? 'goal' : 'textSecondary'}>
                      {status}
                    </ThemedText>
                  </ThemedView>
                  <ThemedText themeColor={i === index ? 'accent' : 'textSecondary'}>{i === index ? 'Now' : '›'}</ThemedText>
                </Pressable>
              );
            })}
          </Card>
          {exercise ? <Button label={`Back to ${exercise.name}`} onPress={() => goTo(index)} variant="secondary" /> : null}
        </>
      ) : null}

      {view === 'done' ? (
        <>
          <ThemedView style={styles.doneHeading}>
            <ThemedText type="subtitle" themeColor="goal">
              {title} done
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {progress.logged} of {progress.total} exercises logged
            </ThemedText>
          </ThemedView>
          {stronger.length > 0 ? (
            <Card style={styles.finishCard}>
              <ThemedText type="smallBold" themeColor="goal">
                Stronger than last time
              </ThemedText>
              {stronger.map((line) => (
                <ThemedText key={line} type="small">
                  {line}
                </ThemedText>
              ))}
            </Card>
          ) : null}
          <Card style={styles.finishCard}>
            <ThemedText type="defaultBold">Feel like a finisher?</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Five to ten minutes of bodyweight work, chosen for you. Entirely optional.
            </ThemedText>
            {/* Ending the workout is a first-class path. That is what makes the finisher optional. */}
            <Button label="Spin for a finisher" onPress={openWheel} disabled={isSaving} />
            <Button label="End workout" variant="secondary" onPress={() => router.push('/')} />
            {wheel ? (
              <FinisherWheel wedges={wheel} onLand={handleLanded} onCancel={() => setWheel(null)} disabled={isSaving} />
            ) : null}
          </Card>
          <Button label="Back to exercises" variant="secondary" onPress={() => setView('list')} />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleButton: { minHeight: 44, justifyContent: 'center' },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  titles: { flexGrow: 1, flexShrink: 1, minWidth: 160 },
  pastDay: { gap: Spacing.two, backgroundColor: 'transparent' },
  dots: { flexDirection: 'row', gap: Spacing.one },
  dot: { flex: 1, height: 6, borderRadius: 3 },
  faded: { opacity: 0.6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 52 },
  rowText: { flex: 1, backgroundColor: 'transparent' },
  list: { gap: Spacing.one },
  link: { minHeight: 44, justifyContent: 'center' },
  doneHeading: { alignItems: 'center' },
  finishCard: { gap: Spacing.two },
  warmUpCard: { gap: Spacing.two },
  // Wrapping, because four movement names do not fit one phone row.
  warmUpRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: Spacing.three,
    rowGap: Spacing.one,
    backgroundColor: 'transparent',
  },
  pressed: { opacity: 0.6 },
});
