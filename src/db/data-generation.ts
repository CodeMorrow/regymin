/**
 * A counter that goes up whenever the whole database is replaced (cloud restore, Reset).
 *
 * Lifting loads its sets once per date rather than on focus, so it keeps typed input while you
 * tab away. Nothing it depends on changes when another screen replaces every row, so it kept
 * showing the pre-restore form, and its Save deleted the rows the restore had just brought in.
 * Read it with `useSyncExternalStore(subscribeDataGeneration, getDataGeneration)`.
 */
let generation = 0;
const listeners = new Set<() => void>();

export function subscribeDataGeneration(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getDataGeneration = () => generation;

export function bumpDataGeneration(): void {
  generation += 1;
  listeners.forEach((listener) => listener());
}

/** A restore is writing. Held here, not in the screen that started it, which can be closed before it ends. */
let restoring = false;

export const getIsRestoring = () => restoring;

export function setIsRestoring(value: boolean): void {
  restoring = value;
  listeners.forEach((listener) => listener());
}
