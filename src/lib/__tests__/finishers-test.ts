import {
  FINISHERS,
  FINISHER_FOCUS_BY_PROGRAM,
  WHEEL_WEDGES,
  drawWheel,
  finisherByName,
  finisherDurationSec,
  finishersFor,
} from '@/constants/finishers';
import { GOLF_LABEL, REST_LABEL, RUN_LABEL } from '@/lib/calculations';

const ALL = Object.values(FINISHERS);

describe('the circuits themselves', () => {
  it('gives every circuit a unique name', () => {
    // The name is the identity: it is the wheel label, the route param and the value
    // written to daily_entries.finisher. Two circuits sharing one would make history
    // ambiguous and the detail screen pick arbitrarily.
    const names = ALL.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('keys every circuit by its own name', () => {
    for (const [key, circuit] of Object.entries(FINISHERS)) {
      expect(circuit.name).toBe(key);
    }
  });

  it('runs every circuit between five and ten minutes', () => {
    // The whole premise: long enough to be worth doing, short enough that landing on one
    // after a full session is not a second workout.
    for (const circuit of ALL) {
      const seconds = finisherDurationSec(circuit);
      expect(seconds).toBeGreaterThanOrEqual(5 * 60);
      expect(seconds).toBeLessThanOrEqual(10 * 60);
    }
  });

  it('counts a per-side step for both sides', () => {
    // 40 seconds a side is 80 seconds of work. Counting it once would under-report every
    // circuit that has one, which is most of them.
    const oneSided = { name: 'x', focus: 'core' as const, rounds: 1, blurb: '', steps: [{ movement: 'Side Plank', seconds: 40, perSide: true }] };
    expect(finisherDurationSec(oneSided)).toBe(80);
  });

  it('multiplies by the number of rounds', () => {
    const twice = { name: 'x', focus: 'core' as const, rounds: 2, blurb: '', steps: [{ movement: 'Plank', seconds: 60 }] };
    expect(finisherDurationSec(twice)).toBe(120);
  });

  it('gives every circuit real steps and a reason to exist', () => {
    for (const circuit of ALL) {
      expect(circuit.steps.length).toBeGreaterThanOrEqual(4);
      expect(circuit.steps.length).toBeLessThanOrEqual(8);
      expect(circuit.rounds).toBeGreaterThanOrEqual(1);
      expect(circuit.blurb.length).toBeGreaterThan(20);
      expect(circuit.name.length).toBeGreaterThan(0);
    }
  });

  it('varies the work interval rather than timing everything the same', () => {
    // A movement held on one side wants longer than a squat hop. A circuit where every
    // step is 40 seconds is a circuit nobody thought about.
    for (const circuit of ALL) {
      expect(new Set(circuit.steps.map((s) => s.seconds)).size).toBeGreaterThan(1);
    }
  });

  it('never repeats a movement inside one circuit', () => {
    for (const circuit of ALL) {
      const movements = circuit.steps.map((s) => s.movement);
      expect(new Set(movements).size).toBe(movements.length);
    }
  });

  it('keeps every step to a sane interval', () => {
    for (const circuit of ALL) {
      for (const step of circuit.steps) {
        expect(step.seconds).toBeGreaterThanOrEqual(20);
        expect(step.seconds).toBeLessThanOrEqual(90);
        expect(step.movement.length).toBeGreaterThan(2);
      }
    }
  });
});

describe('what each workout type can land on', () => {
  it('complements the session rather than repeating it', () => {
    // The rule the pools encode: finish with what you did not just train. After Push/Pull
    // your pressing and pulling are done, so more of it is junk volume on tired tissue.
    expect(FINISHER_FOCUS_BY_PROGRAM['Push/Pull']).not.toContain('upper');
    expect(FINISHER_FOCUS_BY_PROGRAM.Posterior).not.toContain('lower');
    expect(FINISHER_FOCUS_BY_PROGRAM[RUN_LABEL]).not.toContain('conditioning');
    expect(FINISHER_FOCUS_BY_PROGRAM.Core).not.toContain('core');
  });

  it('offers core after every session that is not itself core', () => {
    // Core is fresh after all of them, which is exactly why it belongs everywhere -- and
    // it is what makes an ab burnout a possibility on any day without a fixed wedge.
    for (const program of ['Full Body', 'Posterior', 'Push/Pull', RUN_LABEL, 'Mobility']) {
      expect(FINISHER_FOCUS_BY_PROGRAM[program]).toContain('core');
    }
  });

  it('has enough circuits to fill a wheel for every workout type', () => {
    // The wheel draws distinct wedges. A pool smaller than the wheel would either repeat
    // a circuit or leave a gap.
    for (const program of Object.keys(FINISHER_FOCUS_BY_PROGRAM)) {
      expect(finishersFor(program).length).toBeGreaterThanOrEqual(WHEEL_WEDGES);
    }
  });

  it('only ever returns circuits the day actually allows', () => {
    for (const [program, focuses] of Object.entries(FINISHER_FOCUS_BY_PROGRAM)) {
      for (const circuit of finishersFor(program)) {
        expect(focuses).toContain(circuit.focus);
      }
    }
  });

  it('has no wheel on a rest day', () => {
    expect(finishersFor(REST_LABEL)).toEqual([]);
    expect(finishersFor(GOLF_LABEL)).toEqual([]);
  });

  it('has no wheel for a workout type it does not know', () => {
    // Retired program names still sit in your history, and an unknown label must hide the
    // feature rather than throw.
    expect(finishersFor('Upper 1')).toEqual([]);
    expect(finishersFor('')).toEqual([]);
    expect(finishersFor(null)).toEqual([]);
  });

  it('uses every circuit somewhere', () => {
    // A circuit no day can land on is content nobody will ever see.
    const reachable = new Set(Object.keys(FINISHER_FOCUS_BY_PROGRAM).flatMap((p) => finishersFor(p).map((f) => f.name)));
    expect(reachable.size).toBe(ALL.length);
  });
});

describe('finisherByName', () => {
  it('finds a circuit', () => {
    expect(finisherByName(ALL[0].name)?.name).toBe(ALL[0].name);
  });

  it('returns null for one it does not know', () => {
    // The detail screen is reachable from history, which can hold a circuit name from a
    // build that has since renamed or dropped it.
    expect(finisherByName('Nonexistent')).toBeNull();
    expect(finisherByName('')).toBeNull();
  });
});

describe('drawWheel', () => {
  const pool = finishersFor('Full Body');

  it('fills the wheel', () => {
    expect(drawWheel(pool, () => 0.5)).toHaveLength(WHEEL_WEDGES);
  });

  it('never shows the same circuit twice', () => {
    for (let i = 0; i < 50; i++) {
      const wedges = drawWheel(pool, Math.random).map((f) => f.name);
      expect(new Set(wedges).size).toBe(wedges.length);
    }
  });

  it('only draws from the pool it was given', () => {
    const names = new Set(pool.map((f) => f.name));
    for (const wedge of drawWheel(pool, Math.random)) {
      expect(names.has(wedge.name)).toBe(true);
    }
  });

  it('does not always draw the same eight', () => {
    // The pool is bigger than the wheel, so which circuits appear is itself part of the
    // variety. A deterministic draw would make the extra circuits unreachable.
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      for (const wedge of drawWheel(pool, Math.random)) seen.add(wedge.name);
    }
    expect(seen.size).toBe(pool.length);
  });

  it('returns what it has when the pool is smaller than the wheel', () => {
    expect(drawWheel(pool.slice(0, 3), Math.random)).toHaveLength(3);
    expect(drawWheel([], Math.random)).toEqual([]);
  });

  it('does not mutate the pool it was given', () => {
    const original = [...pool];
    drawWheel(pool, Math.random);
    expect(pool).toEqual(original);
  });
});
