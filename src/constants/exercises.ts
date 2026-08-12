/**
 * The training programs, in the order they are assigned across your chosen days.
 *
 * Three, from the workout catalog. Above three training days a week they simply cycle --
 * nothing needs a fourth. Names are short because they are read on a segmented control
 * between sets; the detail screen carries the explanation.
 */
export const PROGRAMS = ['Full Body', 'Posterior', 'Push/Pull'] as const;
export type ProgramName = (typeof PROGRAMS)[number];

/**
 * Program names written by earlier versions of the app.
 *
 * Kept so weeks logged under the old 4-day upper/lower split still count as trained. Drop
 * these and your training history silently rewrites itself to zero sessions a week.
 */
export const RETIRED_PROGRAMS = ['Upper 1', 'Lower 1', 'Upper 2', 'Lower 2'] as const;

/** What the second input on the Lifting screen is actually measuring. */
export type Metric = 'reps' | 'time' | 'distance';

export interface Exercise {
  name: string;
  metric: Metric;
  /** False for movements where a load field could only ever be left blank. */
  tracksLoad: boolean;
  /** How to perform it, for a set you have not done before. */
  how: string;
  /** The common way it goes wrong -- the thing worth checking mid-set. */
  watch: string;
}

/**
 * Every exercise the app knows, keyed by name.
 *
 * Separate from the programs on purpose. An exercise's instructions belong to the movement,
 * not to its appearance in one program: once variations B and C land, the same movement
 * shows up in several places and should not carry three copies of its own description.
 *
 * `name` is also the join key for lift history, so these strings are load-bearing -- see
 * EXERCISE_RENAMES for what happens when one has to change.
 */
