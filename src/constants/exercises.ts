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

/**
 * Kit an exercise needs. Bodyweight movements need none, so they are always performable
 * and always available as a swap -- which is the point of tagging this at all.
 *
 * Deliberately coarse. "Dumbbells" does not ask which ones, because the app has no business
 * knowing your rack, and a list you have to maintain is a list you stop maintaining.
 */
export const EQUIPMENT = ['barbell', 'dumbbells', 'bench', 'bands', 'med ball', 'pull-up bar'] as const;

export type Equipment = (typeof EQUIPMENT)[number];

/**
 * What the movement trains, which is what makes one exercise a fair swap for another.
 *
 * Swaps are matched on pattern rather than on muscle: replacing a barbell bench press with
 * a push-up keeps the session's shape, where replacing it with a bicep curl would not,
 * however much both are "arms and chest".
 */
export type MovementPattern =
  | 'hinge'
  | 'squat'
  | 'lunge'
  | 'horizontal push'
  | 'vertical push'
  | 'horizontal pull'
  | 'vertical pull'
  | 'carry'
  | 'rotation'
  | 'core'
  | 'arms'
  | 'calf'
  | 'mobility';

/**
 * Which cut of a program you are running.
 *
 * Three, and they rotate rather than progress -- B is not harder than A, it is a different
 * route to the same patterns. The point is that month four does not look like month one,
 * not that the program escalates. Only the scheduled programs have variations; Mobility and
 * Core are short enough that a second cut of them would be busywork.
 */
export const VARIATIONS = ['A', 'B', 'C'] as const;

export type Variation = (typeof VARIATIONS)[number];

export const DEFAULT_VARIATION: Variation = 'A';

