import { takeFault } from '@/dev/faults';

/**
 * Makes the database fail on request.
 *
 * Every screen reads and writes through one database object, so patching its methods once
 * reaches all of them without touching a single query. Each patched method asks the fault
 * switchboard first and throws before calling the real one, so an injected failure can never
 * leave a row half written.
 *
 * Two deliberate omissions. `serializeAsync` is left alone, because that is what the file
 * backup is made from and a test of "writes fail" should not also break it. And the
 * statements that end a transaction are never failed: a transaction that fails to roll back
 * stays open, and the next write then dies with "cannot start a transaction within a
 * transaction", which is a different bug from the one being tested.
 */

/** Any class: the real `SQLiteDatabase` has no index signature, so its methods are reached
 *  through a cast below rather than demanded of the caller. */
type Patchable = { prototype: object };
type Method = (this: unknown, ...args: unknown[]) => unknown;

const READS = ['getAllAsync', 'getFirstAsync'] as const;
const WRITES = ['runAsync', 'execAsync', 'withTransactionAsync', 'withExclusiveTransactionAsync'] as const;

/** Statements that open or close a transaction. Matched at the start, so a note that merely
 *  contains the word ROLLBACK is still failed like any other write. */
const TRANSACTION_CONTROL = /^\s*(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

const WRAPPED = Symbol('faultWrapped');

export function installDbFaults(database: Patchable): () => void {
  const prototype = database.prototype as Record<string, unknown>;
  const restore: (() => void)[] = [];

  const wrap = (name: string, kind: 'db-read' | 'db-write', message: string) => {
    const original = prototype[name] as (Method & { [WRAPPED]?: true }) | undefined;
    if (typeof original !== 'function' || original[WRAPPED]) return;

    const wrapped: Method & { [WRAPPED]?: true } = function (this: unknown, ...args: unknown[]) {
      const sql = typeof args[0] === 'string' ? args[0] : '';
      const exempt = name === 'execAsync' && TRANSACTION_CONTROL.test(sql);
      if (!exempt && takeFault(kind)) return Promise.reject(new Error(message));
      return original.apply(this, args);
    };
    wrapped[WRAPPED] = true;

    prototype[name] = wrapped;
    restore.push(() => {
      prototype[name] = original;
    });
  };

  for (const name of READS) wrap(name, 'db-read', 'Injected fault: database read');
  for (const name of WRITES) wrap(name, 'db-write', 'Injected fault: database write');

  return () => {
    restore.forEach((undo) => undo());
    restore.length = 0;
  };
}
