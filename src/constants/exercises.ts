/**
 * The training programs, in the order they are assigned across your chosen days.
 *
 * Three, from the workout catalog. Above three training days a week they simply cycle --
 * nothing needs a fourth. Names are short because they are read on a segmented control
 * between sets; the detail screen carries the explanation.
 */
export const PROGRAMS = ['Full Body', 'Posterior', 'Push/Pull'] as const;

/**
 * Sessions you can always pick, but which are never scheduled for you.
 *
 * Kept apart from PROGRAMS because that list does double duty: it is both what you can
 * select and what gets dealt across your training days. Adding these to it would start
 * landing a stretching session on a Thursday as though it were a lifting day.
 *
 * They also do not count toward "N of N sessions" -- see isTrainingProgram. Ten minutes of
 * mobility is not one of your three training days, and counting it would make the Training
 * non-negotiable stop meaning anything.
 */
export const EXTRA_PROGRAMS = ['Mobility', 'Core'] as const;

/** Everything the Lifting screen offers, in the order it offers them. */
export const SELECTABLE_PROGRAMS = [...PROGRAMS, ...EXTRA_PROGRAMS] as const;

export type ScheduledProgram = (typeof PROGRAMS)[number];
export type ProgramName = (typeof SELECTABLE_PROGRAMS)[number];

/**
 * Program names written by earlier versions of the app.
 *
 * Kept so weeks logged under the old 4-day upper/lower split still count as trained. Drop
 * these and your training history silently rewrites itself to zero sessions a week.
 */
export const RETIRED_PROGRAMS = ['Upper 1', 'Lower 1', 'Upper 2', 'Lower 2'] as const;

/** What the second input on the Lifting screen is actually measuring. */
export type Metric = 'reps' | 'time' | 'distance';

/**
 * How an exercise's load is expressed.
 *
 * `lb` is a number. `band` is not: bands come in colours and levels, and forcing one into
 * the numeric weight column would let it be averaged, formatted with a decimal and compared
 * against a dumbbell. `none` is for movements where any load field could only be blank.
 */
export type LoadKind = 'lb' | 'band' | 'none';

