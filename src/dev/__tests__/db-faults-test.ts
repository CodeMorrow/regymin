import { clearFaults, setFault } from '@/dev/faults';
import { installDbFaults } from '@/dev/db-faults';

/**
 * Failing the database on purpose.
 *
 * Every screen reads and writes through the same database object, so patching its methods
 * once reaches all of them. What has to hold: a fault throws *before* the real method runs,
 * so an injected failure can never leave a half-written row behind; and the commands that
 * close a transaction are never failed, because failing a ROLLBACK would leave one open.
 */

class FakeDatabase {
  log: string[] = [];
  async getAllAsync(sql: string) {
    this.log.push(`getAll:${sql}`);
    return ['row'];
  }
  async getFirstAsync(sql: string) {
    this.log.push(`getFirst:${sql}`);
    return 'row';
  }
  async runAsync(sql: string) {
    this.log.push(`run:${sql}`);
    return { changes: 1 };
  }
  async execAsync(sql: string) {
    this.log.push(`exec:${sql}`);
  }
  async withTransactionAsync(task: () => Promise<void>) {
    this.log.push('transaction');
    await task();
  }
  async withExclusiveTransactionAsync(task: () => Promise<void>) {
    this.log.push('exclusive');
    await task();
  }
  async serializeAsync() {
    this.log.push('serialize');
    return new Uint8Array([1]);
  }
}

let uninstall: () => void;
let db: FakeDatabase;

beforeEach(() => {
  clearFaults();
  uninstall = installDbFaults(FakeDatabase as never);
  db = new FakeDatabase();
});

afterEach(() => {
  uninstall();
  clearFaults();
});

describe('with no fault armed', () => {
  it('leaves every method doing exactly what it did', async () => {
    expect(await db.getAllAsync('a')).toEqual(['row']);
    expect(await db.getFirstAsync('b')).toBe('row');
    expect(await db.runAsync('c')).toEqual({ changes: 1 });
    await db.execAsync('d');
    await db.withTransactionAsync(async () => {});
    expect(db.log).toEqual(['getAll:a', 'getFirst:b', 'run:c', 'exec:d', 'transaction']);
  });

  it('passes arguments and the instance through', async () => {
    const task = jest.fn(async () => {});
    await db.withTransactionAsync(task);

    expect(task).toHaveBeenCalledTimes(1);
  });
});

describe('a read fault', () => {
  it.each(['getAllAsync', 'getFirstAsync'] as const)('fails %s, before it touches anything', async (method) => {
    setFault('db-read', 'on');

    await expect(db[method]('select')).rejects.toThrow(/Injected fault/);
    expect(db.log).toEqual([]);
  });

  it('leaves writes alone', async () => {
    setFault('db-read', 'on');

    await expect(db.runAsync('insert')).resolves.toEqual({ changes: 1 });
  });

  it('fails only the next read when it is a one-shot', async () => {
    setFault('db-read', 'once');

    await expect(db.getAllAsync('first')).rejects.toThrow(/Injected fault/);
    await expect(db.getAllAsync('second')).resolves.toEqual(['row']);
  });

  it('says which kind of failure it is, so it is not mistaken for a real one', async () => {
    setFault('db-read', 'on');

    await expect(db.getAllAsync('x')).rejects.toThrow('Injected fault: database read');
  });
});

describe('a write fault', () => {
  it.each(['runAsync', 'execAsync'] as const)('fails %s, before it touches anything', async (method) => {
    setFault('db-write', 'on');

    await expect(db[method]('insert')).rejects.toThrow('Injected fault: database write');
    expect(db.log).toEqual([]);
  });

  it('fails a transaction before it opens, so there is nothing to roll back', async () => {
    setFault('db-write', 'on');
    const task = jest.fn(async () => {});

    await expect(db.withTransactionAsync(task)).rejects.toThrow('Injected fault: database write');
    await expect(db.withExclusiveTransactionAsync(task)).rejects.toThrow('Injected fault: database write');

    expect(task).not.toHaveBeenCalled();
    expect(db.log).toEqual([]);
  });

  it('leaves reads alone', async () => {
    setFault('db-write', 'on');

    await expect(db.getAllAsync('select')).resolves.toEqual(['row']);
    await expect(db.getFirstAsync('select')).resolves.toBe('row');
  });

  it.each(['BEGIN', 'begin transaction', 'COMMIT', 'ROLLBACK', 'rollback;', 'SAVEPOINT a', 'RELEASE a'])(
    'never fails %p, because failing the end of a transaction would strand it open',
    async (sql) => {
      setFault('db-write', 'on');

      await expect(db.execAsync(sql)).resolves.toBeUndefined();
      expect(db.log).toEqual([`exec:${sql}`]);
    }
  );

  it('does not exempt a statement that merely mentions one of those words', async () => {
    setFault('db-write', 'on');

    await expect(db.execAsync('UPDATE t SET note = "ROLLBACK"')).rejects.toThrow(/Injected fault/);
  });

  it('fails only the next write when it is a one-shot', async () => {
    setFault('db-write', 'once');

    await expect(db.runAsync('first')).rejects.toThrow(/Injected fault/);
    await expect(db.runAsync('second')).resolves.toEqual({ changes: 1 });
  });
});

describe('what it does not touch', () => {
  it('never fails a serialize, which is what the database backup is made from', async () => {
    setFault('db-read', 'on');
    setFault('db-write', 'on');

    await expect(db.serializeAsync()).resolves.toEqual(new Uint8Array([1]));
  });
});

describe('installing', () => {
  it('leaves nothing behind when two installs are both undone, in the order they were made', async () => {
    // Undone out of order, a wrapper that wrapped a wrapper would put the first one back.
    const second = installDbFaults(FakeDatabase as never);
    uninstall();
    second();
    setFault('db-read', 'on');

    await expect(db.getAllAsync('x')).resolves.toEqual(['row']);
    uninstall = installDbFaults(FakeDatabase as never);
  });

  it('can be undone, restoring the original methods', async () => {
    setFault('db-read', 'on');
    uninstall();

    await expect(db.getAllAsync('x')).resolves.toEqual(['row']);
    uninstall = installDbFaults(FakeDatabase as never);
  });

  it('is safe to install twice, without wrapping the wrapper', async () => {
    const second = installDbFaults(FakeDatabase as never);
    setFault('db-read', 'once');

    await expect(db.getAllAsync('a')).rejects.toThrow(/Injected fault/);
    await expect(db.getAllAsync('b')).resolves.toEqual(['row']);
    second();
  });
});
