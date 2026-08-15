/**
 * Finisher circuits: five to ten minutes of bodyweight work, optionally tacked onto the
 * end of a session by spinning the wheel.
 *
 * Hand-authored, like the exercise library, and for the same reason: it is one person's
 * routine, and editing a table is cheaper than maintaining a generator that would only
 * ever produce this table. Almost all of them use no equipment, so a finisher rarely
 * depends on where you happen to be; the couple that call for a resistance band say so
 * in the blurb and note the bodyweight stand-in.
 *
 * Movements here are plain strings rather than entries in EXERCISE_LIBRARY, deliberately.
 * A 40-second station in a circuit has no load to track, no "last time" worth comparing
 * and no reason to own a detail screen; making each one a catalog exercise would mean
 * roughly fifty new library entries carrying how-to and cue content nobody would read
 * mid-burpee. What gets logged is the circuit, not its parts.
 */

/**
 * What a circuit trains, used to decide which day it can follow.
 *
 * The rule these encode is contrast, not match: finish with what you did not just train.
 * After Push/Pull your pressing and pulling are already at the useful end of their volume,
 * and another five minutes of push-ups is junk volume on tired tissue. Core is the
 * exception that appears nearly everywhere, because it is fresh after all of them.
 */
export type FinisherFocus = 'core' | 'conditioning' | 'upper' | 'lower' | 'mobility';

export interface FinisherStep {
  movement: string;
  seconds: number;
  /** When true, `seconds` is per side, so the step takes twice as long on the clock. */
  perSide?: boolean;
}

export interface Finisher {
  name: string;
  focus: FinisherFocus;
  /** Times through the list. Mobility circuits run once; the rest run twice. */
  rounds: number;
  /** One line on what it is for, shown on the detail screen under the name. */
  blurb: string;
  steps: FinisherStep[];
}

/** Segments on the wheel. Eight is the readable limit -- past that the wedges are too
 *  narrow to label, and the pointer lands somewhere you cannot tell apart from its
 *  neighbour. */
export const WHEEL_WEDGES = 8;

