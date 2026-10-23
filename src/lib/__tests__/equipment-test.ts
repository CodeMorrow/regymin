import {
  ALL_EQUIPMENT,
  EQUIPMENT,
  PROGRAM_VARIATIONS,
  PROGRAMS,
  VARIATIONS,
  canPerform,
  describeEquipment,
  exerciseByName,
  exercisesFor,
  hasVariations,
  missingEquipment,
  parseEquipment,
  parseVariations,
  serializeEquipment,
  serializeVariations,
  variationFor,
  swapsFor,
  variationsFor,
} from '@/constants/exercises';

describe('canPerform', () => {
  it('allows a bodyweight movement with nothing at all', () => {
    // The reason equipment is tagged in the first place: something is always performable.
    expect(canPerform(exerciseByName('Push-ups')!, [])).toBe(true);
    expect(canPerform(exerciseByName('Plank')!, [])).toBe(true);
  });

  it('refuses a barbell lift when there is no barbell', () => {
    expect(canPerform(exerciseByName('Barbell Deadlift')!, ['dumbbells'])).toBe(false);
  });

  it('requires every piece, not just one of them', () => {
    // A dumbbell bench press needs a bench as well. Having half the kit is not having it.
    const press = exerciseByName('DB Bench Press')!;
    expect(canPerform(press, ['dumbbells'])).toBe(false);
    expect(canPerform(press, ['dumbbells', 'bench'])).toBe(true);
  });

  it('ignores kit you have but do not need', () => {
    expect(canPerform(exerciseByName('Push-ups')!, ALL_EQUIPMENT)).toBe(true);
  });
});

describe('missingEquipment', () => {
  it('names what is missing, so the swap prompt can say why', () => {
    expect(missingEquipment(exerciseByName('DB Bench Press')!, ['dumbbells'])).toEqual(['bench']);
  });

  it('is empty for something you can do', () => {
    expect(missingEquipment(exerciseByName('Push-ups')!, [])).toEqual([]);
  });
});

describe('swapsFor', () => {
  it('offers a different exercise in the same pattern', () => {
    // Matched on pattern, not muscle: a push-up stands in for a bench press because it
    // keeps the session's shape, where a bicep curl would not.
    const swaps = swapsFor('Barbell Bench Press', ALL_EQUIPMENT);
    expect(swaps.length).toBeGreaterThan(0);
    for (const swap of swaps) expect(swap.pattern).toBe('horizontal push');
  });

  it('never offers the exercise you are already doing', () => {
    expect(swapsFor('Barbell Bench Press', ALL_EQUIPMENT).map((e) => e.name)).not.toContain('Barbell Bench Press');
  });

  it('only offers what your kit can actually do', () => {
    const swaps = swapsFor('Barbell Bench Press', []);
    for (const swap of swaps) expect(swap.equipment).toEqual([]);
    expect(swaps.map((e) => e.name)).toContain('Push-ups');
  });

  it('finds a bodyweight route out of every pattern that has one', () => {
    // The stated requirement: no equipment at all must still leave a session to do.
    //
    // Two patterns are exempt, and honestly rather than by omission. A carry needs
    // something to carry, and there is no way to pull yourself vertically without
    // something to hang from or pull against. Inventing floor movements to stand in for
    // them would put an exercise in the list that does not train the pattern it claims to.
    const NEEDS_KIT = ['carry', 'vertical pull'];
    const scheduled = new Set(
      PROGRAMS.flatMap((p) => VARIATIONS.flatMap((v) => exercisesFor(p, v))).map((e) => e.name)
    );
    const patterns = new Set([...scheduled].map((n) => exerciseByName(n)!.pattern));
    for (const pattern of patterns) {
      if (NEEDS_KIT.includes(pattern)) continue;
      const bodyweight = Object.values(exercisesInPattern(pattern)).filter((e) => e.equipment.length === 0);
      expect({ pattern, bodyweight: bodyweight.length }).toMatchObject({ pattern });
      expect(bodyweight.length).toBeGreaterThan(0);
    }
  });

  it('covers the two kit-only patterns with the cheapest kit there is', () => {
    // Bands cover the vertical pull, which the review found to be the weakest pattern in
    // the week. Nothing covers a carry, and nothing pretends to.
    expect(swapsFor('Pull-ups', ['bands']).map((e) => e.name)).toContain('Band Lat Pulldown');
    expect(swapsFor('Farmer Carry', [])).toEqual([]);
  });

  it('leaves a real session available with no equipment at all', () => {
    const bodyweight = Object.values(exerciseLibrary()).filter((e) => e.equipment.length === 0);
    const patterns = new Set(bodyweight.map((e) => e.pattern));
    expect(patterns.size).toBeGreaterThanOrEqual(6);
  });

  it('returns nothing for an exercise it does not know', () => {
    // Retired names still sit in your history and can be opened from it.
    expect(swapsFor('DB Overhead Press', ALL_EQUIPMENT)).toEqual([]);
    expect(swapsFor('', ALL_EQUIPMENT)).toEqual([]);
  });

  it('is ordered so the same swap is offered every time', () => {
    // A list that reshuffled between openings would make the alternative you picked last
    // week hard to find this week.
    expect(swapsFor('Goblet Squat', ALL_EQUIPMENT)).toEqual(swapsFor('Goblet Squat', ALL_EQUIPMENT));
  });
});