export interface Exercise {
  /** Short name, as it appears on the Lifting list and as stored in lift_entries. */
  name: string;
  /** Spelled out, with no abbreviations. The short names are only defensible because
   *  tapping one leads here -- so this is what makes "RDL (DB)" legible rather than
   *  cryptic, and it is required rather than optional for exactly that reason. */
  fullName: string;
  metric: Metric;
  load: LoadKind;
  /** What this trains. The join key for finding a swap. */
  pattern: MovementPattern;
  /** Everything you need to do it. Empty means bodyweight -- always performable, and
   *  therefore always the fallback when nothing else is available. */
  equipment: readonly Equipment[];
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
    pattern: 'hinge',
    equipment: ['dumbbells'],
    how: 'Stand holding dumbbells at your thighs. Push your hips back and let the weights travel down your legs, keeping a soft bend in the knee, until you feel a stretch in your hamstrings. Drive your hips forward to stand.',
    watch: 'This is a hinge, not a squat — the movement comes from your hips travelling backwards, not your knees bending. Stop lowering when your back would otherwise round.',
  },
  'Goblet Squat': {
    name: 'Goblet Squat',
    fullName: 'Goblet Squat',
    metric: 'reps',
    load: 'lb',
    pattern: 'squat',
    equipment: ['dumbbells'],
    how: 'Hold one dumbbell vertically against your chest. Sit straight down between your hips, keeping your elbows inside your knees, then drive back up through your midfoot.',
    watch: 'The weight at your chest should keep your torso upright. If you find yourself leaning forward to make the rep, the load is too heavy for the depth you are asking for.',
  },
  'Barbell Bench Press': {
    name: 'Barbell Bench Press',
    fullName: 'Barbell Bench Press',
    metric: 'reps',
    load: 'lb',
    pattern: 'horizontal push',
    equipment: ['barbell', 'bench'],
    how: 'Lie flat with your eyes under the bar, feet planted. Lower the bar to your lower chest under control, then press back up and slightly back towards your shoulders.',
    watch: 'Keep your shoulder blades pulled together and down into the bench throughout. Letting them roll forward at the bottom is what turns this into a shoulder problem.',
  },
  'Bent Over DB Row': {
    name: 'Bent Over DB Row',
    fullName: 'Bent Over Dumbbell Row',
    metric: 'reps',
    load: 'lb',
    pattern: 'horizontal pull',
    equipment: ['dumbbells'],
    how: 'Hinge forward to roughly 45 degrees with dumbbells hanging. Row both to your ribs, leading with your elbows, then lower under control.',
    watch: 'Your torso angle should not change as you row. Standing up slightly to finish each rep means your legs are doing what your back was meant to.',
  },
  'Band Standing Rotation': {
    name: 'Band Standing Rotation',
    fullName: 'Band Standing Rotation',
    metric: 'reps',
    load: 'band',
    pattern: 'rotation',
    equipment: ['bands'],
    how: 'Anchor a band at chest height and stand side-on with arms extended. Rotate away from the anchor, turning through your ribs and hips, then return slowly.',
    watch: 'Rotate your whole torso rather than swinging your arms across a fixed trunk. Your back foot should pivot as you turn, exactly as it would in a golf swing.',
  },
  Plank: {
    name: 'Plank',
    fullName: 'Plank',
    metric: 'time',
    load: 'none',
    pattern: 'core',
    equipment: [],
    how: 'Forearms under your shoulders, body in one line from head to heels. Squeeze your glutes and brace your stomach as though about to be pushed, and breathe normally.',
    watch: 'Hips sagging or riding up both mean the brace has gone. End the set when the line breaks rather than holding a broken position for the clock.',
  },

  'Barbell Deadlift': {
    name: 'Barbell Deadlift',
    fullName: 'Barbell Deadlift',
    metric: 'reps',
    load: 'lb',
    pattern: 'hinge',
    equipment: ['barbell'],
    how: 'Bar over midfoot, shins close. Hinge to grip it, take the slack out of the bar, then push the floor away and stand tall. Lower by pushing your hips back first.',
    watch: 'Your hips and shoulders should rise together. Hips shooting up first leaves your back to finish the lift on its own — the single most common way this hurts people.',
  },
  'Walking Lunge w/ DBs': {
    name: 'Walking Lunge w/ DBs',
    fullName: 'Walking Lunge with Dumbbells',
    metric: 'reps',
    load: 'lb',
    pattern: 'lunge',
    equipment: ['dumbbells'],
    how: 'Dumbbells at your sides. Step forward and lower until your back knee is just above the floor, then drive through your front heel into the next step.',
    watch: 'Keep your torso upright and your front knee tracking over your toes. A short step turns this into a knee exercise; a long one into a hip exercise.',
  },
  'Single Arm DB Row': {
    name: 'Single Arm DB Row',
    fullName: 'Single Arm Dumbbell Row',
    metric: 'reps',
    load: 'lb',
    pattern: 'horizontal pull',
    equipment: ['dumbbells'],
    how: 'Brace your free hand on a bench with your torso roughly parallel to the floor. Row the dumbbell to your hip, pause, and lower it fully until you feel the stretch.',
    watch: 'Do not let your torso rotate open as you pull. The reps that feel easiest are usually the ones where your shoulder has twisted towards the ceiling.',
  },
  'Med Ball Rotational Throw': {
    name: 'Med Ball Rotational Throw',
    fullName: 'Medicine Ball Rotational Throw',
    metric: 'reps',
    load: 'lb',
    pattern: 'rotation',
    equipment: ['med ball'],
    how: 'Stand side-on to a wall, ball at your ribs. Push off your back foot, rotate through your hips, and throw hard into the wall. Catch or collect and reset.',
    watch: 'Speed is the point, not the weight of the ball. If you can do these slowly and in control, the ball is too heavy to be training power.',
  },
  'Band Pull-Aparts': {
    name: 'Band Pull-Aparts',
    fullName: 'Band Pull-Aparts',
    metric: 'reps',
    load: 'band',
    pattern: 'horizontal pull',
    equipment: ['bands'],
    how: 'Hold a band at shoulder height with straight arms. Pull it apart until it touches your chest, squeezing your shoulder blades together, then return slowly.',
    watch: 'Keep your ribs down and your shoulders away from your ears. Shrugging turns a mid-back exercise into a neck one.',
  },
  'Farmer Carry': {
    name: 'Farmer Carry',
    fullName: 'Farmer Carry',
    metric: 'distance',
    load: 'lb',
    pattern: 'carry',
    equipment: ['dumbbells'],
    how: 'Pick up a heavy dumbbell in each hand, stand tall, and walk. Short controlled steps, shoulders back, breathing steadily.',
    watch: 'Grip usually fails before anything else, which is fine — but set the weights down deliberately rather than dropping them once it goes.',
  },

  'Standing OHP (barbell)': {
    name: 'Standing OHP (barbell)',
    fullName: 'Standing Overhead Press (Barbell)',
    metric: 'reps',
    load: 'lb',
    pattern: 'vertical push',
    equipment: ['barbell'],
    how: 'Bar on your front shoulders, hands just outside them, feet under your hips. Move your head back slightly and press straight up, finishing with the bar over your ears.',
    watch: 'Squeeze your glutes and brace your stomach so the press does not become a standing back arch. If you have to lean back to finish, the weight is too heavy.',
  },
  'Pull-ups': {
    name: 'Pull-ups',
    fullName: 'Pull-ups',
    metric: 'reps',
    load: 'none',
    pattern: 'vertical pull',
    equipment: ['pull-up bar'],
    canBeAssisted: true,
    how: 'Hang from the bar with hands just outside your shoulders. Pull your elbows down to your ribs until your chin clears the bar, then lower under control to a full hang.',
    watch: 'Start each rep from a dead hang rather than bouncing out of the bottom. If you used a chair or a foot on something to take weight off, mark the set assisted — it is a different exercise otherwise.',
  },
  'DB Chest Fly': {
    name: 'DB Chest Fly',
    fullName: 'Dumbbell Chest Fly',
    metric: 'reps',
    load: 'lb',
    pattern: 'horizontal push',
    equipment: ['dumbbells', 'bench'],
    how: 'Lie on a bench with dumbbells above your chest, elbows slightly bent. Open your arms wide until you feel a stretch across your chest, then bring them back together.',
    watch: 'Keep the elbow angle fixed throughout — if it opens and closes you are pressing, not flying, and the stretch that makes this worth doing disappears.',
  },
  'Med Ball Rotational Slam': {
    name: 'Med Ball Rotational Slam',
    fullName: 'Medicine Ball Rotational Slam',
    metric: 'reps',
    load: 'lb',
    pattern: 'rotation',
    equipment: ['med ball'],
    how: 'Hold the ball overhead and slightly to one side. Rotate and slam it down past the opposite hip, following through with your hips and back foot.',
    watch: 'Throw it as hard as you can. Pacing yourself defeats the purpose — this is here for rotational power, not conditioning.',
  },
  'Hip Mobility Flow': {
    name: 'Hip Mobility Flow',
    fullName: 'Hip Mobility Flow',
    metric: 'time',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'Ten minutes moving through 90/90 hip switches, a couch stretch each side, deep squat holds and the world’s greatest stretch. Move slowly and breathe out into each position.',
    watch: 'Rotate through the positions rather than repeating your three favourites. Different tight spots need different work, and the ones you avoid are usually the ones that need it.',
  },

  '90/90 Hip Switches': {
    name: '90/90 Hip Switches',
    fullName: '90/90 Hip Switches',
    metric: 'reps',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'Sit with one leg bent in front at 90 degrees and the other out to the side at 90. Keeping your chest tall, rotate both knees over to the other side and settle into the new position.',
    watch: 'Move from the hips rather than levering yourself round with your hands. If your back rounds to get there, sit up on a cushion and take a smaller range.',
  },
  'Couch Stretch': {
    name: 'Couch Stretch',
    fullName: 'Couch Stretch (Hip Flexor)',
    metric: 'time',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'Kneel with your back foot up against a wall or couch and the other foot planted in front. Squeeze the glute on the kneeling side and bring your torso upright until you feel the front of the hip open.',
    watch: 'The glute squeeze is what makes this work. Without it your lower back arches and takes the stretch instead of your hip flexor.',
  },
  "World's Greatest Stretch": {
    name: "World's Greatest Stretch",
    fullName: "World's Greatest Stretch",
    metric: 'reps',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'From a lunge, put the inside hand on the floor and drive the opposite elbow towards it. Then rotate that arm up towards the ceiling, following it with your eyes, and return.',
    watch: 'Keep the back leg straight and the back knee off the floor. Letting it drop turns a full-body flow into a hip stretch you already did.',
  },
  'Thoracic Rotations': {
    name: 'Thoracic Rotations',
    fullName: 'Thoracic Spine Rotations',
    metric: 'reps',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'On all fours, put one hand behind your head. Rotate that elbow down under your body, then open it up towards the ceiling as far as it will go.',
    watch: 'Rotate through your upper back, not your lower one. Your hips should stay square to the floor throughout.',
  },
  'Deep Squat Hold': {
    name: 'Deep Squat Hold',
    fullName: 'Deep Squat Hold',
    metric: 'time',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'Sit into the bottom of a squat, feet flat, and stay there. Use your elbows against the inside of your knees to open your hips, and breathe.',
    watch: 'Heels down. If they lift, hold a light dumbbell out in front as a counterweight rather than letting your weight roll forward.',
  },
  'Shoulder Dislocates': {
    name: 'Shoulder Dislocates',
    fullName: 'Band Shoulder Dislocates',
    metric: 'reps',
    load: 'band',
    pattern: 'mobility',
    equipment: [],
    how: 'Hold a band wide with straight arms in front of you. Raise it overhead and behind you as far as comfortable, then reverse the path slowly.',
    watch: 'Go wider than feels necessary. A narrow grip forces the end range through your shoulder rather than around it -- this is the one to be conservative with.',
  },
  'Ankle Rocks': {
    name: 'Ankle Rocks',
    fullName: 'Ankle Dorsiflexion Rocks',
    metric: 'reps',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'In a half-kneeling position with your front foot a few inches from a wall, drive your knee forward over your toes towards the wall, then back.',
    watch: 'Keep the heel down. Once it lifts you are stretching your calf by cheating rather than opening the ankle.',
  },
  'Cat-Cow': {
    name: 'Cat-Cow',
    fullName: 'Cat-Cow',
    metric: 'reps',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'On all fours, alternate between arching your back and rounding it, moving one vertebra at a time and letting your head follow.',
    watch: 'Slower than feels natural, and to both ends of the range. Rushing it makes it a warm-up gesture rather than actual spinal movement.',
  },
  'Standing Hamstring Stretch': {
    name: 'Standing Hamstring Stretch',
    fullName: 'Standing Hamstring Stretch with Reach',
    metric: 'time',
    load: 'none',
    pattern: 'mobility',
    equipment: [],
    how: 'One heel forward with the leg straight, hinge at the hips and reach towards that foot, keeping your back long rather than curled.',
    watch: 'Hinge rather than curl. Rounding your back to reach further stretches your spine and leaves the hamstring alone.',
  },

  'Side Plank': {
    name: 'Side Plank',
    fullName: 'Side Plank',
    metric: 'time',
    load: 'none',
    pattern: 'core',
    equipment: [],
    how: 'On one forearm with your body in a straight line, feet stacked or staggered. Push the floor away and lift your hips until there is a clean line from ankle to ear.',
    watch: 'Do not let the top hip roll backwards. Point your chest and hips squarely at the wall in front of you for the whole hold.',
  },
  'Hollow Body Hold': {
    name: 'Hollow Body Hold',
    fullName: 'Hollow Body Hold',
    metric: 'time',
    load: 'none',
    pattern: 'core',
    equipment: [],
    how: 'On your back, press your lower back flat into the floor, then lift your shoulders and legs until only your mid-back is in contact.',
    watch: 'The lower back must stay flat. The moment a gap opens under it, bring your legs higher — that is the version you can actually hold.',
  },
  'Band Pallof Press': {
    name: 'Band Pallof Press',
    fullName: 'Band Pallof Press (Anti-Rotation)',
    metric: 'reps',
    load: 'band',
    pattern: 'rotation',
    equipment: ['bands'],
    how: 'Anchor a band at chest height, stand side-on and hold it at your sternum. Press it straight out and back in while refusing to let it twist you.',
    watch: 'This is the opposite of the standing rotation — the work is in not turning. If your torso moves at all, step closer to the anchor.',
  },
  'Med Ball Woodchop': {
    name: 'Med Ball Woodchop',
    fullName: 'Medicine Ball Woodchop',
    metric: 'reps',
    load: 'lb',
    pattern: 'rotation',
    equipment: ['med ball'],
    how: 'Hold the ball high on one side and bring it down diagonally past the opposite hip, pivoting your back foot as you go, then reverse.',
    watch: 'Drive it with your hips and trunk, not your arms. If only your arms move you are swinging a weight rather than training rotation.',
  },
  'Dead Bug': {
    name: 'Dead Bug',
    fullName: 'Dead Bug',
    metric: 'reps',
    load: 'none',
    pattern: 'core',
    equipment: [],
    how: 'On your back, arms up and knees over hips. Lower one arm and the opposite leg towards the floor, keeping your back flat, then return and swap.',
    watch: 'Move slowly enough that your lower back never lifts. The range you can hold flat is the range that counts.',
  },
  // ---- Added with variations B and C -----------------------------------------------
  // Several of these exist because the review found holes rather than because a variation
  // needed filling: the vertical pulling was 3 sets a week of an exercise that may not be
  // performable at bodyweight, and direct arm and calf work were both zero.
  'RDL (barbell)': {
    name: 'RDL (barbell)',
    fullName: 'Romanian Deadlift (Barbell)',
    metric: 'reps',
    load: 'lb',
    pattern: 'hinge',
    equipment: ['barbell'],
    how: 'Stand holding the bar at your thighs. Push your hips back and let the bar slide down your legs, knees barely bending, until you feel your hamstrings pull. Drive your hips forward to stand.',
    watch: 'The bar should stay in contact with your legs the whole way. If it drifts forward your lower back is taking the load your hamstrings should be.',
  },
  'Front Squat': {
    name: 'Front Squat',
    fullName: 'Barbell Front Squat',
    metric: 'reps',
    load: 'lb',
    pattern: 'squat',
    equipment: ['barbell'],
    how: 'Rest the bar across the front of your shoulders with your elbows pointed forward and high. Squat down between your knees, keeping your torso upright, and stand back up.',
    watch: 'Elbows drop as you tire, and the bar rolls forward the moment they do. If you cannot keep them up, the set is over regardless of what your legs have left.',
  },
  'DB Bench Press': {
    name: 'DB Bench Press',
    fullName: 'Dumbbell Bench Press',
    metric: 'reps',
    load: 'lb',
    pattern: 'horizontal push',
    equipment: ['dumbbells', 'bench'],
    how: 'Lie on the bench with a dumbbell in each hand at chest level. Press them up until your arms are straight, then lower under control until you feel a stretch across your chest.',
    watch: 'Let the dumbbells travel slightly inward as they rise rather than straight up. Pressing them wide puts the work on your shoulder joint instead of your chest.',
  },
  'Inverted Row': {
    name: 'Inverted Row',
    fullName: 'Inverted Row (Body Row)',
    metric: 'reps',
    load: 'none',
    pattern: 'horizontal pull',
    equipment: ['pull-up bar'],
    how: 'Set a bar at waist height, lie underneath it and grip it slightly wider than your shoulders. Keep your body in one straight line and pull your chest to the bar.',
    watch: 'Hips sag first and you will not feel it happen. Squeeze your glutes hard — and walk your feet in to make it easier rather than letting your form go.',
  },
  'Single Leg RDL': {
    name: 'Single Leg RDL',
    fullName: 'Single-Leg Romanian Deadlift',
    metric: 'reps',
    load: 'lb',
    pattern: 'hinge',
    equipment: ['dumbbells'],
    how: 'Stand on one leg holding a dumbbell in the opposite hand. Hinge forward, letting the free leg travel back as a counterweight, until your torso is near parallel. Stand back up.',
    watch: 'Your hips will want to open toward the free leg. Keep them square to the floor — the balance challenge is the point, and rotating cheats past it.',
  },
  'Bulgarian Split Squat': {
    name: 'Bulgarian Split Squat',
    fullName: 'Bulgarian Split Squat (Rear-Foot-Elevated)',
    metric: 'reps',
    load: 'lb',
    pattern: 'lunge',
    equipment: ['dumbbells', 'bench'],
    how: 'Stand a stride in front of a bench and rest the top of your back foot on it. Lower straight down until your front thigh is parallel, then drive back up through the front heel.',
    watch: 'If your front knee shoots far past your toes, your foot is too close to the bench. Step it forward until you can go straight down rather than forward.',
  },
  'Push-ups': {
    name: 'Push-ups',
    fullName: 'Push-ups',
    metric: 'reps',
    load: 'none',
    pattern: 'horizontal push',
    equipment: [],
    canBeAssisted: true,
    how: 'Hands slightly wider than your shoulders, body in one straight line from head to heels. Lower until your chest is just off the floor, then press back up.',
    watch: 'The hips are the tell — they drop before your arms give out. When they do, put your hands on a bench and keep the line rather than grinding out bad reps.',
  },
  'Chest Supported DB Row': {
    name: 'Chest Supported DB Row',
    fullName: 'Chest-Supported Dumbbell Row',
    metric: 'reps',
    load: 'lb',
    pattern: 'horizontal pull',
    equipment: ['dumbbells', 'bench'],
    how: 'Lie chest-down on an inclined bench with a dumbbell in each hand hanging straight down. Row them to your ribs, then lower under full control.',
    watch: 'The bench is there to stop you using your lower back, so let it — if your chest lifts off to help the weight up, the weight is too heavy.',
  },
  'Calf Raises': {
    name: 'Calf Raises',
    fullName: 'Standing Calf Raises',
    metric: 'reps',
    load: 'lb',
    pattern: 'calf',
    equipment: [],
    how: 'Stand tall, rise onto the balls of your feet as high as you can, pause at the top, then lower slowly until your heels are below the step or flat on the floor.',
    watch: 'Bouncing turns this into a tendon exercise. Pause at the top and take a full two seconds coming down — calves respond to time, not speed.',
  },
  'Sumo Deadlift': {
    name: 'Sumo Deadlift',
    fullName: 'Sumo Deadlift',
    metric: 'reps',
    load: 'lb',
    pattern: 'hinge',
    equipment: ['barbell'],
    how: 'Stand with a wide stance, toes turned out, and grip the bar inside your knees. Push the floor away with your legs, keeping your chest up, until you are standing tall.',
    watch: 'It starts as a leg press, not a pull. If your hips shoot up first and the bar drags up your shins, you have made it into a stiff-legged deadlift.',
  },
  'Reverse Lunge w/ DBs': {
    name: 'Reverse Lunge w/ DBs',
    fullName: 'Reverse Lunge with Dumbbells',
    metric: 'reps',
    load: 'lb',
    pattern: 'lunge',
    equipment: ['dumbbells'],
    how: 'Stand holding a dumbbell in each hand. Step one foot back and lower until both knees are near ninety degrees, then drive through the front heel to return.',
    watch: 'Stepping backward rather than forward is what makes this kinder on the knees, so resist turning it into a forward lunge as you fatigue.',
  },
  'Band Face Pull': {
    name: 'Band Face Pull',
    fullName: 'Band Face Pull',
    metric: 'reps',
    load: 'band',
    pattern: 'horizontal pull',
    equipment: ['bands'],
    how: 'Anchor a band at head height. Pull it toward your face with your elbows high and wide, finishing with your hands beside your ears and your shoulder blades pinched.',
    watch: 'Elbows must stay above your wrists. Let them drop and it becomes a row, which trains something you already do plenty of on the other days.',
  },
  'Suitcase Carry': {
    name: 'Suitcase Carry',
    fullName: 'Suitcase Carry (Single-Side Loaded)',
    metric: 'distance',
    load: 'lb',
    pattern: 'carry',
    equipment: ['dumbbells'],
    how: 'Hold one heavy dumbbell at your side and walk. Stand tall, shoulders level, and resist the pull toward the loaded side. Swap hands each round.',
    watch: 'The whole exercise is in not leaning. Watch your shoulders in a window or a doorway — if one has dropped, the weight is winning.',
  },
  'Step-ups w/ DBs': {
    name: 'Step-ups w/ DBs',
    fullName: 'Step-ups with Dumbbells',
    metric: 'reps',
    load: 'lb',
    pattern: 'lunge',
    equipment: ['dumbbells', 'bench'],
    how: 'Hold a dumbbell in each hand. Place one whole foot on a knee-height bench and stand up through it, bringing the trailing leg up. Lower under control.',
    watch: 'Pushing off the back foot is the easy way out. The trailing leg should feel like dead weight — if it is helping, lower the step.',
  },
  'Band Row': {
    name: 'Band Row',
    fullName: 'Seated Band Row',
    metric: 'reps',
    load: 'band',
    pattern: 'horizontal pull',
    equipment: ['bands'],
    how: 'Anchor a band at chest height or loop it around your feet while seated. Pull the handles to your ribs, elbows close, and squeeze your shoulder blades together.',
    watch: 'Bands are hardest at the end of the pull, which is where people quit. Hold the squeeze for a beat before letting it back out.',
  },
  'DB Swing': {
    name: 'DB Swing',
    fullName: 'Dumbbell Swing',
    metric: 'reps',
    load: 'lb',
    pattern: 'hinge',
    equipment: ['dumbbells'],
    how: 'Hold one dumbbell by the head with both hands. Hinge at the hips to swing it back between your legs, then snap your hips forward to float it to chest height.',
    watch: 'This is a hip snap, not a front raise. If your arms are lifting the weight rather than your hips throwing it, slow down and start again lighter.',
  },
  'Reverse Fly (DB)': {
    name: 'Reverse Fly (DB)',
    fullName: 'Bent-Over Reverse Fly (Dumbbell)',
    metric: 'reps',
    load: 'lb',
    pattern: 'horizontal pull',
    equipment: ['dumbbells'],
    how: 'Hinge forward with a light dumbbell in each hand hanging down. With a slight elbow bend, raise them out to your sides until level with your shoulders.',
    watch: 'Ego ruins this one faster than any other lift here. Go light enough that your shoulder blades do the work rather than your lower back swinging it up.',
  },
  'Band Lat Pulldown': {
    name: 'Band Lat Pulldown',
    fullName: 'Band Lat Pulldown',
    metric: 'reps',
    load: 'band',
    pattern: 'vertical pull',
    equipment: ['bands'],
    how: 'Anchor a band overhead. Kneel or stand and pull the handles down to your chest, driving your elbows toward your ribs and finishing with your shoulder blades down.',
    watch: 'Leaning back turns this into a row. Stay upright — this exists to train pulling from overhead, which is the pattern your week has least of.',
  },
  'Overhead Triceps Extension': {
    name: 'Overhead Triceps Extension',
    fullName: 'Overhead Dumbbell Triceps Extension',
    metric: 'reps',
    load: 'lb',
    pattern: 'arms',
    equipment: ['dumbbells'],
    how: 'Hold one dumbbell overhead with both hands. Keeping your elbows pointed at the ceiling, lower it behind your head, then press it back up.',
    watch: 'Elbows flare out and travel forward as it gets hard. Keep them still and close to your ears — the upper arm should not move at all.',
  },
  'Standing OHP (DB)': {
    name: 'Standing OHP (DB)',
    fullName: 'Standing Overhead Press (Dumbbells)',
    metric: 'reps',
    load: 'lb',
    pattern: 'vertical push',
    equipment: ['dumbbells'],
    how: 'Stand with a dumbbell at each shoulder, palms facing forward. Brace your midsection and press them overhead until your arms are straight, then lower to your shoulders.',
    watch: 'Do not lean back to get them up. If your lower back arches, you are pressing more than you can press standing — the ribs stay down.',
  },
  'Chin-ups': {
    name: 'Chin-ups',
    fullName: 'Chin-ups (Underhand Grip)',
    metric: 'reps',
    load: 'none',
    pattern: 'vertical pull',
    equipment: ['pull-up bar'],
    canBeAssisted: true,
    how: 'Hang from the bar with your palms facing you, hands about shoulder width. Pull until your chin clears the bar, then lower all the way down under control.',
    watch: 'The underhand grip lets your biceps help, so this is usually the version to build on first. Log assisted honestly — a chair under your foot is a different set.',
  },
  'DB Curl': {
    name: 'DB Curl',
    fullName: 'Dumbbell Biceps Curl',
    metric: 'reps',
    load: 'lb',
    pattern: 'arms',
    equipment: ['dumbbells'],
    how: 'Stand with a dumbbell in each hand, palms forward. Curl them to your shoulders without moving your upper arms, then lower slowly all the way down.',
    watch: 'Swinging your body to start the rep is the whole failure mode. If your torso moves, go lighter — nobody has ever grown an arm with momentum.',
  },
  'Pike Push-ups': {
    name: 'Pike Push-ups',
    fullName: 'Pike Push-ups',
    metric: 'reps',
    load: 'none',
    pattern: 'vertical push',
    equipment: [],
    canBeAssisted: true,
    how: 'From a push-up position, walk your feet in and lift your hips until your body forms an upside-down V. Lower the crown of your head toward the floor, then press back up.',
    watch: 'The steeper your hips, the more this becomes an overhead press. Start shallow — going too vertical too early just puts your neck at an angle it dislikes.',
  },
  'Air Squat': {
    name: 'Air Squat',
    fullName: 'Bodyweight Squat',
    metric: 'reps',
    load: 'none',
    pattern: 'squat',
    equipment: [],
    how: 'Feet about shoulder width, toes slightly out. Sit your hips back and down until your thighs are at least parallel, then drive up through your whole foot.',
    watch: 'Heels lifting means your ankles are the limit, not your legs. Widen your stance or turn your toes out a little more before you shorten the range.',
  },
  'Bodyweight Lunge': {
    name: 'Bodyweight Lunge',
    fullName: 'Bodyweight Reverse Lunge',
    metric: 'reps',
    load: 'none',
    pattern: 'lunge',
    equipment: [],
    how: 'Stand tall, step one foot back and lower until both knees are near ninety degrees. Drive through the front heel to return, then swap sides.',
    watch: 'Torso stays upright and the front shin near vertical. Leaning forward turns it into a stretch for your hip rather than work for your leg.',
  },
  'Superman Hold': {
    name: 'Superman Hold',
    fullName: 'Superman Hold',
    metric: 'time',
    load: 'none',
    pattern: 'horizontal pull',
    equipment: [],
    how: 'Lie face down with your arms out in front. Lift your chest, arms and legs off the floor and hold, squeezing your shoulder blades together.',
    watch: 'Look at the floor, not forward. Craning your neck up is how this turns into a stiff neck rather than an upper back that works.',
  },
  'Russian Twist': {
    name: 'Russian Twist',
    fullName: 'Russian Twist',
    metric: 'reps',
    load: 'none',
    pattern: 'rotation',
    equipment: [],
    how: 'Sit with your knees bent and heels light on the floor, leaning back to about forty-five degrees. Rotate your torso to touch beside each hip in turn.',
    watch: 'Rotate through your ribs, not just your arms. If your shoulders swing while your chest stays square, nothing is being trained.',
  },
  'Triceps Dips': {
    name: 'Triceps Dips',
    fullName: 'Bench or Chair Triceps Dips',
    metric: 'reps',
    load: 'none',
    pattern: 'arms',
    equipment: [],
    canBeAssisted: true,
    how: 'Sit on the edge of a chair or step, hands beside your hips, and slide your weight forward off it. Bend your elbows to lower, then press back up.',
    watch: 'Keep your elbows pointing straight back and stay close to the edge. Letting them flare wide puts the strain on the front of your shoulder.',
  },
  'Glute Bridge': {
    name: 'Glute Bridge',
    fullName: 'Glute Bridge',
    metric: 'reps',
    load: 'none',
    pattern: 'hinge',
    equipment: [],
    how: 'Lie on your back with your knees bent and feet flat. Drive through your heels to lift your hips until your body is straight from knees to shoulders, then lower.',
    watch: 'Finish with your glutes, not your lower back. If you feel it in your spine at the top, tuck your pelvis under slightly before you lift.',
  },
};