const CIRCUITS: Finisher[] = [
  // ---- Core -------------------------------------------------------------------------
  {
    name: 'Ember',
    focus: 'core',
    rounds: 2,
    blurb: 'A steady midsection burn that never quite goes out. Nothing explosive, nothing skipped.',
    steps: [
      { movement: 'Dead Bug', seconds: 45 },
      { movement: 'Hollow Body Hold', seconds: 30 },
      { movement: 'Side Plank', seconds: 30, perSide: true },
      { movement: 'Bicycle Crunch', seconds: 45 },
      { movement: 'Plank Shoulder Taps', seconds: 45 },
      { movement: 'Hollow Rock', seconds: 30 },
    ],
  },
  {
    name: 'Slow Burn',
    focus: 'core',
    rounds: 2,
    blurb: 'All holds, no reps. Easy to start and very hard to finish — the clock does the work.',
    steps: [
      { movement: 'Plank', seconds: 60 },
      { movement: 'Side Plank', seconds: 40, perSide: true },
      { movement: 'Hollow Body Hold', seconds: 40 },
      { movement: 'Glute Bridge Hold', seconds: 60 },
      { movement: 'Bird Dog', seconds: 30, perSide: true },
    ],
  },
  {
    name: 'Ladder Down',
    focus: 'core',
    rounds: 2,
    blurb: 'Straight-ahead abs, front to back. Ends on the plank so the last minute is honest.',
    steps: [
      { movement: 'Sit-ups', seconds: 45 },
      { movement: 'Leg Raises', seconds: 45 },
      { movement: 'Flutter Kicks', seconds: 30 },
      { movement: 'Russian Twists', seconds: 45 },
      { movement: 'Plank', seconds: 60 },
    ],
  },
  {
    name: 'Tin Man',
    focus: 'core',
    rounds: 2,
    blurb: 'Anti-rotation and anti-extension: bracing against movement rather than making it.',
    steps: [
      { movement: 'Plank Shoulder Taps', seconds: 45 },
      { movement: 'Bird Dog', seconds: 30, perSide: true },
      { movement: 'Dead Bug', seconds: 45 },
      { movement: 'Side Plank Reach-Through', seconds: 30, perSide: true },
      { movement: 'Hollow Body Hold', seconds: 40 },
    ],
  },
  {
    name: 'Last Ten',
    focus: 'core',
    rounds: 2,
    blurb: 'Short intervals, no pauses. The one to land on when you want it over with.',
    steps: [
      { movement: 'Bicycle Crunch', seconds: 30 },
      { movement: 'Leg Raises', seconds: 30 },
      { movement: 'Hollow Rock', seconds: 30 },
      { movement: 'Plank', seconds: 45 },
      { movement: 'Flutter Kicks', seconds: 30 },
      { movement: 'Sit-ups', seconds: 40 },
    ],
  },

  {
    name: 'Live Wire',
    focus: 'core',
    rounds: 2,
    blurb: 'Anti-rotation under load. Best with a light resistance band anchored at chest height; no band, hold the end position instead.',
    steps: [
      { movement: 'Pallof Press', seconds: 30, perSide: true },
      { movement: 'Banded Dead Bug', seconds: 45 },
      { movement: 'Banded Bicycle Crunch', seconds: 30 },
      { movement: 'Plank Band Pull-Through', seconds: 40 },
      { movement: 'Banded Russian Twist', seconds: 30 },
      { movement: 'Hollow Body Hold', seconds: 30 },
    ],
  },

  // ---- Conditioning -----------------------------------------------------------------
  {
    name: 'Afterburner',
    focus: 'conditioning',
    rounds: 2,
    blurb: 'Heart rate up and kept there. Six stations, no rest, straight through twice.',
    steps: [
      { movement: 'High Knees', seconds: 45 },
      { movement: 'Squat Hops', seconds: 30 },
      { movement: 'Mountain Climbers', seconds: 45 },
      { movement: 'Jumping Jacks', seconds: 45 },
      { movement: 'Burpees', seconds: 30 },
      { movement: 'Fast Feet', seconds: 30 },
    ],
  },
  {
    name: 'Chimney',
    focus: 'conditioning',
    rounds: 2,
    blurb: 'Burpees first, while you can still do them properly. It only gets easier from there.',
    steps: [
      { movement: 'Burpees', seconds: 30 },
      { movement: 'Jumping Jacks', seconds: 60 },
      { movement: 'Mountain Climbers', seconds: 45 },
      { movement: 'Skater Hops', seconds: 45 },
      { movement: 'High Knees', seconds: 45 },
    ],
  },
  {
    name: 'Long Fuse',
    focus: 'conditioning',
    rounds: 2,
    blurb: 'Lower intensity, longer intervals. Conditioning on a day your legs already gave.',
    steps: [
      { movement: 'Jumping Jacks', seconds: 60 },
      { movement: 'Shadow Boxing', seconds: 60 },
      { movement: 'Squat to Stand', seconds: 45 },
      { movement: 'Mountain Climbers', seconds: 45 },
      { movement: 'Skater Hops', seconds: 40 },
    ],
  },
  {
    name: 'Static Charge',
    focus: 'conditioning',
    rounds: 2,
    blurb: 'Short bursts with nothing held. Six quick stations that add up faster than they read.',
    steps: [
      { movement: 'Sprinter Lunges', seconds: 45 },
      { movement: 'Squat Hops', seconds: 30 },
      { movement: 'Fast Feet', seconds: 30 },
      { movement: 'Burpees', seconds: 30 },
      { movement: 'High Knees', seconds: 45 },
      { movement: 'Jumping Jacks', seconds: 45 },
    ],
  },
  {
    name: 'Overflow',
    focus: 'conditioning',
    rounds: 2,
    blurb: 'Long intervals, nowhere to hide. The hardest one in the pool.',
    steps: [
      { movement: 'Mountain Climbers', seconds: 60 },
      { movement: 'Burpees', seconds: 45 },
      { movement: 'Squat Hops', seconds: 45 },
      { movement: 'Skater Hops', seconds: 45 },
      { movement: 'High Knees', seconds: 60 },
    ],
  },

  // ---- Upper ------------------------------------------------------------------------
  {
    name: 'Rafters',
    focus: 'upper',
    rounds: 2,
    blurb: 'Pressing and shoulders, bodyweight only. Follows a day that left your arms alone.',
    steps: [
      { movement: 'Push-ups', seconds: 45 },
      { movement: 'Plank Shoulder Taps', seconds: 45 },
      { movement: 'Pike Push-ups', seconds: 30 },
      { movement: 'Arm Circles', seconds: 45 },
      { movement: 'Triceps Dips', seconds: 45 },
    ],
  },
  {
    name: 'Rope Line',
    focus: 'upper',
    rounds: 2,
    blurb: 'Close-grip and feet-elevated pressing — chest and triceps, not more of the rowing you just did.',
    steps: [
      { movement: 'Diamond Push-ups', seconds: 30 },
      { movement: 'Decline Push-ups', seconds: 40 },
      { movement: 'Triceps Dips', seconds: 45 },
      { movement: 'Plank Walkouts', seconds: 45 },
      { movement: 'Push-ups', seconds: 40 },
    ],
  },
  {
    name: 'Slow Press',
    focus: 'upper',
    rounds: 2,
    blurb: 'Tempo work. Fewer reps than it looks, because none of them are fast.',
    steps: [
      { movement: 'Push-ups', seconds: 45 },
      { movement: 'Pike Push-ups', seconds: 30 },
      { movement: 'Triceps Dips', seconds: 45 },
      { movement: 'Superman Hold', seconds: 40 },
      { movement: 'Plank', seconds: 60 },
    ],
  },

  // ---- Lower ------------------------------------------------------------------------
  {
    name: 'Anvil',
    focus: 'lower',
    rounds: 2,
    blurb: 'Legs, unloaded. For the days your upper body did the work and your legs watched.',
    steps: [
      { movement: 'Air Squats', seconds: 60 },
      { movement: 'Reverse Lunges', seconds: 30, perSide: true },
      { movement: 'Glute Bridge', seconds: 45 },
      { movement: 'Wall Sit', seconds: 60 },
      { movement: 'Calf Raises', seconds: 45 },
    ],
  },
  {
    name: 'Step Ladder',
    focus: 'lower',
    rounds: 2,
    blurb: 'One leg at a time, so the strong side cannot cover for the other.',
    steps: [
      { movement: 'Split Squat', seconds: 30, perSide: true },
      { movement: 'Air Squats', seconds: 45 },
      { movement: 'Single-Leg Glute Bridge', seconds: 30, perSide: true },
      { movement: 'Wall Sit', seconds: 45 },
      { movement: 'Calf Raises', seconds: 40 },
    ],
  },
  {
    name: 'Quiet Legs',
    focus: 'lower',
    rounds: 2,
    blurb: 'Holds and slow reps, no jumping. Legs that are tired rather than beaten up.',
    steps: [
      { movement: 'Wall Sit', seconds: 60 },
      { movement: 'Glute Bridge Hold', seconds: 60 },
      { movement: 'Reverse Lunges', seconds: 30, perSide: true },
      { movement: 'Calf Raises', seconds: 45 },
      { movement: 'Air Squats', seconds: 45 },
    ],
  },

  {
    name: 'Side Track',
    focus: 'lower',
    rounds: 2,
    blurb: 'Glute activation in the plane squats and lunges skip. A mini band around the ankles helps; without one, lean the reps toward the top of each range instead.',
    steps: [
      { movement: 'Lateral Band Walk', seconds: 40 },
      { movement: 'Banded Glute Bridge', seconds: 45 },
      { movement: 'Monster Walk', seconds: 30 },
      { movement: 'Clamshells', seconds: 30, perSide: true },
      { movement: 'Banded Squat', seconds: 45 },
    ],
  },

  // ---- Mobility ---------------------------------------------------------------------
  // One round rather than two: a stretch held twice is not twice as useful, and these are
  // meant to leave you looser than they found you.
  {
    name: 'Cool Down',
    focus: 'mobility',
    rounds: 1,
    blurb: 'Hips, hamstrings and spine, held long enough to matter. The obvious one after a run.',
    steps: [
      { movement: 'Standing Hamstring Stretch', seconds: 45, perSide: true },
      { movement: 'Couch Stretch', seconds: 45, perSide: true },
      { movement: 'Cat-Cow', seconds: 60 },
      { movement: '90/90 Hip Switches', seconds: 45 },
      { movement: 'Thoracic Rotations', seconds: 40, perSide: true },
    ],
  },
  {
    name: 'Unwind',
    focus: 'mobility',
    rounds: 1,
    blurb: 'Ankles up. Starts at the ground, because that is usually where the stiffness is.',
    steps: [
      { movement: 'Deep Squat Hold', seconds: 60 },
      { movement: 'Ankle Rocks', seconds: 40, perSide: true },
      { movement: 'Standing Quad Stretch', seconds: 45, perSide: true },
      { movement: 'Shoulder Dislocates', seconds: 45 },
      { movement: 'Cat-Cow', seconds: 60 },
    ],
  },
  {
    name: 'Reset',
    focus: 'mobility',
    rounds: 1,
    blurb: 'Spine and hips, slow. Nothing here should be hard; that is rather the point.',
    steps: [
      { movement: 'Cat-Cow', seconds: 60 },
      { movement: 'Thoracic Rotations', seconds: 45, perSide: true },
      { movement: '90/90 Hip Switches', seconds: 60 },
      { movement: 'Standing Hamstring Stretch', seconds: 40, perSide: true },
      { movement: 'Deep Squat Hold', seconds: 60 },
    ],
  },
];