export const EXERCISE_LIBRARY: Record<string, Exercise> = {
  'RDL (DB)': {
    name: 'RDL (DB)',
    metric: 'reps',
    tracksLoad: true,
    how: 'Stand holding dumbbells at your thighs. Push your hips back and let the weights travel down your legs, keeping a soft bend in the knee, until you feel a stretch in your hamstrings. Drive your hips forward to stand.',
    watch: 'This is a hinge, not a squat — the movement comes from your hips travelling backwards, not your knees bending. Stop lowering when your back would otherwise round.',
  },
  'Goblet Squat': {
    name: 'Goblet Squat',
    metric: 'reps',
    tracksLoad: true,
    how: 'Hold one dumbbell vertically against your chest. Sit straight down between your hips, keeping your elbows inside your knees, then drive back up through your midfoot.',
    watch: 'The weight at your chest should keep your torso upright. If you find yourself leaning forward to make the rep, the load is too heavy for the depth you are asking for.',
  },
  'Barbell Bench Press': {
    name: 'Barbell Bench Press',
    metric: 'reps',
    tracksLoad: true,
    how: 'Lie flat with your eyes under the bar, feet planted. Lower the bar to your lower chest under control, then press back up and slightly back towards your shoulders.',
    watch: 'Keep your shoulder blades pulled together and down into the bench throughout. Letting them roll forward at the bottom is what turns this into a shoulder problem.',
  },
  'Bent Over DB Row': {
    name: 'Bent Over DB Row',
    metric: 'reps',
    tracksLoad: true,
    how: 'Hinge forward to roughly 45 degrees with dumbbells hanging. Row both to your ribs, leading with your elbows, then lower under control.',
    watch: 'Your torso angle should not change as you row. Standing up slightly to finish each rep means your legs are doing what your back was meant to.',
  },
  'Band Standing Rotation': {
    name: 'Band Standing Rotation',
    metric: 'reps',
    tracksLoad: false,
    how: 'Anchor a band at chest height and stand side-on with arms extended. Rotate away from the anchor, turning through your ribs and hips, then return slowly.',
    watch: 'Rotate your whole torso rather than swinging your arms across a fixed trunk. Your back foot should pivot as you turn, exactly as it would in a golf swing.',
  },
  Plank: {
    name: 'Plank',
    metric: 'time',
    tracksLoad: false,
    how: 'Forearms under your shoulders, body in one line from head to heels. Squeeze your glutes and brace your stomach as though about to be pushed, and breathe normally.',
    watch: 'Hips sagging or riding up both mean the brace has gone. End the set when the line breaks rather than holding a broken position for the clock.',
  },

  'Barbell Deadlift': {
    name: 'Barbell Deadlift',
    metric: 'reps',
    tracksLoad: true,
    how: 'Bar over midfoot, shins close. Hinge to grip it, take the slack out of the bar, then push the floor away and stand tall. Lower by pushing your hips back first.',
    watch: 'Your hips and shoulders should rise together. Hips shooting up first leaves your back to finish the lift on its own — the single most common way this hurts people.',
  },
  'Walking Lunge w/ DBs': {
    name: 'Walking Lunge w/ DBs',
    metric: 'reps',
    tracksLoad: true,
    how: 'Dumbbells at your sides. Step forward and lower until your back knee is just above the floor, then drive through your front heel into the next step.',
    watch: 'Keep your torso upright and your front knee tracking over your toes. A short step turns this into a knee exercise; a long one into a hip exercise.',
  },
  'Single Arm DB Row': {
    name: 'Single Arm DB Row',
    metric: 'reps',
    tracksLoad: true,
    how: 'Brace your free hand on a bench with your torso roughly parallel to the floor. Row the dumbbell to your hip, pause, and lower it fully until you feel the stretch.',
    watch: 'Do not let your torso rotate open as you pull. The reps that feel easiest are usually the ones where your shoulder has twisted towards the ceiling.',
  },
  'Med Ball Rotational Throw': {
    name: 'Med Ball Rotational Throw',
    metric: 'reps',
    tracksLoad: false,
    how: 'Stand side-on to a wall, ball at your ribs. Push off your back foot, rotate through your hips, and throw hard into the wall. Catch or collect and reset.',
    watch: 'Speed is the point, not the weight of the ball. If you can do these slowly and in control, the ball is too heavy to be training power.',
  },
  'Band Pull-Aparts': {
    name: 'Band Pull-Aparts',
    metric: 'reps',
    tracksLoad: false,
    how: 'Hold a band at shoulder height with straight arms. Pull it apart until it touches your chest, squeezing your shoulder blades together, then return slowly.',
    watch: 'Keep your ribs down and your shoulders away from your ears. Shrugging turns a mid-back exercise into a neck one.',
  },
  'Farmer Carry': {
    name: 'Farmer Carry',
    metric: 'distance',
    tracksLoad: true,
    how: 'Pick up a heavy dumbbell in each hand, stand tall, and walk. Short controlled steps, shoulders back, breathing steadily.',
    watch: 'Grip usually fails before anything else, which is fine — but set the weights down deliberately rather than dropping them once it goes.',
  },

  'Standing OHP (barbell)': {
    name: 'Standing OHP (barbell)',
    metric: 'reps',
    tracksLoad: true,
    how: 'Bar on your front shoulders, hands just outside them, feet under your hips. Move your head back slightly and press straight up, finishing with the bar over your ears.',
    watch: 'Squeeze your glutes and brace your stomach so the press does not become a standing back arch. If you have to lean back to finish, the weight is too heavy.',
  },
  'Pull-ups': {
    name: 'Pull-ups',
    metric: 'reps',
    tracksLoad: true,
    how: 'Hang from the bar with hands just outside your shoulders. Pull your elbows down to your ribs until your chin clears the bar, then lower under control to a full hang.',
    watch: 'Start each rep from a dead hang rather than bouncing out of the bottom. Log added weight in the load field; leave it blank for bodyweight.',
  },
  'DB Chest Fly': {
    name: 'DB Chest Fly',
    metric: 'reps',
    tracksLoad: true,
    how: 'Lie on a bench with dumbbells above your chest, elbows slightly bent. Open your arms wide until you feel a stretch across your chest, then bring them back together.',
    watch: 'Keep the elbow angle fixed throughout — if it opens and closes you are pressing, not flying, and the stretch that makes this worth doing disappears.',
  },
  'Med Ball Rotational Slam': {
    name: 'Med Ball Rotational Slam',
    metric: 'reps',
    tracksLoad: false,
    how: 'Hold the ball overhead and slightly to one side. Rotate and slam it down past the opposite hip, following through with your hips and back foot.',
    watch: 'Throw it as hard as you can. Pacing yourself defeats the purpose — this is here for rotational power, not conditioning.',
  },
  'Hip Mobility Flow': {
    name: 'Hip Mobility Flow',
    metric: 'time',
    tracksLoad: false,
    how: 'Ten minutes moving through 90/90 hip switches, a couch stretch each side, deep squat holds and the world’s greatest stretch. Move slowly and breathe out into each position.',
    watch: 'Rotate through the positions rather than repeating your three favourites. Different tight spots need different work, and the ones you avoid are usually the ones that need it.',
  },
};