/** How an exercise appears in a program: the movement, plus the volume prescribed for it. */
export interface ProgramEntry {
  name: string;
  targetSets: number;
  targetReps: string; // display string, e.g. "6-8", "10/leg", "40yd", "30-45s"
}

/**
 * The three cuts of each scheduled program.
 *
 * Hand-authored rather than generated: it is one person's routine, and editing a table is
 * cheaper than maintaining a generator that would only ever produce this table.
 *
 * Every variation of a program hits the same movement patterns in the same order, with a
 * different route through them. B is not a harder A. The whole point is that the fourth
 * month does not look like the first, so the thing that changes is the implement and the
 * angle, never the stimulus.
 *
 * A is left exactly as it was, deliberately. Its exercise names are the join key for every
 * set already in your log, and renaming one would orphan its history.
 *
 * Three changes here came from the training review rather than from wanting variety:
 *
 * - Pull-ups were prescribed at 3x8-10, which at the current weight and new to lifting is a target that
 *   may not be reachable -- so the only vertical pulling in the week was an exercise that
 *   might not be performable. They are now AMRAP, and Band Lat Pulldown backs them up in
 *   every variation that has them.
 * - Push/Pull was a third shorter than the other two days, and one of its five entries was a
 *   ten-minute mobility flow written before the Mobility program existed. That flow now
 *   lives where it belongs and the day carries real work instead.
 * - Direct arm and calf work were both zero across the week. Neither needs much during a
 *   cut, and neither gets much here -- but zero was hard to defend.
 */
