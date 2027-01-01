import { differenceInCalendarDays, parseISO } from 'date-fns';

import type { DailyEntry } from '@/db/schema';

import {
  CALORIE_FLOOR,
  type MacroTargets,
  type TrainingPhase,
  calculateTargets,
  trainingPhase,
  weightForTargets,
} from '@/lib/targets';
import { DEFAULT_TRAINING_DAYS, plannedSessionDays } from '@/lib/schedule';
import {
  type NonNegotiable,
  SOLID_ADHERENCE_DAYS,
  type WeeklySummary,
  allWeeklySummaries,
  completedWeeks,
  entriesInWeek,
  lowEnergyDayCount,
  lowSleepQualityDayCount,
  nextRunCeiling,
  nonNegotiables,
  proteinAdherencePct,
  runRamp,
  totalLoad,
  workoutCompletion,
} from '@/lib/weekly';

/** The cut the weekly review suggests, as a calorie change per day: the larger first. */
const CUT_RANGE_CAL = [-150, -100] as const;
/** The trim suggested at maintenance and in a surplus. */
const TRIM_RANGE_CAL = [-200, -100] as const;

/**
 * A hold, in place of a cut or trim whose largest end would take the target under the calorie floor,
 * or null when it would not (or the target is not known). Held rather than shrunk: a smaller cut would
 * be a different suggestion from the one the rules justify, and there are other causes worth looking at.
 */
function floorHold(
  calorieTarget: number | null,
  range: readonly [number, number],
  lead: string,
  next: string,
  verb = 'a cut'
): CalorieSuggestion | null {
  if (calorieTarget == null || calorieTarget + range[0] >= CALORIE_FLOOR) return null;
  const largest = -range[0];
  const under = calorieTarget < CALORIE_FLOOR;
  const reason = under
    ? `your target is ${calorieTarget} cal, already under the ${CALORIE_FLOOR} cal floor this plan avoids`
    : `your target is ${calorieTarget} cal, and ${verb} of up to ${largest} cal would take it under the ${CALORIE_FLOOR} cal floor this plan avoids`;
  return {
    kind: 'hold',
    deltaRange: null,
    headline: under ? 'Hold — you are under your calorie floor' : 'Hold — near your calorie floor',
    rationale: `${lead}, but ${reason}. Hold here; ${next}, check that your logging is complete and look at activity and sleep before eating less. The review will keep holding while the target is this close to the floor; the target follows the deficit you set in Settings.`,
  };
}

/**
 * The fewest weigh-ins a week may stand on before its average is compared with another's.
 *
 * Weight moves a pound or two overnight on water and salt alone, which is why the app reads the
 * weekly average and never a single morning. A "week" averaged from one weigh-in is that single
 * morning again, and a change between two such weeks can be nothing but noise -- enough to
 * suggest a cut or an increase. Three of seven is the least that still smooths a bad morning.
 */
const MIN_WEIGH_INS_PER_WEEK = 3;

/** A week's change counts as "flat" within this much noise, in lb. A fortnight of weeks that are each
 *  inside it is a stall in the cut phase, whichever way they lean -- unless the two average a loss of
 *  this much, which is losing at pace (so two weeks of exactly -0.5 are on pace, and a week at -0.5
 *  beside one at 0 is still a stall). The band's edge is a definition, and this is where it bites. */
const FLAT_WEEK_LB = 0.5;
/** Losing faster than this per week risks muscle loss, per the tracking system's rules. */
const FAST_LOSS_LB_PER_WEEK = 1.5;
/**
 * The band worth gaining in, per week.
 *
 * Below the floor the surplus is not producing anything and is probably not real. Above the
 * ceiling it is outrunning what can be built with it and the extra is mostly fat. Both are
 * narrower than the cutting thresholds because a surplus is a smaller number to begin with
 * -- reusing FLAT_WEEK_LB here would have called a textbook lean-gain rate a stall.
 */
const SURPLUS_FLOOR_LB_PER_WEEK = 0.2;
const SURPLUS_CEILING_LB_PER_WEEK = 1;