/** How an exercise appears in a program: the movement, plus the volume prescribed for it. */
export interface ProgramEntry {
  name: string;
  targetSets: number;
  targetReps: string; // display string, e.g. "6-8", "10/leg", "40yd", "30-45s"
}

/**
 * Variation A of each program, from the workout catalog.
 *
 * Hand-authored rather than generated: it is one person's routine, and editing a table is
 * cheaper than maintaining a generator that would only ever produce this.
 *
 * Where the catalog offered a choice ("RDL (barbell or DB)"), A picks the implement already
 * in your log so the exercise keeps its history. Where the catalog named a movement already
 * in the app, the existing name is kept verbatim for the same reason.
 */
export const EXERCISES_BY_PROGRAM: Record<ProgramName, ProgramEntry[]> = {
  'Full Body': [
    { name: 'RDL (DB)', targetSets: 4, targetReps: '6-8' },
    { name: 'Goblet Squat', targetSets: 4, targetReps: '8-10' },
    { name: 'Barbell Bench Press', targetSets: 3, targetReps: '6-8' },
    { name: 'Bent Over DB Row', targetSets: 3, targetReps: '8-10' },
    { name: 'Band Standing Rotation', targetSets: 3, targetReps: '12/side' },
    { name: 'Plank', targetSets: 3, targetReps: '30-45s' },
  ],
  Posterior: [
    { name: 'Barbell Deadlift', targetSets: 4, targetReps: '5-6' },
    { name: 'Walking Lunge w/ DBs', targetSets: 3, targetReps: '10/leg' },
    { name: 'Single Arm DB Row', targetSets: 3, targetReps: '10/side' },
    { name: 'Med Ball Rotational Throw', targetSets: 3, targetReps: '10/side' },
    { name: 'Band Pull-Aparts', targetSets: 3, targetReps: '15' },
    { name: 'Farmer Carry', targetSets: 3, targetReps: '40yd' },
  ],
  'Push/Pull': [
    { name: 'Standing OHP (barbell)', targetSets: 4, targetReps: '6-8' },
    { name: 'Pull-ups', targetSets: 3, targetReps: '8-10' },
    { name: 'DB Chest Fly', targetSets: 3, targetReps: '10-12' },
    { name: 'Med Ball Rotational Slam', targetSets: 3, targetReps: '10/side' },
    { name: 'Hip Mobility Flow', targetSets: 1, targetReps: '10 min' },
  ],
};

/** Exercise renames applied by the v8 migration, so existing sets follow the movement to
 *  its new name instead of being orphaned under a name nothing references any more. */
export const EXERCISE_RENAMES: Readonly<Record<string, string>> = {
  'DB Romanian Deadlift': 'RDL (DB)',
};

/** Looks up an exercise, or null for a name the library does not carry -- which includes
 *  every retired exercise still sitting in your history. Callers must handle null rather
 *  than assume the library covers whatever is on screen. */
export function exerciseByName(name: string): Exercise | null {
  return EXERCISE_LIBRARY[name] ?? null;
}

/** Column heading for the second input on the Lifting screen. */
export function metricLabel(metric: Metric): string {
  return { reps: 'REPS', time: 'TIME', distance: 'DISTANCE' }[metric];
}

/** Placeholder for that input. It is the only hint about the expected format, so it is
 *  written in the units the metric is actually recorded in. */
export function metricPlaceholder(metric: Metric): string {
  return { reps: '8,8,7,6', time: '45s', distance: '40yd' }[metric];
}