export const PROGRAM_VARIATIONS: Record<ScheduledProgram, Record<Variation, ProgramEntry[]>> = {
  'Full Body': {
    // Hinge, squat, horizontal push, horizontal pull, rotation, core.
    A: [
      { name: 'RDL (DB)', targetSets: 4, targetReps: '6-8' },
      { name: 'Goblet Squat', targetSets: 4, targetReps: '8-10' },
      { name: 'Barbell Bench Press', targetSets: 3, targetReps: '6-8' },
      { name: 'Bent Over DB Row', targetSets: 3, targetReps: '8-10' },
      { name: 'Band Standing Rotation', targetSets: 3, targetReps: '12/side' },
      { name: 'Plank', targetSets: 3, targetReps: '30-45s' },
    ],
    B: [
      { name: 'RDL (barbell)', targetSets: 4, targetReps: '6-8' },
      { name: 'Front Squat', targetSets: 4, targetReps: '6-8' },
      { name: 'DB Bench Press', targetSets: 3, targetReps: '8-10' },
      { name: 'Inverted Row', targetSets: 3, targetReps: '8-12' },
      { name: 'Band Pallof Press', targetSets: 3, targetReps: '10/side' },
      { name: 'Side Plank', targetSets: 3, targetReps: '30s/side' },
    ],
    C: [
      { name: 'Single Leg RDL', targetSets: 3, targetReps: '8/side' },
      { name: 'Bulgarian Split Squat', targetSets: 3, targetReps: '8/side' },
      { name: 'Push-ups', targetSets: 3, targetReps: '10-15' },
      { name: 'Chest Supported DB Row', targetSets: 3, targetReps: '10-12' },
      { name: 'Med Ball Woodchop', targetSets: 3, targetReps: '10/side' },
      { name: 'Hollow Body Hold', targetSets: 3, targetReps: '20-30s' },
      { name: 'Calf Raises', targetSets: 3, targetReps: '15-20' },
    ],
  },
  Posterior: {
    // Heavy hinge, unilateral leg, horizontal pull, power, upper back, carry.
    A: [
      { name: 'Barbell Deadlift', targetSets: 4, targetReps: '5-6' },
      { name: 'Walking Lunge w/ DBs', targetSets: 3, targetReps: '10/leg' },
      { name: 'Single Arm DB Row', targetSets: 3, targetReps: '10/side' },
      { name: 'Med Ball Rotational Throw', targetSets: 3, targetReps: '10/side' },
      { name: 'Band Pull-Aparts', targetSets: 3, targetReps: '15' },
      { name: 'Farmer Carry', targetSets: 3, targetReps: '40yd' },
    ],
    B: [
      { name: 'Sumo Deadlift', targetSets: 4, targetReps: '5-6' },
      { name: 'Reverse Lunge w/ DBs', targetSets: 3, targetReps: '10/side' },
      { name: 'Chest Supported DB Row', targetSets: 3, targetReps: '10-12' },
      { name: 'Med Ball Rotational Slam', targetSets: 3, targetReps: '10/side' },
      { name: 'Band Face Pull', targetSets: 3, targetReps: '15' },
      { name: 'Suitcase Carry', targetSets: 3, targetReps: '40yd/side' },
    ],
    C: [
      { name: 'RDL (barbell)', targetSets: 4, targetReps: '6-8' },
      { name: 'Step-ups w/ DBs', targetSets: 3, targetReps: '10/side' },
      { name: 'Band Row', targetSets: 3, targetReps: '12-15' },
      { name: 'Med Ball Woodchop', targetSets: 3, targetReps: '10/side' },
      { name: 'Reverse Fly (DB)', targetSets: 3, targetReps: '12-15' },
      { name: 'Farmer Carry', targetSets: 3, targetReps: '40yd' },
    ],
  },
  'Push/Pull': {
    // Vertical push, vertical pull, horizontal push, power, second pull, arms.
    A: [
      { name: 'Standing OHP (barbell)', targetSets: 4, targetReps: '6-8' },
      // AMRAP rather than 8-10: at bodyweight this is a target, not a prescription, and a
      // rep count you cannot reach is a weekly reminder that you cannot reach it.
      { name: 'Pull-ups', targetSets: 3, targetReps: 'AMRAP' },
      { name: 'DB Chest Fly', targetSets: 3, targetReps: '10-12' },
      { name: 'Med Ball Rotational Slam', targetSets: 3, targetReps: '10/side' },
      { name: 'Band Lat Pulldown', targetSets: 3, targetReps: '12-15' },
      { name: 'Overhead Triceps Extension', targetSets: 3, targetReps: '10-12' },
    ],
    B: [
      { name: 'Standing OHP (DB)', targetSets: 4, targetReps: '8-10' },
      { name: 'Chin-ups', targetSets: 3, targetReps: 'AMRAP' },
      { name: 'DB Bench Press', targetSets: 3, targetReps: '8-10' },
      { name: 'Band Standing Rotation', targetSets: 3, targetReps: '12/side' },
      { name: 'Inverted Row', targetSets: 3, targetReps: '8-12' },
      { name: 'DB Curl', targetSets: 3, targetReps: '10-12' },
    ],
    // The one that needs nothing but a band and a floor -- which makes it the variation
    // that still works away from home.
    C: [
      { name: 'Pike Push-ups', targetSets: 3, targetReps: '8-12' },
      { name: 'Band Lat Pulldown', targetSets: 4, targetReps: '12-15' },
      { name: 'Push-ups', targetSets: 3, targetReps: '10-15' },
      { name: 'Med Ball Rotational Throw', targetSets: 3, targetReps: '10/side' },
      { name: 'Band Row', targetSets: 3, targetReps: '12-15' },
      { name: 'Triceps Dips', targetSets: 3, targetReps: '10-15' },
    ],
  },
};