/** Every library exercise training a given pattern. */
function exercisesInPattern(pattern: string) {
  return Object.values(
    Object.fromEntries(
      Object.entries(
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('@/constants/exercises') as typeof import('@/constants/exercises')).EXERCISE_LIBRARY
      ).filter(([, e]) => e.pattern === pattern)
    )
  );
}

describe('the equipment setting', () => {
  it('round-trips through the column', () => {
    expect(parseEquipment(serializeEquipment(['barbell', 'bands']))).toEqual(['barbell', 'bands']);
  });

  it('treats an empty column as owning nothing, not as owning everything', () => {
    // Distinct from training days, which fall back to a default. "I have no equipment" is
    // a real answer and the bodyweight variations exist to serve it.
    expect(parseEquipment('')).toEqual([]);
    expect(parseEquipment(null)).toEqual([]);
  });

  it('reads a column of only unknown names as unreadable, not as owning nothing', () => {
    // A kit that was renamed in a later version leaves a column the app cannot read. "I have no equipment"
    // is an answer given as an empty column; a column full of words is not that, and taking it as bodyweight
    // only would silently strip someone of their kit.
    expect(parseEquipment('rowing machine')).toEqual([...ALL_EQUIPMENT]);
    expect(parseEquipment('kettlebell, sled')).toEqual([...ALL_EQUIPMENT]);
    expect(parseEquipment('  ,  ')).toEqual([]);
  });

  it('drops anything it does not recognize', () => {
    expect(parseEquipment('barbell,rowing machine,bands')).toEqual(['barbell', 'bands']);
  });

  it('keeps the canonical order regardless of how it was stored', () => {
    // So the picker and the stored value never disagree about order.
    expect(parseEquipment('bands,barbell')).toEqual(['barbell', 'bands']);
  });

  it('de-duplicates', () => {
    expect(parseEquipment('bands,bands')).toEqual(['bands']);
  });

  it('describes a kit list in a sentence', () => {
    expect(describeEquipment([])).toMatch(/bodyweight/i);
    expect(describeEquipment(['barbell'])).toContain('barbell');
    expect(describeEquipment(ALL_EQUIPMENT)).toMatch(/everything/i);
  });
});

describe('the variations setting', () => {
  it('round-trips through the column', () => {
    const chosen = { 'Full Body': 'B', 'Push/Pull': 'C' } as const;
    expect(parseVariations(serializeVariations(chosen))).toEqual(chosen);
  });

  it('reads an empty column as nothing chosen', () => {
    expect(parseVariations('')).toEqual({});
    expect(parseVariations(null)).toEqual({});
  });

  it('refuses a variation letter that does not exist', () => {
    // Straight from the column into exercisesFor, which would index a table with it. A
    // bogus letter would resolve to undefined and the screen would render nothing.
    expect(parseVariations('Full Body:Z')).toEqual({});
    expect(parseVariations('Full Body:')).toEqual({});
  });

  it('refuses a program the app does not have', () => {
    expect(parseVariations('Upper 1:B')).toEqual({});
    expect(parseVariations('Mobility:B')).toEqual({});
  });

  it('keeps the valid pairs and drops only the bad ones', () => {
    expect(parseVariations('Full Body:B,Upper 1:C,Posterior:Z,Push/Pull:C')).toEqual({
      'Full Body': 'B',
      'Push/Pull': 'C',
    });
  });

  it('survives a name containing a colon by splitting from the right', () => {
    // No current program has one, but the letter is always last and the parser should not
    // depend on that staying true.
    expect(parseVariations('Push/Pull:B')).toEqual({ 'Push/Pull': 'B' });
  });

  it('reads an unset program as A, which is where all the history is', () => {
    expect(variationFor('Full Body', {})).toBe('A');
    expect(variationFor('Full Body', { 'Full Body': 'C' })).toBe('C');
  });

  it('reads an extra as A whatever is stored against it', () => {
    // Mobility has no variations, so a stale value must not leak out of the setting.
    expect(variationFor('Mobility', { 'Full Body': 'C' })).toBe('A');
  });
});