export const FINISHERS: Readonly<Record<string, Finisher>> = Object.fromEntries(
  CIRCUITS.map((circuit) => [circuit.name, circuit])
);

/**
 * Which focuses each workout type can finish with.
 *
 * Tags and a filter rather than one pool per workout type. A circuit that works after both
 * Posterior and a run gets written once instead of twice and then drifting apart when one
 * copy is edited, and adding a workout type later costs a line here rather than eight new
 * circuits.
 *
 * Rest days are absent on purpose: no entry means no wheel.
 */
export const FINISHER_FOCUS_BY_PROGRAM: Readonly<Record<string, readonly FinisherFocus[]>> = {
  // Nothing is fresh after a full-body session, so: core, or pure conditioning.
  'Full Body': ['core', 'conditioning'],
  // Posterior chain and legs are done. Upper body is not.
  Posterior: ['core', 'upper', 'conditioning'],
  // Pressing and pulling are done. Legs are not.
  'Push/Pull': ['core', 'lower', 'conditioning'],
  // More cardio after a run is the one combination that helps least.
  Run: ['core', 'mobility'],
  // A light day, so the finisher can be anything that is not more of the same.
  Mobility: ['core', 'conditioning'],
  // You just did core.
  Core: ['conditioning', 'mobility'],
};