/**
 * The extras, which have no variations.
 *
 * Ten minutes of mobility does not need three cuts, and maintaining them would be busywork
 * for a session you pick deliberately rather than one that comes round on a rotation.
 */
export const EXTRA_PROGRAM_EXERCISES: Record<(typeof EXTRA_PROGRAMS)[number], ProgramEntry[]> = {
  Mobility: [
    { name: '90/90 Hip Switches', targetSets: 2, targetReps: '8/side' },
    { name: 'Couch Stretch', targetSets: 2, targetReps: '45s/side' },
    { name: "World's Greatest Stretch", targetSets: 2, targetReps: '5/side' },
    { name: 'Thoracic Rotations', targetSets: 2, targetReps: '8/side' },
    { name: 'Deep Squat Hold', targetSets: 3, targetReps: '30-60s' },
    { name: 'Ankle Rocks', targetSets: 2, targetReps: '10/side' },
    { name: 'Cat-Cow', targetSets: 2, targetReps: '10' },
    { name: 'Standing Hamstring Stretch', targetSets: 2, targetReps: '30s/side' },
    // Displaced from Push/Pull, where it was standing in for a mobility program that did
    // not exist yet. It belongs here.
    { name: 'Hip Mobility Flow', targetSets: 1, targetReps: '10 min' },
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

/** True for a program that rotates through variations, as opposed to Mobility and Core. */
export function hasVariations(program: ProgramName): program is ScheduledProgram {
  return (PROGRAMS as readonly string[]).includes(program);
}

/**
 * The exercises for a session.
 *
 * The single entry point, so nothing downstream has to know whether a program has
 * variations. The extras ignore the variation entirely rather than pretending to have one.
 */
export function exercisesFor(program: ProgramName, variation: Variation = DEFAULT_VARIATION): ProgramEntry[] {
  if (hasVariations(program)) return PROGRAM_VARIATIONS[program][variation];
  return EXTRA_PROGRAM_EXERCISES[program as (typeof EXTRA_PROGRAMS)[number]];
}

/** Which variations a program offers -- empty for the extras, which have none. */
export function variationsFor(program: ProgramName): readonly Variation[] {
  return hasVariations(program) ? VARIATIONS : [];
}

/** Everything, for the case where the kit list is not the constraint. */
export const ALL_EQUIPMENT: readonly Equipment[] = EQUIPMENT;

/** True when your kit covers everything the exercise needs. Bodyweight movements need
 *  nothing, so they are always true -- which is what guarantees a session always exists. */
export function canPerform(exercise: Exercise, available: readonly Equipment[]): boolean {
  return exercise.equipment.every((kit) => available.includes(kit));
}

/** What you are short of, so a swap prompt can say why rather than just offering one. */
export function missingEquipment(exercise: Exercise, available: readonly Equipment[]): Equipment[] {
  return exercise.equipment.filter((kit) => !available.includes(kit));
}

/**
 * Alternatives to an exercise, matched on movement pattern and filtered by your kit.
 *
 * Pattern rather than muscle, because the job is to keep the session's shape: a push-up
 * stands in for a bench press, where a bicep curl would not, however much both are "arms
 * and chest".
 *
 * Library order is preserved rather than sorted by preference, so the alternative you chose
 * last week sits in the same place this week.
 */
export function swapsFor(name: string, available: readonly Equipment[]): Exercise[] {
  const exercise = exerciseByName(name);
  if (!exercise) return [];
  return Object.values(EXERCISE_LIBRARY).filter(
    (candidate) =>
      candidate.name !== exercise.name &&
      candidate.pattern === exercise.pattern &&
      canPerform(candidate, available)
  );
}

/** Serializes the kit list for the settings column. Comma separated and readable, like the
 *  weekday schedules, rather than a bitmask. */
export function serializeEquipment(available: readonly Equipment[]): string {
  return EQUIPMENT.filter((kit) => available.includes(kit)).join(',');
}

/**
 * Parses the stored column.
 *
 * An empty result stays empty, unlike the training-day schedule, which falls back to a
 * default. "I have no equipment" is a real answer -- the bodyweight variations exist to
 * serve exactly it -- so inventing a barbell for someone who owns none would be worse than
 * useless.
 */
export function parseEquipment(stored: string | null): Equipment[] {
  const named = new Set(
    (stored ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '')
  );
  // Filtered through EQUIPMENT rather than sorted afterwards, so the result is always in
  // the canonical order however it was stored.
  return EQUIPMENT.filter((kit) => named.has(kit));
}

/** Serializes the chosen variations as `program:letter` pairs -- readable in the database
 *  and in an export, and it survives a program being added or removed. */
export function serializeVariations(chosen: Partial<Record<ScheduledProgram, Variation>>): string {
  return PROGRAMS.filter((program) => chosen[program] != null)
    .map((program) => `${program}:${chosen[program]}`)
    .join(',');
}

/**
 * Parses the stored column.
 *
 * Absent, unrecognized and malformed all resolve to "not set", which the caller reads as A.
 * A is the routine every already-logged set belongs to, so falling back to it is the only
 * choice that cannot orphan history.
 */
export function parseVariations(stored: string | null): Partial<Record<ScheduledProgram, Variation>> {
  const chosen: Partial<Record<ScheduledProgram, Variation>> = {};
  for (const pair of (stored ?? '').split(',')) {
    // Split from the right: 'Push/Pull:B' has no colon in the name, but a future program
    // might, and the letter is always last.
    const at = pair.lastIndexOf(':');
    if (at === -1) continue;
    const program = pair.slice(0, at).trim();
    const variation = pair.slice(at + 1).trim();
    if (!(PROGRAMS as readonly string[]).includes(program)) continue;
    if (!(VARIATIONS as readonly string[]).includes(variation)) continue;
    chosen[program as ScheduledProgram] = variation as Variation;
  }
  return chosen;
}

/** The cut of a program you are currently on. A when nothing has been chosen. */
export function variationFor(
  program: ProgramName,
  chosen: Partial<Record<ScheduledProgram, Variation>>
): Variation {
  if (!hasVariations(program)) return DEFAULT_VARIATION;
  return chosen[program] ?? DEFAULT_VARIATION;
}

/** A kit list as a sentence, for the settings screen. */
export function describeEquipment(available: readonly Equipment[]): string {
  if (available.length === 0) return 'Bodyweight only — the app will only offer movements needing no kit.';
  if (available.length === EQUIPMENT.length) return 'Everything — no exercise will be filtered out.';
  return `You have: ${EQUIPMENT.filter((kit) => available.includes(kit)).join(', ')}.`;
}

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
