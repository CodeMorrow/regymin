import type { Metric } from '@/constants/exercises';
import type { LiftEntry } from '@/db/schema';
import { formatLiftWeight } from '@/lib/calculations';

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
 */
export function describeLiftSession(entry: LiftEntry, metric?: Metric): string {
  const load = entry.weight != null ? `${formatLiftWeight(entry.weight)} lb` : entry.loadLabel;
  const multiplied = load != null && (metric === 'reps' || metric == null);
  const measure = entry.reps ? (multiplied ? `× ${entry.reps}` : entry.reps) : null;
  const parts = [load, measure].filter(Boolean).join(' ') || '—';
  return entry.assisted ? `${parts} (assisted)` : parts;
}