export function finisherByName(name: string | null | undefined): Finisher | null {
  if (!name) return null;
  return FINISHERS[name] ?? null;
}

/** Total seconds on the clock, per-side steps counted for both sides and the whole thing
 *  multiplied by the round count. */
export function finisherDurationSec(circuit: Finisher): number {
  const perRound = circuit.steps.reduce((total, step) => total + step.seconds * (step.perSide ? 2 : 1), 0);
  return perRound * circuit.rounds;
}

/**
 * Every circuit a given workout type is allowed to finish with.
 *
 * Returns empty for a rest day, and for any label it does not recognize -- retired program
 * names still sit in your history, and an unknown one should hide the feature rather than
 * throw.
 */
export function finishersFor(workoutType: string | null | undefined): Finisher[] {
  if (!workoutType) return [];
  const focuses = FINISHER_FOCUS_BY_PROGRAM[workoutType];
  if (!focuses) return [];
  return CIRCUITS.filter((circuit) => focuses.includes(circuit.focus));
}

/**
 * Picks the wedges for one wheel.
 *
 * Two independent random steps, and both are real: which circuits appear is drawn from the
 * eligible pool, then the spin picks uniformly among what is showing. The alternative --
 * choosing the winner first and dressing the other seven wedges around it -- would make
 * the wheel theatre, and a wheel you cannot trust is worse than a list.
 *
 * `random` is injected so the draw can be tested rather than hoped about.
 */
export function drawWheel(pool: readonly Finisher[], random: () => number = Math.random): Finisher[] {
  // Copy before shuffling: the pool comes straight from the module-level array.
  const remaining = [...pool];
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }
  return remaining.slice(0, WHEEL_WEDGES);
}
