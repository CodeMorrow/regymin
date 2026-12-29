import { useSyncExternalStore } from 'react';

/**
 * Failing things on purpose, so the error states can be seen on a real phone.
 *
 * A failed read, a refused permission and a dropped connection are hard to produce by hand,
 * and an error state nobody has ever seen is an error state nobody knows works. This is the
 * switchboard; the places that can fail ask it, with `takeFault`, whether they should.
 *
 * It is a feature of the build, not of the code. It exists in development, and in a release
 * build only if that build was made with `EXPO_PUBLIC_FAULT_MENU=1` -- which `eas.json` sets
 * for `preview` and not for `production`. Anywhere else every function here is a no-op, so
 * shipping an import of it costs nothing and cannot make the app fail.
 *
 * Nothing is persisted. A fault lives until it fires (for "once"), is turned off, or the app
 * restarts, so one forgotten in a corner cannot outlast the session that set it.
 */

export type FaultKind =
  | 'db-read'
  | 'db-write'
  | 'cloud-network'
  | 'cloud-unauthenticated'
  | 'cloud-unavailable'
  | 'cloud-bad-backup'
  | 'health-empty'
  | 'reminder-denied'
  | 'export-unavailable'
  | 'render-crash';

/** "once" fires on the next attempt and puts itself away; "on" keeps firing until turned off. */
export type FaultMode = 'off' | 'once' | 'on';

export interface FaultInfo {
  kind: FaultKind;
  group: 'Database' | 'Cloud backup' | 'Device' | 'App';
  label: string;
  /** What to do, and what you should then see. The point of the menu is the comparison. */
  expect: string;
}

export const FAULTS: readonly FaultInfo[] = [
  {
    kind: 'db-read',
    group: 'Database',
    label: 'Reads fail',
    expect:
      'Open Log, Lifting, Settings, the dashboard, History or an exercise: it says it couldn’t load, offers Try again, and Save stays locked.',
  },
  {
    kind: 'db-write',
    group: 'Database',
    label: 'Writes fail',
    expect:
      'Save on Log, Lifting or Settings says “Save failed” and keeps what you typed. A finisher says it was not saved. Reset says “Reset failed”.',
  },
  {
    kind: 'cloud-network',
    group: 'Cloud backup',
    label: 'No connection',
    expect: 'Back up, Restore or Sign in shows the “could not reach the backup service” message.',
  },
  {
    kind: 'cloud-unauthenticated',
    group: 'Cloud backup',
    label: 'Sign-in expired',
    expect: "Back up or Restore says your sign-in wasn't accepted, and offers Sign in again (back up once first).",
  },
  {
    kind: 'cloud-unavailable',
    group: 'Cloud backup',
    label: 'Service down',
    expect: 'Back up or Restore says the service is unavailable right now.',
  },
  {
    kind: 'cloud-bad-backup',
    group: 'Cloud backup',
    label: 'Unreadable backup',
    expect: 'Restore says the stored backup is not readable and that nothing on the phone changed.',
  },
  {
    kind: 'health-empty',
    group: 'Device',
    label: 'Health returns nothing',
    expect: 'Check Health now says Health returned nothing, and the Log screen fills nothing in.',
  },
  {
    kind: 'reminder-denied',
    group: 'Device',
    label: 'Notifications refused',
    expect: 'Turning a reminder on says iOS is blocking notifications.',
  },
  {
    kind: 'export-unavailable',
    group: 'Device',
    label: 'No share sheet',
    expect: 'An export says sharing is unavailable and where the file was written.',
  },
  {
    kind: 'render-crash',
    group: 'App',
    label: 'Crash the screen',
    expect: 'The app shows “Something went wrong”; Try Again brings it back.',
  },
];

type DevGlobal = { __DEV__?: boolean };

/**
 * Whether this build has the menu at all.
 *
 * Read on every call rather than once at load, so a test can change it, and so the answer in
 * a release build is whatever Expo inlined at bundle time. `process.env.EXPO_PUBLIC_*` must
 * be written out in full here for that inlining to find it.
 */
export function isFaultMenuEnabled(): boolean {
  const isDev = (globalThis as DevGlobal).__DEV__ === true;
  return isDev || process.env.EXPO_PUBLIC_FAULT_MENU === '1';
}

const OFF: Record<FaultKind, FaultMode> = Object.fromEntries(FAULTS.map((f) => [f.kind, 'off'])) as Record<
  FaultKind,
  FaultMode
>;

/** Replaced, never mutated, so React can tell from the reference that something changed. */
let snapshot: Readonly<Record<FaultKind, FaultMode>> = OFF;
const listeners = new Set<() => void>();

function commit(next: Record<FaultKind, FaultMode>) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export function getFault(kind: FaultKind): FaultMode {
  return snapshot[kind];
}

export function setFault(kind: FaultKind, mode: FaultMode): void {
  if (!isFaultMenuEnabled()) return;
  if (snapshot[kind] === mode) return;
  commit({ ...snapshot, [kind]: mode });
}

/**
 * Asks whether this attempt should fail, and uses up a one-shot fault if so. Call it at the
 * top of the thing that can fail, before it does any work: a fault that throws first can
 * never leave something half done.
 */
export function takeFault(kind: FaultKind): boolean {
  if (!isFaultMenuEnabled()) return false;
  const mode = snapshot[kind];
  if (mode === 'off') return false;
  if (mode === 'once') commit({ ...snapshot, [kind]: 'off' });
  return true;
}

export function clearFaults(): void {
  if (activeFaults().length === 0) return;
  commit(OFF);
}

export function activeFaults(): FaultKind[] {
  return (Object.keys(snapshot) as FaultKind[]).filter((kind) => snapshot[kind] !== 'off');
}

export function subscribeFaults(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current faults, re-rendering the caller when they change. */
export function useFaults(): Readonly<Record<FaultKind, FaultMode>> {
  return useSyncExternalStore(subscribeFaults, () => snapshot, () => snapshot);
}