const SOLID_ADHERENCE_PCT = Math.round((SOLID_ADHERENCE_DAYS / 7) * 100);
/**
 * Waist loss, in inches, big enough to be a measurement rather than tape noise.
 *
 * A quarter inch is about what a tape resolves on a soft edge with any repeatability.
 * Below this the reading tells you nothing, and treating it as progress would suppress a
 * calorie cut on the strength of how you happened to hold the tape.
 */
const MEANINGFUL_WAIST_LOSS_IN = 0.25;

/** This many low-energy days in a week means sleep/stress is the problem, not calories. */
const LOW_ENERGY_DAYS_TRIGGER = 3;

export interface CalorieSuggestion {
  kind: 'cut' | 'add' | 'hold' | 'insufficient-data';
  /** Signed cal/day range to apply, e.g. [-150, -100]. Null when nothing is suggested. */
  deltaRange: readonly [number, number] | null;
  headline: string;
  rationale: string;
}

export interface WeeklyReviewInputs {
  /** The day the review is being run. The week containing it is excluded as in-progress. */
  asOfDate: string;
  firstEntryDate: string | null;
  heightInches: number | null;
  age: number | null;
  deficitCalories: number | null;
  startWeight: number | null;
  /** Dates with lift entries, so a logged session counts as a completed workout even if
   *  the day was never tagged on the Log screen. */
  liftDates?: readonly string[];
  /** Weekday numbers you intend to train. Only its length is used here -- the review asks
   *  how many sessions you meant to do, never which days they landed on, because a session
   *  moved from Monday to Tuesday is not a missed session. */
  trainingDays?: readonly number[];
  /** Weekday numbers you intend to run. Counted alongside the training days, because a run
   *  is a session -- unlike Mobility, which deliberately does not count. Unioned with them
   *  rather than added, since a day you both lift and run is still one logged session. */
  runDays?: readonly number[];
}

export interface WeeklyReview {
  week: WeeklySummary;
  adherencePct: number | null;
  lowEnergyDays: number;
  lowSleepQualityDays: number;
  /** Days you marked as "life happened". Context only -- deliberately absent from every
   *  adherence denominator, so the percentages stay honest. */
  lifeHappenedDays: number;
  /** Set only when the week's running jumped; see `runRamp`. */
  runRamp: ReturnType<typeof runRamp>;
  load: ReturnType<typeof totalLoad>;
  /** See `nextRunCeiling`. */
  runCeiling: number | null;
  nonNegotiables: NonNegotiable[];
  workouts: ReturnType<typeof workoutCompletion>;
  /** Targets from today's trend weight, for showing what a suggestion would change. */
  currentTargets: MacroTargets | null;
  suggestion: CalorieSuggestion;
}

/**
 * Assembles everything the weekly review shows for the most recent *completed* week, or
 * null when no week has finished yet.
 *
 * Lives here rather than in the screen so the rules stay testable: which week is reviewed,
 * which weight each target is computed from, and how the suggestion is reached are all
 * decisions worth pinning down independently of any UI.
 */
