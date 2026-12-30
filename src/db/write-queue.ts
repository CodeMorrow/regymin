let queue: Promise<unknown> = Promise.resolve();

/** Serializes DB work across all screens onto a single queue. `withTransactionAsync`
 *  (used by lifting.tsx's multi-statement save, restore and Reset) is explicitly non-exclusive -- per its
 *  own doc comment, another statement issued on the same connection while it's mid-transaction
 *  runs inside that open transaction: a write is rolled back with it if it later fails, and a read sees
 *  half-replaced rows. Every screen's top-level write call site should go through this. Do not call it from
 *  inside a function that's already running as a queued task -- it would wait on itself
 *  and deadlock. */
export function serializeWrite<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

/** The same queue, for reads: a load waits out a restore or Reset, and neither starts in the middle of one. */
export const serializeRead = serializeWrite;