export interface Exercise {
  /** Short name, as it appears on the Lifting list and as stored in lift_entries. */
  name: string;
  /** Spelled out, with no abbreviations. The short names are only defensible because
   *  tapping one leads here -- so this is what makes "RDL (DB)" legible rather than
   *  cryptic, and it is required rather than optional for exactly that reason. */
  fullName: string;
  metric: Metric;
  load: LoadKind;
  /** True where the movement can be scaled by assistance -- a chair under a pull-up. Shows
   *  an Assisted toggle, because eight assisted reps and eight unassisted are not the same
   *  set and a history that conflates them is worse than no history. */
  canBeAssisted?: boolean;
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
    fullName: 'Romanian Deadlift (Dumbbell)',
    metric: 'reps',
    load: 'lb',
    how: 'Stand holding dumbbells at your thighs. Push your hips back and let the weights travel down your legs, keeping a soft bend in the knee, until you feel a stretch in your hamstrings. Drive your hips forward to stand.',
    watch: 'This is a hinge, not a squat — the movement comes from your hips travelling backwards, not your knees bending. Stop lowering when your back would otherwise round.',
  },
  'Goblet Squat': {
    name: 'Goblet Squat',
    fullName: 'Goblet Squat',
    metric: 'reps',
    load: 'lb',
    how: 'Hold one dumbbell vertically against your chest. Sit straight down between your hips, keeping your elbows inside your knees, then drive back up through your midfoot.',
    watch: 'The weight at your chest should keep your torso upright. If you find yourself leaning forward to make the rep, the load is too heavy for the depth you are asking for.',
  },
  'Barbell Bench Press': {
    name: 'Barbell Bench Press',
    fullName: 'Barbell Bench Press',
    metric: 'reps',
    load: 'lb',
    how: 'Lie flat with your eyes under the bar, feet planted. Lower the bar to your lower chest under control, then press back up and slightly back towards your shoulders.',
    watch: 'Keep your shoulder blades pulled together and down into the bench throughout. Letting them roll forward at the bottom is what turns this into a shoulder problem.',
  },
  'Bent Over DB Row': {
    name: 'Bent Over DB Row',
    fullName: 'Bent Over Dumbbell Row',
    metric: 'reps',
    load: 'lb',
    how: 'Hinge forward to roughly 45 degrees with dumbbells hanging. Row both to your ribs, leading with your elbows, then lower under control.',
    watch: 'Your torso angle should not change as you row. Standing up slightly to finish each rep means your legs are doing what your back was meant to.',
  },
  'Band Standing Rotation': {
    name: 'Band Standing Rotation',
    fullName: 'Band Standing Rotation',
    metric: 'reps',
    load: 'band',
    how: 'Anchor a band at chest height and stand side-on with arms extended. Rotate away from the anchor, turning through your ribs and hips, then return slowly.',
    watch: 'Rotate your whole torso rather than swinging your arms across a fixed trunk. Your back foot should pivot as you turn, exactly as it would in a golf swing.',
  },
  Plank: {
    name: 'Plank',
    fullName: 'Plank',
    metric: 'time',
    load: 'none',
    how: 'Forearms under your shoulders, body in one line from head to heels. Squeeze your glutes and brace your stomach as though about to be pushed, and breathe normally.',
    watch: 'Hips sagging or riding up both mean the brace has gone. End the set when the line breaks rather than holding a broken position for the clock.',
  },

  'Barbell Deadlift': {
    name: 'Barbell Deadlift',
    fullName: 'Barbell Deadlift',
    metric: 'reps',
    load: 'lb',
    how: 'Bar over midfoot, shins close. Hinge to grip it, take the slack out of the bar, then push the floor away and stand tall. Lower by pushing your hips back first.',
    watch: 'Your hips and shoulders should rise together. Hips shooting up first leaves your back to finish the lift on its own — the single most common way this hurts people.',
  },
  'Walking Lunge w/ DBs': {
    name: 'Walking Lunge w/ DBs',
    fullName: 'Walking Lunge with Dumbbells',
    metric: 'reps',
    load: 'lb',
    how: 'Dumbbells at your sides. Step forward and lower until your back knee is just above the floor, then drive through your front heel into the next step.',
    watch: 'Keep your torso upright and your front knee tracking over your toes. A short step turns this into a knee exercise; a long one into a hip exercise.',
  },
  'Single Arm DB Row': {
    name: 'Single Arm DB Row',
    fullName: 'Single Arm Dumbbell Row',
    metric: 'reps',
    load: 'lb',
    how: 'Brace your free hand on a bench with your torso roughly parallel to the floor. Row the dumbbell to your hip, pause, and lower it fully until you feel the stretch.',
    watch: 'Do not let your torso rotate open as you pull. The reps that feel easiest are usually the ones where your shoulder has twisted towards the ceiling.',
  },
  'Med Ball Rotational Throw': {
    name: 'Med Ball Rotational Throw',
    fullName: 'Medicine Ball Rotational Throw',
    metric: 'reps',
    load: 'lb',
    how: 'Stand side-on to a wall, ball at your ribs. Push off your back foot, rotate through your hips, and throw hard into the wall. Catch or collect and reset.',
    watch: 'Speed is the point, not the weight of the ball. If you can do these slowly and in control, the ball is too heavy to be training power.',
  },
  'Band Pull-Aparts': {
    name: 'Band Pull-Aparts',
    fullName: 'Band Pull-Aparts',
    metric: 'reps',
    load: 'band',
    how: 'Hold a band at shoulder height with straight arms. Pull it apart until it touches your chest, squeezing your shoulder blades together, then return slowly.',
    watch: 'Keep your ribs down and your shoulders away from your ears. Shrugging turns a mid-back exercise into a neck one.',
  },
  'Farmer Carry': {
    name: 'Farmer Carry',
    fullName: 'Farmer Carry',
    metric: 'distance',
    load: 'lb',
    how: 'Pick up a heavy dumbbell in each hand, stand tall, and walk. Short controlled steps, shoulders back, breathing steadily.',
    watch: 'Grip usually fails before anything else, which is fine — but set the weights down deliberately rather than dropping them once it goes.',
  },

  'Standing OHP (barbell)': {
    name: 'Standing OHP (barbell)',
    fullName: 'Standing Overhead Press (Barbell)',
    metric: 'reps',
    load: 'lb',
    how: 'Bar on your front shoulders, hands just outside them, feet under your hips. Move your head back slightly and press straight up, finishing with the bar over your ears.',
    watch: 'Squeeze your glutes and brace your stomach so the press does not become a standing back arch. If you have to lean back to finish, the weight is too heavy.',
  },
  'Pull-ups': {
    name: 'Pull-ups',
    fullName: 'Pull-ups',
    metric: 'reps',
    load: 'none',
    canBeAssisted: true,
    how: 'Hang from the bar with hands just outside your shoulders. Pull your elbows down to your ribs until your chin clears the bar, then lower under control to a full hang.',
    watch: 'Start each rep from a dead hang rather than bouncing out of the bottom. If you used a chair or a foot on something to take weight off, mark the set assisted — it is a different exercise otherwise.',
  },
  'DB Chest Fly': {
    name: 'DB Chest Fly',
    fullName: 'Dumbbell Chest Fly',
    metric: 'reps',
    load: 'lb',
    how: 'Lie on a bench with dumbbells above your chest, elbows slightly bent. Open your arms wide until you feel a stretch across your chest, then bring them back together.',
    watch: 'Keep the elbow angle fixed throughout — if it opens and closes you are pressing, not flying, and the stretch that makes this worth doing disappears.',
  },
  'Med Ball Rotational Slam': {
    name: 'Med Ball Rotational Slam',
    fullName: 'Medicine Ball Rotational Slam',
    metric: 'reps',
    load: 'lb',
    how: 'Hold the ball overhead and slightly to one side. Rotate and slam it down past the opposite hip, following through with your hips and back foot.',
    watch: 'Throw it as hard as you can. Pacing yourself defeats the purpose — this is here for rotational power, not conditioning.',
  },
  'Hip Mobility Flow': {
    name: 'Hip Mobility Flow',
    fullName: 'Hip Mobility Flow',
    metric: 'time',
    load: 'none',
    how: 'Ten minutes moving through 90/90 hip switches, a couch stretch each side, deep squat holds and the world’s greatest stretch. Move slowly and breathe out into each position.',
    watch: 'Rotate through the positions rather than repeating your three favourites. Different tight spots need different work, and the ones you avoid are usually the ones that need it.',
  },

  '90/90 Hip Switches': {
    name: '90/90 Hip Switches',
    fullName: '90/90 Hip Switches',
    metric: 'reps',
    load: 'none',
    how: 'Sit with one leg bent in front at 90 degrees and the other out to the side at 90. Keeping your chest tall, rotate both knees over to the other side and settle into the new position.',
    watch: 'Move from the hips rather than levering yourself round with your hands. If your back rounds to get there, sit up on a cushion and take a smaller range.',
  },
  'Couch Stretch': {
    name: 'Couch Stretch',
    fullName: 'Couch Stretch (Hip Flexor)',
    metric: 'time',
    load: 'none',
    how: 'Kneel with your back foot up against a wall or couch and the other foot planted in front. Squeeze the glute on the kneeling side and bring your torso upright until you feel the front of the hip open.',
    watch: 'The glute squeeze is what makes this work. Without it your lower back arches and takes the stretch instead of your hip flexor.',
  },
  "World's Greatest Stretch": {
    name: "World's Greatest Stretch",
    fullName: "World's Greatest Stretch",
    metric: 'reps',
    load: 'none',
    how: 'From a lunge, put the inside hand on the floor and drive the opposite elbow towards it. Then rotate that arm up towards the ceiling, following it with your eyes, and return.',
    watch: 'Keep the back leg straight and the back knee off the floor. Letting it drop turns a full-body flow into a hip stretch you already did.',
  },
  'Thoracic Rotations': {
    name: 'Thoracic Rotations',
    fullName: 'Thoracic Spine Rotations',
    metric: 'reps',
    load: 'none',
    how: 'On all fours, put one hand behind your head. Rotate that elbow down under your body, then open it up towards the ceiling as far as it will go.',
    watch: 'Rotate through your upper back, not your lower one. Your hips should stay square to the floor throughout.',
  },
  'Deep Squat Hold': {
    name: 'Deep Squat Hold',
    fullName: 'Deep Squat Hold',
    metric: 'time',
    load: 'none',
    how: 'Sit into the bottom of a squat, feet flat, and stay there. Use your elbows against the inside of your knees to open your hips, and breathe.',
    watch: 'Heels down. If they lift, hold a light dumbbell out in front as a counterweight rather than letting your weight roll forward.',
  },
  'Shoulder Dislocates': {
    name: 'Shoulder Dislocates',
    fullName: 'Band Shoulder Dislocates',
    metric: 'reps',
    load: 'band',
    how: 'Hold a band wide with straight arms in front of you. Raise it overhead and behind you as far as comfortable, then reverse the path slowly.',
    watch: 'Go wider than feels necessary. A narrow grip forces the end range through your shoulder rather than around it -- this is the one to be conservative with.',
  },
  'Ankle Rocks': {
    name: 'Ankle Rocks',
    fullName: 'Ankle Dorsiflexion Rocks',
    metric: 'reps',
    load: 'none',
    how: 'In a half-kneeling position with your front foot a few inches from a wall, drive your knee forward over your toes towards the wall, then back.',
    watch: 'Keep the heel down. Once it lifts you are stretching your calf by cheating rather than opening the ankle.',
  },
  'Cat-Cow': {
    name: 'Cat-Cow',
    fullName: 'Cat-Cow',
    metric: 'reps',
    load: 'none',
    how: 'On all fours, alternate between arching your back and rounding it, moving one vertebra at a time and letting your head follow.',
    watch: 'Slower than feels natural, and to both ends of the range. Rushing it makes it a warm-up gesture rather than actual spinal movement.',
  },
  'Standing Hamstring Stretch': {
    name: 'Standing Hamstring Stretch',
    fullName: 'Standing Hamstring Stretch with Reach',
    metric: 'time',
    load: 'none',
    how: 'One heel forward with the leg straight, hinge at the hips and reach towards that foot, keeping your back long rather than curled.',
    watch: 'Hinge rather than curl. Rounding your back to reach further stretches your spine and leaves the hamstring alone.',
  },

  'Side Plank': {
    name: 'Side Plank',
    fullName: 'Side Plank',
    metric: 'time',
    load: 'none',
    how: 'On one forearm with your body in a straight line, feet stacked or staggered. Push the floor away and lift your hips until there is a clean line from ankle to ear.',
    watch: 'Do not let the top hip roll backwards. Point your chest and hips squarely at the wall in front of you for the whole hold.',
  },
  'Hollow Body Hold': {
    name: 'Hollow Body Hold',
    fullName: 'Hollow Body Hold',
    metric: 'time',
    load: 'none',
    how: 'On your back, press your lower back flat into the floor, then lift your shoulders and legs until only your mid-back is in contact.',
    watch: 'The lower back must stay flat. The moment a gap opens under it, bring your legs higher — that is the version you can actually hold.',
  },
  'Band Pallof Press': {
    name: 'Band Pallof Press',
    fullName: 'Band Pallof Press (Anti-Rotation)',
    metric: 'reps',
    load: 'band',
    how: 'Anchor a band at chest height, stand side-on and hold it at your sternum. Press it straight out and back in while refusing to let it twist you.',
    watch: 'This is the opposite of the standing rotation — the work is in not turning. If your torso moves at all, step closer to the anchor.',
  },
  'Med Ball Woodchop': {
    name: 'Med Ball Woodchop',
    fullName: 'Medicine Ball Woodchop',
    metric: 'reps',
    load: 'lb',
    how: 'Hold the ball high on one side and bring it down diagonally past the opposite hip, pivoting your back foot as you go, then reverse.',
    watch: 'Drive it with your hips and trunk, not your arms. If only your arms move you are swinging a weight rather than training rotation.',
  },
  'Dead Bug': {
    name: 'Dead Bug',
    fullName: 'Dead Bug',
    metric: 'reps',
    load: 'none',
    how: 'On your back, arms up and knees over hips. Lower one arm and the opposite leg towards the floor, keeping your back flat, then return and swap.',
    watch: 'Move slowly enough that your lower back never lifts. The range you can hold flat is the range that counts.',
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

  // Extras: always selectable, never scheduled. Built from the catalog's own mobility bank
  // and the core movements its variations already name -- nothing invented.
  Mobility: [
    { name: '90/90 Hip Switches', targetSets: 2, targetReps: '8/side' },
    { name: 'Couch Stretch', targetSets: 2, targetReps: '45s/side' },
    { name: "World's Greatest Stretch", targetSets: 2, targetReps: '5/side' },
    { name: 'Thoracic Rotations', targetSets: 2, targetReps: '8/side' },
    { name: 'Deep Squat Hold', targetSets: 3, targetReps: '30-60s' },
    { name: 'Ankle Rocks', targetSets: 2, targetReps: '10/side' },
    { name: 'Cat-Cow', targetSets: 2, targetReps: '10' },
    { name: 'Standing Hamstring Stretch', targetSets: 2, targetReps: '30s/side' },
  ],
  Core: [
    { name: 'Dead Bug', targetSets: 3, targetReps: '8/side' },
    { name: 'Plank', targetSets: 3, targetReps: '30-45s' },
    { name: 'Side Plank', targetSets: 3, targetReps: '30s/side' },
    { name: 'Hollow Body Hold', targetSets: 3, targetReps: '20-30s' },
    { name: 'Band Pallof Press', targetSets: 3, targetReps: '10/side' },
    { name: 'Med Ball Woodchop', targetSets: 3, targetReps: '10/side' },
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

/** Column heading for the load input, or null when the exercise carries no load. */
export function loadLabel(load: LoadKind): string | null {
  return { lb: 'LB', band: 'BAND', none: null }[load];
}

/** Placeholder for the load input. Bands get a colour rather than a number, which is the
 *  whole reason they are not stored in the numeric weight column. */
export function loadPlaceholder(load: LoadKind): string {
  return { lb: '—', band: 'Green', none: '' }[load];
}