export function buildWeeklyReview(entries: DailyEntry[], inputs: WeeklyReviewInputs): WeeklyReview | null {
  const weeks = completedWeeks(allWeeklySummaries(entries, inputs.asOfDate), inputs.asOfDate);
  if (weeks.length === 0) return null;

  const week = weeks[0];
  const macroInputs = {
    heightInches: inputs.heightInches,
    age: inputs.age,
    deficitCalories: inputs.deficitCalories,
  };

  // Adherence is judged against the protein target that applied *during that week*, which
  // follows from that week's average weight -- not from today's, which has since moved.
  const weekTargets = calculateTargets({ ...macroInputs, weightLb: week.avgWeight });
  const currentTargets = calculateTargets({
    ...macroInputs,
    weightLb: weightForTargets(entries, inputs.asOfDate, inputs.firstEntryDate, inputs.startWeight),
  });

  const adherencePct = proteinAdherencePct(entries, week.weekStart, weekTargets?.proteinTarget ?? null);
  const lowEnergyDays = lowEnergyDayCount(entries, week.weekStart);
  const lowSleepQualityDays = lowSleepQualityDayCount(entries, week.weekStart);
  // Lift days and run days, unioned rather than summed -- a day you do both still carries
  // one workout type and can only be logged as one session.
  const plannedSessions = plannedSessionDays(inputs.trainingDays ?? DEFAULT_TRAINING_DAYS, inputs.runDays ?? []);

  return {
    week,
    adherencePct,
    lowEnergyDays,
    lowSleepQualityDays,
    lifeHappenedDays: entriesInWeek(entries, week.weekStart).filter((e) => e.lifeHappened).length,
    runRamp: runRamp(entries, week.weekStart, inputs.liftDates ?? [], inputs.firstEntryDate),
    runCeiling: nextRunCeiling(entries, week.weekStart, inputs.liftDates ?? [], inputs.firstEntryDate),
    load: totalLoad(entries, week.weekStart, inputs.liftDates ?? [], inputs.firstEntryDate),
    nonNegotiables: nonNegotiables(
      entries,
      week.weekStart,
      weekTargets,
      inputs.liftDates ?? [],
      plannedSessions
    ),
    currentTargets,
    workouts: workoutCompletion(
      entries,
      week.weekStart,
      inputs.liftDates ?? [],
      plannedSessions
    ),
    suggestion: suggestCalorieAdjustment(weeks, {
      adherencePct,
      lowEnergyDays,
      lowSleepQualityDays,
      phase: trainingPhase(inputs.deficitCalories),
      calorieTarget: currentTargets?.calorieTarget ?? null,
    }),
  };
}

/**
 * The rules once you are no longer trying to lose.
 *
 * Kept apart from the cutting rules rather than folded in, because the same fortnight means
 * opposite things in the two phases: flat while cutting is a stall to fix, and flat while
 * maintaining is the plan working. Running both through one set of thresholds is how the
 * engine came to answer "consider a small cut" to someone deliberately holding steady.
 */
function steadyStateSuggestion(
  phase: TrainingPhase,
  avgChange: number,
  calorieTarget: number | null
): CalorieSuggestion {
  if (phase === 'maintain') {
    if (avgChange <= -FLAT_WEEK_LB) {
      return {
        kind: 'add',
        deltaRange: [100, 200],
        headline: 'Eat a little more',
        rationale: `Down ${Math.abs(avgChange).toFixed(1)} lb/week on average. At maintenance that means the target is set below what you actually burn — however slow the drift, it is still a deficit.`,
      };
    }
    if (avgChange >= FLAT_WEEK_LB) {
      const held = floorHold(calorieTarget, TRIM_RANGE_CAL, `Up ${avgChange.toFixed(1)} lb/week`, 'if the scale keeps rising', 'a trim');
      if (held) return held;
      return {
        kind: 'cut',
        deltaRange: [TRIM_RANGE_CAL[0], TRIM_RANGE_CAL[1]],
        headline: 'Trim it back a little',
        rationale: `Up ${avgChange.toFixed(1)} lb/week on average. A small reduction should settle it without turning maintenance into another cut.`,
      };
    }
    return {
      kind: 'hold',
      deltaRange: null,
      headline: 'Holding — nothing to change',
      rationale: 'Weight is steady across two weeks, which is exactly what maintenance is meant to look like. Progress now shows up in the gym rather than on the scale.',
    };
  }

  // Surplus. Past about a pound a week the extra is mostly fat whatever the training looks
  // like, and nothing at all means the surplus is not real.
  if (avgChange >= SURPLUS_CEILING_LB_PER_WEEK) {
    const held = floorHold(calorieTarget, TRIM_RANGE_CAL, `Up ${avgChange.toFixed(1)} lb/week`, 'if the scale keeps rising', 'a trim');
    if (held) return held;
    return {
      kind: 'cut',
      deltaRange: [TRIM_RANGE_CAL[0], TRIM_RANGE_CAL[1]],
      headline: 'Gaining faster than you can use',
      rationale: `Up ${avgChange.toFixed(1)} lb/week. Past about ${SURPLUS_CEILING_LB_PER_WEEK} lb/week the extra is mostly fat regardless of how the training is going.`,
    };
  }
  if (avgChange < SURPLUS_FLOOR_LB_PER_WEEK) {
    return {
      kind: 'add',
      deltaRange: [100, 200],
      headline: 'Eat a little more',
      rationale: 'Barely moving across two weeks on a surplus, which means the surplus is not one. Add calories until the scale does something.',
    };
  }
  return {
    kind: 'hold',
    deltaRange: null,
    headline: 'Stay the course',
    rationale: `Up ${avgChange.toFixed(1)} lb/week, which is about the rate worth gaining at. No change needed.`,
  };
}

