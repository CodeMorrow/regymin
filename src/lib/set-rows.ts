import { parseNumberInput } from '@/lib/calculations';
import { bestSetE1RM, type StrengthSet } from '@/lib/strength';

/** One set on the Lifting screen. Derived from the stored reps string, never stored itself. */
export interface SetRow {
  value: string;
  done: boolean;
}

const entriesOf = (reps: string | null | undefined) =>
  (reps ?? '').split(',').map((part) => part.trim()).filter((part) => part !== '');

/** A set this screen can step: a count, or a number of seconds, yards or minutes. */
const SET = /^(\d+)(s|yd|min)?$/;

/** The low end of a target in the units a set is recorded in: "30-45s/side" is "30s". "AMRAP" names no
 *  number, so it starts at 1, which is visibly there to be stepped. */
function lowTarget(target: string): string {
  const match = /^(\d+)(?:-\d+)?\s*(s|yd|min)?/.exec(target);
  return match ? `${match[1]}${match[2] ?? ''}` : '1';
}

/** The logged sets as done, then pending ones up to the target, each offering last time's number. */
export function setRows(reps: string, targetSets: number, previous: string | null, targetReps: string): SetRow[] {
  const done = entriesOf(reps);
  const last = entriesOf(previous).map((entry) => (SET.test(entry) ? entry : undefined));
  return Array.from({ length: Math.max(targetSets, done.length) }, (_, i) =>
    i < done.length
      ? { value: done[i], done: true }
      : { value: last[i] ?? done.findLast((entry) => SET.test(entry)) ?? last.findLast((entry) => entry != null) ?? lowTarget(targetReps), done: false }
  );
}

/** Removes the done set at `index`, or logs `value` as the next one. */
export function toggleSet(reps: string, index: number, value: string): string {
  const done = entriesOf(reps);
  if (index < done.length) done.splice(index, 1);
  else done.push(value);
  return done.join(',');
}

/** One step on a logged set: a rep or a minute, or five seconds or yards. Other text is left as typed. */
export function stepSet(reps: string, index: number, direction: 1 | -1): string {
  const done = entriesOf(reps);
  const match = SET.exec(done[index] ?? '');
  if (!match) return reps;
  const [, number, unit = ''] = match;
  const step = unit === 's' || unit === 'yd' ? 5 : 1;
  done[index] = `${Math.max(step, Number(number) + direction * step)}${unit}`;
  return done.join(',');
}

/** The weight a −/+ tap lands on, or null when there is nothing readable to step from. */
export function stepWeight(typed: string, last: number | null, delta: number): string | null {
  const from = typed === '' ? last : parseNumberInput(typed);
  return from == null ? null : String(Math.max(0, Number((from + delta).toFixed(2))));
}

type Effort = Pick<StrengthSet, 'weight' | 'reps' | 'assisted' | 'rir'>;

/** Whether today's best set estimates higher than last session's. */
export function strongerThanLast(now: Effort, previous: Effort | null | undefined): boolean {
  const blank = { date: '', exerciseName: '', loadLabel: null };
  const current = bestSetE1RM({ ...blank, ...now });
  const before = previous ? bestSetE1RM({ ...blank, ...previous }) : null;
  return current != null && before != null && current > before;
}
