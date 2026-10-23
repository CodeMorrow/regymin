import type { LiftEntry } from '@/db/schema';
import { describeLiftSession } from '@/lib/lift-format';

function lift(over: Partial<LiftEntry> = {}): LiftEntry {
  return {
    id: 1,
    date: '2026-08-10',
    dayType: 'Posterior',
    exerciseName: 'Barbell Deadlift',
    weight: null,
    loadLabel: null,
    reps: null,
    variation: null,
    assisted: false,
    rir: null,
    ...over,
  };
}

describe('describeLiftSession', () => {
  it('reads a loaded set as weight times reps', () => {
    expect(describeLiftSession(lift({ weight: 185, reps: '8,8,7' }), 'reps')).toBe('185 lb × 8,8,7');
  });

  it('shows the band instead of a weight when that is the load', () => {
    // The whole reason bands are a separate column: there is no number to show.
    expect(describeLiftSession(lift({ loadLabel: 'Green', reps: '15,15' }), 'reps')).toBe('Green × 15,15');
  });

  it('never multiplies a time or a distance by a load', () => {
    // "185 lb × 45s" is not a thing anyone has ever written down.
    expect(describeLiftSession(lift({ reps: '45s' }), 'time')).toBe('45s');
    expect(describeLiftSession(lift({ weight: 50, reps: '40yd' }), 'distance')).toBe('50 lb 40yd');
  });

  it('always says when a set was assisted', () => {
    expect(describeLiftSession(lift({ reps: '8,7,6', assisted: true }), 'reps')).toBe('8,7,6 (assisted)');
  });

  it('does not claim assistance on a set that had none', () => {
    expect(describeLiftSession(lift({ reps: '8,7,6' }), 'reps')).not.toMatch(/assisted/);
  });

  it('drops the multiplier when there is no load to multiply', () => {
    // "× 8,7,6" on a bodyweight set reads as a number that failed to render.
    expect(describeLiftSession(lift({ reps: '8,7,6' }), 'reps')).toBe('8,7,6');
  });

  it('falls back to a dash rather than an empty line', () => {
    expect(describeLiftSession(lift())).toBe('—');
  });

  it('still marks an otherwise empty set as assisted', () => {
    expect(describeLiftSession(lift({ assisted: true }))).toBe('— (assisted)');
  });

  it('drops a trailing .0 from a whole-number load', () => {
    expect(describeLiftSession(lift({ weight: 245, reps: '5' }), 'reps')).toBe('245 lb × 5');
  });
});

describe('effort', () => {
  it('says how much was left', () => {
    expect(describeLiftSession(lift({ weight: 185, reps: '8', rir: 2 }))).toBe('185 lb × 8 (2 left)');
  });

  it('says nothing about a rating the scale does not have, as the trend reads it as unrated', () => {
    // The screen offers 0 to 4. A stored 7 is read as unrated by the trend and the ladder, so the history
    // line must not report "7 left" as though it were a reserve.
    expect(describeLiftSession(lift({ weight: 185, reps: '8', rir: 7 }))).toBe('185 lb × 8');
    expect(describeLiftSession(lift({ weight: 185, reps: '8', rir: 5 }))).toBe('185 lb × 8');
    expect(describeLiftSession(lift({ weight: 185, reps: '8', rir: 4 }))).toBe('185 lb × 8 (4 left)');
  });

  it('says when there was nothing left', () => {
    // "0 left" reads like a typo. Failure is the thing that word means.
    expect(describeLiftSession(lift({ weight: 185, reps: '8', rir: 0 }))).toBe('185 lb × 8 (to failure)');
  });

  it('says nothing about a session that was never rated', () => {
    expect(describeLiftSession(lift({ weight: 185, reps: '8', rir: null }))).toBe('185 lb × 8');
  });

  it('states both when a set was assisted and rated', () => {
    expect(describeLiftSession(lift({ weight: null, reps: '5', assisted: true, rir: 1 }))).toBe('5 (assisted, 1 left)');
  });
});