/** "up 0.8 lb" / "down 0.7 lb" / "no change", for a weekly change. A week that rounds to zero at
 *  the precision shown says so, rather than being "up 0.0 lb" -- a sign on nothing. */
function signedLb(change: number): string {
  if (Number(change.toFixed(1)) === 0) return 'no change';
  return `${change < 0 ? 'down' : 'up'} ${Math.abs(change).toFixed(1)} lb`;
}

function capitalize(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/**
 * A two-week average for the "too close to call" hold, to the hundredth: this message sits
 * inside the half-pound band, so at one decimal an average of 0.46 would print as the 0.5 it
 * is said to be inside. One that rounds to zero at the precision the weeks are shown at is
 * "no net change" rather than a signed zero.
 */
function averagePhrase(avg: number): string {
  if (Number(avg.toFixed(1)) === 0) return 'no net change';
  return `average ${avg < 0 ? 'down' : 'up'} ${Math.abs(avg).toFixed(2)} lb a week`;
}

export interface AdjustmentContext {
  /** Protein adherence for the week under review, or null when no target is set. */
  adherencePct: number | null;
  /** Days rated below 3 on the energy scale (see `lowEnergyDayCount`). */
  lowEnergyDays: number;
  /** Nights rated below 3 on the sleep-quality scale (see `lowSleepQualityDayCount`). */
  lowSleepQualityDays: number;
  /** Which way you are trying to move. Defaults to cutting, which is what every caller
   *  meant before phases existed. */
  phase?: TrainingPhase;
  /** The daily calorie target now, or null when it cannot be worked out. The cut, and the maintenance
   *  and surplus trims, read it: one that would take it under `CALORIE_FLOOR` is held instead. Unknown
   *  means no check. */
  calorieTarget?: number | null;
}

/**
 * The tracking system's adjustment rules, as a suggestion the user approves rather than an
 * automatic change. Takes *completed* weeks, most recent first (see `completedWeeks`).
 *
 * Rule precedence matters and is deliberate:
 *   1. Losing too fast wins outright -- adding calories back is protective, and low energy
 *      alongside fast loss corroborates it rather than contradicting it.
 *   2. Low energy then blocks any *cut*. Per the rules, "if energy/mood is consistently low,
 *      don't touch calories, look at sleep and stress first" -- cutting into a sleep problem
 *      makes it worse, and a stall caused by wrecked sleep won't respond to fewer calories.
 *   3. A flat scale with a shrinking waist is recomposition, not a stall, and blocks the cut
 *      too. It sits above the adherence gate deliberately: adherence is a process metric,
 *      while the tape is the outcome that process exists to produce, so evidence of the
 *      result outranks evidence of the effort.
 *   4. Only then does a genuine stall justify cutting: two weeks each inside the flat band,
 *      or the scale climbing by half a pound a week or more on average. Climbing runs through
 *      the same tape and adherence gates and says "up", never "flat". Losing half a pound a
 *      week or more on average is on pace; weeks that disagree with an average inside the
 *      band are too close to call, and claim nothing either way.
 *
 * Which weeks it reads: exactly the last two, consecutive, each change standing on at least
 * `MIN_WEIGH_INS_PER_WEEK` weigh-ins at both ends. That gate sits in front of every rule,
 * the protective fast-loss one included -- one weigh-in can show pounds gone on water alone,
 * and a rule that fired on it would be advising from noise. The cost is that someone who
 * weighs in rarely is told they need more weigh-ins, whichever way the scale is moving.
 *
 * Note: the rules also list "strength declining across multiple sessions" as a trigger to eat
 * more. That needs lift-history analysis and is deliberately not implemented here rather than
 * approximated -- weight trend alone drives this for now.
 */
export function suggestCalorieAdjustment(
  weeks: WeeklySummary[],
  { adherencePct, lowEnergyDays, lowSleepQualityDays, phase = 'cut', calorieTarget = null }: AdjustmentContext
): CalorieSuggestion {
  // The last two completed weeks, exactly. Not the last two that happen to have a weight: a
  // suggestion is a statement about the weeks just ended, and reaching back past blank ones for
  // an older trend would answer a question nobody asked about a month that is over.
  const recent = weeks.slice(0, 2);
  const wellSampled = (w: WeeklySummary) =>
    w.changeFromPriorWeek != null &&
    w.weighIns >= MIN_WEIGH_INS_PER_WEEK &&
    w.priorWeighIns >= MIN_WEIGH_INS_PER_WEEK;
  // Consecutive, whatever the caller passed: a list with the middle week filtered out would
  // otherwise read as two adjacent ones.
  const consecutive =
    recent.length === 2 &&
    differenceInCalendarDays(parseISO(recent[0].weekStart), parseISO(recent[1].weekStart)) === 7;
  if (!consecutive || recent.some((w) => w.changeFromPriorWeek == null)) {
    return {
      kind: 'insufficient-data',
      deltaRange: null,
      headline: 'Not enough history yet',
      rationale: 'Two complete weeks in a row, each with weigh-ins to compare against the week before it, are needed before a trend means anything.',
    };
  }
  if (!recent.every(wellSampled)) {
    // The weeks are there; they are just too thinly weighed to average. Said as that, with the
    // counts, so it is clear what would fix it. The three counts are the three weeks the two
    // changes stand on.
    return {
      kind: 'insufficient-data',
      deltaRange: null,
      headline: 'Not enough weigh-ins',
      rationale: `Each of the last two weeks, and the one before them, needs at least ${MIN_WEIGH_INS_PER_WEEK} weigh-ins to average. Last week had ${recent[0].weighIns}, the week before ${recent[1].weighIns}, and the week before that ${recent[1].priorWeighIns}.`,
    };
  }

  // A change is a difference of two averages, so what History shows as -0.5 arrives as
  // -0.4999999999999716 or -0.5000000000000284. Rounded to a tenth first, as History shows it, so the
  // boundaries below are decided by the figure on screen and not by floating-point noise.
  const changes = recent.map((w) => Number((w.changeFromPriorWeek as number).toFixed(1)));
  // The mean of two tenths is exact to a hundredth, but -1.4 and 0.4 average to -0.49999999999999994 in
  // floating point. Fixed to that hundredth, the boundaries see the mean the two rounded weeks really have.
  const avgChange = Number((changes.reduce((sum, c) => sum + c, 0) / changes.length).toFixed(2));

  if (avgChange <= -FAST_LOSS_LB_PER_WEEK) {
    return {
      kind: 'add',
      deltaRange: [100, 150],
      headline: 'Eat a little more',
      rationale: `Averaging ${Math.abs(avgChange).toFixed(1)} lb/week over the last two weeks, faster than the ${FAST_LOSS_LB_PER_WEEK} lb/week ceiling. Adding calories back protects muscle and strength.`,
    };
  }

  // Energy and sleep quality are two readings of the same underlying problem, so either
  // one alone is enough to block a cut. The rationale names only what actually fired --
  // being told to fix your sleep on a week you slept fine would read as noise.
  const causes = [
    lowEnergyDays >= LOW_ENERGY_DAYS_TRIGGER ? `energy was low on ${lowEnergyDays} days` : null,
    lowSleepQualityDays >= LOW_ENERGY_DAYS_TRIGGER ? `you slept badly on ${lowSleepQualityDays} nights` : null,
  ].filter((c): c is string => c != null);

  if (causes.length > 0) {
    const joined = causes.join(' and ');
    return {
      kind: 'hold',
      deltaRange: null,
      headline: 'Hold — look at sleep and stress first',
      rationale: `${capitalize(joined)} this week. When that happens, sleep and stress are usually the real driver, not calories. Cutting further here tends to make both worse.`,
    };
  }

  if (phase !== 'cut') return steadyStateSuggestion(phase, avgChange, calorieTarget);

  // A stall: every week within the band, and not already losing at pace on average. Two weeks at exactly
  // -0.5 are losing half a pound a week and are on pace, however the band's edge is drawn for one week.
  const isFlat = changes.every((c) => Math.abs(c) <= FLAT_WEEK_LB) && avgChange > -FLAT_WEEK_LB;
  // Up by half a pound a week or more on average is not flat and not noise: the deficit is not
  // showing on the scale. It goes through the same gates as a stall -- the tape, then adherence
  // -- and gets its own words, because "flat" would be untrue and "on track" worse.
  const isRising = !isFlat && avgChange >= FLAT_WEEK_LB;
  // The largest cut on offer would take the target under the floor the Settings screen warns about.
  // Known here so the holds ahead of it do not promise a cut the next review will hold anyway.
  const atFloor = calorieTarget != null && calorieTarget + CUT_RANGE_CAL[0] < CALORIE_FLOOR;

  if (isFlat || isRising) {
    const weight = isFlat ? 'Weight is flat' : `Weight is up ${avgChange.toFixed(1)} lb/week`;
    // Read from the week under review, not an older one: a waist that shrank a fortnight
    // ago says nothing about the stall being examined now.
    const waistChange = recent[0].waistChangeFromPriorWeek;
    if (waistChange != null && waistChange <= -MEANINGFUL_WAIST_LOSS_IN) {
      const waist = `your waist is down ${String(Number(Math.abs(waistChange).toFixed(2)))} in`;
      return {
        kind: 'hold',
        deltaRange: null,
        headline: 'Hold — the tape is moving',
        rationale: isFlat
          ? `Weight is flat, but ${waist}. That is recomposition, not a stall: you are losing fat and holding muscle, which is the outcome this plan is built for. Cutting now would be treating a problem you do not have.`
          : `${weight}, but ${waist}. Hold and see whether the scale follows next week before cutting into it.`,
      };
    }

    // No height or age: no protein target to judge adherence by, and no calorie target to check a cut
    // against the floor. Unknown is not solid, so no cut is offered from it.
    if (adherencePct == null) {
      return {
        kind: 'hold',
        deltaRange: null,
        headline: 'Hold — add your height and age',
        rationale: `${weight}, but without your height and age there is no protein target to judge adherence by and no calorie target to cut from. Add them in Settings and the next review can say whether a cut is due.`,
      };
    }
    if (adherencePct < SOLID_ADHERENCE_PCT) {
      return {
        kind: 'hold',
        deltaRange: null,
        headline: 'Hold — tighten adherence first',
        rationale: `${weight}, but you hit protein on fewer than ${SOLID_ADHERENCE_DAYS} of 7 days (${adherencePct}%). Hit the targets you already have for a week${atFloor ? '.' : ' before cutting calories further.'}`,
      };
    }
    const held = floorHold(calorieTarget, CUT_RANGE_CAL, weight, isFlat ? 'if the scale stays put' : 'if the scale keeps rising');
    if (held) return held;
    return {
      kind: 'cut',
      deltaRange: [CUT_RANGE_CAL[0], CUT_RANGE_CAL[1]],
      headline: 'Consider a small cut',
      rationale: isFlat
        ? 'Flat for two straight weeks with solid adherence. A 100-150 cal/day reduction should restart the trend.'
        : `Up ${avgChange.toFixed(1)} lb/week on average over two weeks with solid adherence, so the deficit is not showing on the scale. A 100-150 cal/day reduction should restart the trend.`,
    };
  }

  // Losing at least the half pound that counts as moving: the one case where "on pace" is true.
  if (avgChange <= -FLAT_WEEK_LB) {
    return {
      kind: 'hold',
      deltaRange: null,
      headline: 'Stay the course',
      rationale: `Down ${Math.abs(avgChange).toFixed(1)} lb/week on average, which is right where it should be. No change needed.`,
    };
  }

  // What is left: the weeks disagree and their average sits inside the band where week-to-week
  // noise lives. Neither a stall nor progress can honestly be claimed, so the numbers are shown.
  return {
    kind: 'hold',
    deltaRange: null,
    headline: 'Hold — too close to call',
    rationale: `${capitalize(signedLb(changes[0]))} last week and ${signedLb(changes[1])} the week before: ${averagePhrase(avgChange)}, inside the half pound where ordinary swings live. Give it another week before changing calories.`,
  };
}
