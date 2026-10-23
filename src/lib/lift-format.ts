import type { Metric } from '@/constants/exercises';
import type { LiftEntry } from '@/db/schema';
import { formatLiftWeight } from '@/lib/calculations';
import { validRir } from '@/lib/strength';

/**
 * One logged set, as a line you can read between sets: "185 lb × 8,8,7".
 *
 * Extracted from the screens that render it because it makes three decisions that are easy
 * to get quietly wrong, and a mistake in any of them shows a number that looks plausible:
 *
 * - A band label stands in for the weight when there is no weight, rather than both or
 *   neither appearing.
 * - Reps read as a multiplier ("185 lb × 8,8,7") but only when there is a load to multiply.
 *   Bodyweight reps are just "8,7,6"; a dangling "× 8,7,6" reads as a missing number. A
 *   time or distance is never multiplied either -- "185 lb × 45s" is not a thing.
 * - Assistance is always stated. Eight assisted reps and eight unassisted are different
 *   sets, and a history that conflates them is worse than one that shows nothing.
 * - Effort is shown where it was rated, because "185 lb x 8" says nothing about whether
 *   that was everything you had -- which is the difference between a lift that is stalling
 *   and one that is getting easier at the same numbers.
 */
export function describeLiftSession(entry: LiftEntry, metric?: Metric): string {
  const load = entry.weight != null ? `${formatLiftWeight(entry.weight)} lb` : entry.loadLabel;
  const multiplied = load != null && (metric === 'reps' || metric == null);
  const measure = entry.reps ? (multiplied ? `× ${entry.reps}` : entry.reps) : null;
  const parts = [load, measure].filter(Boolean).join(' ') || '—';
  const notes = [entry.assisted ? 'assisted' : null, describeEffort(entry.rir)].filter(Boolean).join(', ');
  return notes ? `${parts} (${notes})` : parts;
}

/** "2 left" / "to failure", or nothing at all for a session that was never rated. Written
 *  out rather than "RIR 2", which is jargon in a line meant to be read at a glance. */
export function describeEffort(stored: number | null): string | null {
  // The same reading the trend and the ladder take: a rating off the 0 to 4 scale is no rating.
  const rir = validRir(stored);
  if (rir == null) return null;
  return rir === 0 ? 'to failure' : `${rir} left`;
}
