import {
  FAULTS,
  activeFaults,
  clearFaults,
  getFault,
  isFaultMenuEnabled,
  setFault,
  subscribeFaults,
  takeFault,
} from '@/dev/faults';

/**
 * The fault registry behind the developer menu.
 *
 * Two things matter more than any convenience. It must do nothing at all in a build that was
 * not made to have it -- a production app that can be told to fail is a footgun, not a
 * feature -- and a fault must be easy to see and easy to put away, so a forgotten one cannot
 * pass for a broken app.
 */

type DevGlobal = { __DEV__?: boolean };
const devGlobal = globalThis as DevGlobal;
const ORIGINAL_DEV = devGlobal.__DEV__;
const ORIGINAL_ENV = process.env.EXPO_PUBLIC_FAULT_MENU;

function build({ dev, flag }: { dev: boolean; flag?: string }) {
  devGlobal.__DEV__ = dev;
  if (flag === undefined) delete process.env.EXPO_PUBLIC_FAULT_MENU;
  else process.env.EXPO_PUBLIC_FAULT_MENU = flag;
}

beforeEach(() => {
  build({ dev: true });
  clearFaults();
});

afterEach(() => {
  clearFaults();
  devGlobal.__DEV__ = ORIGINAL_DEV;
  if (ORIGINAL_ENV === undefined) delete process.env.EXPO_PUBLIC_FAULT_MENU;
  else process.env.EXPO_PUBLIC_FAULT_MENU = ORIGINAL_ENV;
});

describe('whether the menu exists in this build', () => {
  it('is on in a development build', () => {
    build({ dev: true });
    expect(isFaultMenuEnabled()).toBe(true);
  });

  it('is on in a release build that was made with the flag', () => {
    build({ dev: false, flag: '1' });
    expect(isFaultMenuEnabled()).toBe(true);
  });

  it('is off in a release build without the flag, which is what production is', () => {
    build({ dev: false });
    expect(isFaultMenuEnabled()).toBe(false);
  });

  it('is off when __DEV__ is not defined at all, rather than assuming development', () => {
    // Failing safe: an environment that does not say what it is is not a development build.
    delete devGlobal.__DEV__;
    delete process.env.EXPO_PUBLIC_FAULT_MENU;

    expect(isFaultMenuEnabled()).toBe(false);
  });

  it.each(['0', '', 'true', 'yes'])('is off for the flag value %p, which is not exactly "1"', (flag) => {
    build({ dev: false, flag });
    expect(isFaultMenuEnabled()).toBe(false);
  });
});

describe('in a build without the menu', () => {
  beforeEach(() => build({ dev: false }));

  it('never injects anything, even if something tries to arm a fault', () => {
    setFault('db-read', 'on');

    expect(takeFault('db-read')).toBe(false);
    expect(getFault('db-read')).toBe('off');
    expect(activeFaults()).toEqual([]);
  });

  it('stops firing an armed fault the moment the build stops allowing it', () => {
    // setFault already refuses to arm anything here. This is the second lock: whatever got
    // armed, takeFault independently answers no.
    build({ dev: true });
    setFault('db-read', 'on');
    build({ dev: false });

    expect(takeFault('db-read')).toBe(false);
  });

  it('does not notify anyone', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeFaults(listener);

    setFault('db-write', 'on');

    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });
});

describe('arming a fault', () => {
  it('starts with everything off', () => {
    for (const { kind } of FAULTS) expect(getFault(kind)).toBe('off');
    expect(activeFaults()).toEqual([]);
  });

  it('fires once for "once", then puts itself away', () => {
    setFault('db-read', 'once');

    expect(takeFault('db-read')).toBe(true);
    expect(takeFault('db-read')).toBe(false);
    expect(getFault('db-read')).toBe('off');
  });

  it('keeps firing for "on" until it is turned off', () => {
    setFault('db-write', 'on');

    expect(takeFault('db-write')).toBe(true);
    expect(takeFault('db-write')).toBe(true);
    expect(getFault('db-write')).toBe('on');

    setFault('db-write', 'off');
    expect(takeFault('db-write')).toBe(false);
  });

  it('does not fire when it is off', () => {
    expect(takeFault('cloud-network')).toBe(false);
  });

  it('keeps each fault separate from the others', () => {
    setFault('db-read', 'on');

    expect(takeFault('db-write')).toBe(false);
    expect(takeFault('cloud-network')).toBe(false);
    expect(takeFault('db-read')).toBe(true);
  });

  it('lists what is active, so it can be shown rather than remembered', () => {
    setFault('db-read', 'on');
    setFault('health-empty', 'once');

    expect(activeFaults().sort()).toEqual(['db-read', 'health-empty']);
  });

  it('stops listing a one-shot fault once it has fired', () => {
    setFault('health-empty', 'once');
    takeFault('health-empty');

    expect(activeFaults()).toEqual([]);
  });
});

describe('putting faults away', () => {
  it('clears every one at once', () => {
    setFault('db-read', 'on');
    setFault('db-write', 'once');
    setFault('render-crash', 'on');

    clearFaults();

    expect(activeFaults()).toEqual([]);
    expect(takeFault('db-read')).toBe(false);
  });
});

describe('subscribing', () => {
  it('tells listeners when a fault is armed, so a screen can show it', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeFaults(listener);

    setFault('db-read', 'on');

    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('tells listeners when a one-shot fault is used up', () => {
    setFault('db-read', 'once');
    const listener = jest.fn();
    const unsubscribe = subscribeFaults(listener);

    takeFault('db-read');

    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('does not notify when nothing changed', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeFaults(listener);

    setFault('db-read', 'off');
    takeFault('db-read');
    clearFaults();

    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('tells listeners when everything is cleared', () => {
    setFault('db-read', 'on');
    const listener = jest.fn();
    const unsubscribe = subscribeFaults(listener);

    clearFaults();

    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('stops telling a listener that has unsubscribed', () => {
    const listener = jest.fn();
    subscribeFaults(listener)();

    setFault('db-read', 'on');

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('the catalogue', () => {
  it('describes every fault in words, because a menu of bare identifiers is not usable', () => {
    for (const fault of FAULTS) {
      expect(fault.label.length).toBeGreaterThan(3);
      expect(fault.expect.length).toBeGreaterThan(10);
    }
  });

  it('lists each fault once', () => {
    const kinds = FAULTS.map((f) => f.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});