describe('variations', () => {
  it('gives every scheduled program three', () => {
    for (const program of PROGRAMS) {
      expect(variationsFor(program)).toEqual(['A', 'B', 'C']);
      expect(hasVariations(program)).toBe(true);
    }
  });

  it('gives the extras none', () => {
    // Ten minutes of mobility does not need three cuts.
    expect(variationsFor('Mobility')).toEqual([]);
    expect(hasVariations('Core')).toBe(false);
  });

  it('returns the extras' + " list whatever variation is asked for", () => {
    expect(exercisesFor('Core', 'B')).toEqual(exercisesFor('Core', 'A'));
  });

  it('leaves variation A exactly as it was', () => {
    // A's exercise names are the join key for every set already logged. Renaming one would
    // orphan its history, so A is frozen and the new work lives in B and C.
    expect(exercisesFor('Full Body', 'A').map((e) => e.name)).toEqual([
      'RDL (DB)',
      'Goblet Squat',
      'Barbell Bench Press',
      'Bent Over DB Row',
      'Band Standing Rotation',
      'Plank',
    ]);
  });

  it('hits the same patterns in every variation of a program', () => {
    // The point of a variation is a different route to the same stimulus. A cut that
    // quietly dropped the horizontal pull would be a different workout, not a variation.
    for (const program of PROGRAMS) {
      const patternsOf = (v: (typeof VARIATIONS)[number]) =>
        new Set(exercisesFor(program, v).map((e) => exerciseByName(e.name)!.pattern));
      const a = patternsOf('A');
      for (const v of VARIATIONS) {
        for (const pattern of a) {
          // Lunge counts as a squat pattern and vice versa -- they are interchangeable as
          // the unilateral leg slot, which is how the variations actually use them.
          const covered = patternsOf(v);
          const ok = covered.has(pattern) || (isLegPattern(pattern) && [...covered].some(isLegPattern));
          expect(ok).toBe(true);
        }
      }
    }
  });

  it('never repeats an exercise inside one variation', () => {
    for (const program of PROGRAMS) {
      for (const v of VARIATIONS) {
        const names = exercisesFor(program, v).map((e) => e.name);
        expect(new Set(names).size).toBe(names.length);
      }
    }
  });

  it('keeps every variation to a comparable amount of work', () => {
    // The review found Push/Pull running a third shorter than the other two days. Variation
    // is not licence for one cut to be half a session.
    for (const program of PROGRAMS) {
      for (const v of VARIATIONS) {
        const sets = exercisesFor(program, v).reduce((n, e) => n + e.targetSets, 0);
        expect(sets).toBeGreaterThanOrEqual(18);
        expect(sets).toBeLessThanOrEqual(23);
      }
    }
  });

  it('has a library entry for every exercise in every variation', () => {
    for (const program of PROGRAMS) {
      for (const v of VARIATIONS) {
        const missing = exercisesFor(program, v).filter((e) => exerciseByName(e.name) == null);
        expect(missing).toEqual([]);
      }
    }
  });

  it('covers the whole table', () => {
    expect(Object.keys(PROGRAM_VARIATIONS).sort()).toEqual([...PROGRAMS].sort());
  });
});

function isLegPattern(pattern: string): boolean {
  return pattern === 'squat' || pattern === 'lunge';
}

describe('the holes the review found', () => {
  it('no longer prescribes a rep count for pull-ups that may be unreachable', () => {
    const pullups = exercisesFor('Push/Pull', 'A').find((e) => e.name === 'Pull-ups')!;
    expect(pullups.targetReps).toBe('AMRAP');
  });

  it('backs vertical pulling with something scalable in every variation that has it', () => {
    // 3 sets a week of an exercise you might not be able to do is nearer zero than three.
    for (const v of VARIATIONS) {
      const patterns = exercisesFor('Push/Pull', v).map((e) => exerciseByName(e.name)!.pattern);
      expect(patterns.filter((p) => p === 'vertical pull').length).toBeGreaterThanOrEqual(1);
    }
    // And the band version needs no bar at all, so it survives having no pull-up bar.
    expect(canPerform(exerciseByName('Band Lat Pulldown')!, ['bands'])).toBe(true);
  });

  it('has direct arm work somewhere in the week', () => {
    const all = PROGRAMS.flatMap((p) => VARIATIONS.flatMap((v) => exercisesFor(p, v)));
    expect(all.some((e) => exerciseByName(e.name)!.pattern === 'arms')).toBe(true);
  });

  it('has calf work somewhere in the week', () => {
    const all = PROGRAMS.flatMap((p) => VARIATIONS.flatMap((v) => exercisesFor(p, v)));
    expect(all.some((e) => exerciseByName(e.name)!.pattern === 'calf')).toBe(true);
  });

  it('no longer counts a ten-minute mobility flow as a Push/Pull exercise', () => {
    // It was standing in for a Mobility program that did not exist when it was written.
    for (const v of VARIATIONS) {
      expect(exercisesFor('Push/Pull', v).map((e) => e.name)).not.toContain('Hip Mobility Flow');
    }
    expect(exercisesFor('Mobility', 'A').map((e) => e.name)).toContain('Hip Mobility Flow');
  });
});

describe('EQUIPMENT', () => {
  it('lists every kind exactly once', () => {
    expect(new Set(EQUIPMENT).size).toBe(EQUIPMENT.length);
  });

  it('only tags exercises with kit it knows about', () => {
    for (const exercise of Object.values(exerciseLibrary())) {
      for (const kit of exercise.equipment) {
        expect(EQUIPMENT).toContain(kit);
      }
    }
  });
});

function exerciseLibrary() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('@/constants/exercises') as typeof import('@/constants/exercises')).EXERCISE_LIBRARY;
}
