import type { CloudSession } from '@/lib/firebase-rest';

/**
 * Identity for the cloud backup.
 *
 * Two things here fail without any visible symptom until they matter: a nonce hashed the
 * wrong number of times (every sign-in rejected with an unhelpful message), and a refresh
 * path that signs you out on a bad connection (the backup you rely on silently stops being
 * reachable). Both are pinned below.
 *
 * The live session is cached in a module closure, so every test loads a fresh copy.
 */

const KEY = 'regymin.cloud.credential';
const FIVE_MINUTES = 5 * 60 * 1000;

interface Harness {
  auth: typeof import('@/lib/cloud-auth');
  CloudError: typeof import('@/lib/firebase-rest').CloudError;
  store: Map<string, string>;
  secureStore: { getItemAsync: jest.Mock; setItemAsync: jest.Mock; deleteItemAsync: jest.Mock };
  apple: { signInAsync: jest.Mock; isAvailableAsync: jest.Mock };
  crypto: { randomUUID: jest.Mock; digestStringAsync: jest.Mock };
  rest: { signInWithApple: jest.Mock; refreshSession: jest.Mock };
}

const CONFIG = { apiKey: 'key', projectId: 'project' };

function session(over: Partial<CloudSession> = {}): CloudSession {
  return { uid: 'uid-1', idToken: 'id-token', refreshToken: 'refresh-1', expiresAt: Date.now() + 3_600_000, ...over };
}

function load({ os = 'ios', environment = 'standalone' }: { os?: string; environment?: string } = {}): Harness {
  jest.resetModules();
  const store = new Map<string, string>();
  const secureStore = {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void store.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void store.delete(key)),
  };
  const apple = {
    signInAsync: jest.fn(async () => ({ identityToken: 'apple-token' })),
    isAvailableAsync: jest.fn(async () => true),
  };
  const crypto = {
    randomUUID: jest.fn(() => 'raw-nonce'),
    digestStringAsync: jest.fn(async (_algorithm: string, value: string) => `sha256(${value})`),
  };
  const rest = {
    signInWithApple: jest.fn(async () => session()),
    refreshSession: jest.fn(async () => session()),
  };

  jest.doMock('expo-secure-store', () => ({ ...secureStore, WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device' }));
  jest.doMock('expo-apple-authentication', () => apple);
  jest.doMock('expo-crypto', () => ({ ...crypto, CryptoDigestAlgorithm: { SHA256: 'SHA256' } }));
  jest.doMock('react-native', () => ({ Platform: { OS: os } }));
  jest.doMock('expo-constants', () => ({
    __esModule: true,
    default: { executionEnvironment: environment },
    ExecutionEnvironment: { StoreClient: 'storeClient', Standalone: 'standalone' },
  }));
  jest.doMock('@/lib/firebase-rest', () => ({
    ...jest.requireActual('@/lib/firebase-rest'),
    ...rest,
  }));

  /* eslint-disable @typescript-eslint/no-require-imports */
  const auth = require('@/lib/cloud-auth') as typeof import('@/lib/cloud-auth');
  const { CloudError } = require('@/lib/firebase-rest') as typeof import('@/lib/firebase-rest');
  /* eslint-enable @typescript-eslint/no-require-imports */
  return { auth, CloudError, store, secureStore, apple, crypto, rest };
}

const stored = (h: Harness) => JSON.parse(h.store.get(KEY) ?? 'null');
const seed = (h: Harness, credential: object) => h.store.set(KEY, JSON.stringify(credential));

describe('isAppleSignInSupported', () => {
  it('is true on an iOS build', () => {
    expect(load().auth.isAppleSignInSupported()).toBe(true);
  });

  it('is false on Android and web', () => {
    expect(load({ os: 'android' }).auth.isAppleSignInSupported()).toBe(false);
    expect(load({ os: 'web' }).auth.isAppleSignInSupported()).toBe(false);
  });

  it('is false in Expo Go, which has no Apple entitlement', () => {
    expect(load({ environment: 'storeClient' }).auth.isAppleSignInSupported()).toBe(false);
  });
});

describe('isAppleSignInAvailable', () => {
  it('asks the device on a supported build', async () => {
    const h = load();
    expect(await h.auth.isAppleSignInAvailable()).toBe(true);
    expect(h.apple.isAvailableAsync).toHaveBeenCalled();
  });

  it('does not touch the native module where sign-in is unsupported', async () => {
    const h = load({ environment: 'storeClient' });
    expect(await h.auth.isAppleSignInAvailable()).toBe(false);
    expect(h.apple.isAvailableAsync).not.toHaveBeenCalled();
  });

  it('is false when the device says it is not available', async () => {
    const h = load();
    h.apple.isAvailableAsync.mockResolvedValue(false);
    expect(await h.auth.isAppleSignInAvailable()).toBe(false);
  });

  it('is false, not a crash, when asking throws', async () => {
    const h = load();
    h.apple.isAvailableAsync.mockRejectedValue(new Error('entitlement'));
    expect(await h.auth.isAppleSignInAvailable()).toBe(false);
  });
});

describe('signIn', () => {
  it('gives Apple the hash of the nonce and Firebase the nonce itself', async () => {
    // Firebase hashes what it is sent and compares it with what Apple embedded. Sending the
    // hash means it is hashed twice, and every sign-in fails.
    const h = load();
    await h.auth.signIn(CONFIG);

    expect(h.crypto.digestStringAsync).toHaveBeenCalledWith('SHA256', 'raw-nonce');
    expect(h.apple.signInAsync).toHaveBeenCalledWith(expect.objectContaining({ nonce: 'sha256(raw-nonce)' }));
    expect(h.rest.signInWithApple).toHaveBeenCalledWith(CONFIG, {
      identityToken: 'apple-token',
      rawNonce: 'raw-nonce',
    });
  });

  it('asks Apple for no name or email', async () => {
    const h = load();
    await h.auth.signIn(CONFIG);
    expect(h.apple.signInAsync).toHaveBeenCalledWith(expect.objectContaining({ requestedScopes: [] }));
  });

  it('keeps only the refresh token and uid on disk, not the ID token', async () => {
    // The keychain has rejected values over about 2 KB, and an ID token is close to 1 KB.
    const h = load();
    await h.auth.signIn(CONFIG);

    expect(stored(h)).toEqual({ uid: 'uid-1', refreshToken: 'refresh-1' });
  });

  it('keeps the last-backup time when the same account signs in again', async () => {
    // Lost, the next backup would warn that this phone may not have written the cloud copy.
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'old', lastBackupAt: '2026-08-10T00:00:00.000Z' });

    await h.auth.signIn(CONFIG);

    expect(stored(h)).toEqual({ uid: 'uid-1', refreshToken: 'refresh-1', lastBackupAt: '2026-08-10T00:00:00.000Z' });
  });

  it('drops the last-backup time when a different account signs in', async () => {
    const h = load();
    seed(h, { uid: 'someone-else', refreshToken: 'old', lastBackupAt: '2026-08-10T00:00:00.000Z' });

    await h.auth.signIn(CONFIG);

    expect(stored(h)).toEqual({ uid: 'uid-1', refreshToken: 'refresh-1' });
  });

  it('returns the session and remembers it for the next request', async () => {
    const h = load();
    const result = await h.auth.signIn(CONFIG);

    expect(result.uid).toBe('uid-1');
    expect(await h.auth.currentSession(CONFIG)).toBe(result);
    expect(h.rest.refreshSession).not.toHaveBeenCalled();
  });

  it('fails clearly, and stores nothing, when Apple returns no token', async () => {
    const h = load();
    h.apple.signInAsync.mockResolvedValue({ identityToken: null });

    await expect(h.auth.signIn(CONFIG)).rejects.toMatchObject({ name: 'CloudError', code: 'unauthenticated' });
    expect(h.rest.signInWithApple).not.toHaveBeenCalled();
    expect(h.store.size).toBe(0);
  });

  it('stores nothing when Firebase rejects the token', async () => {
    const h = load();
    h.rest.signInWithApple.mockRejectedValue(new Error('rejected'));

    await expect(h.auth.signIn(CONFIG)).rejects.toThrow('rejected');
    expect(h.store.size).toBe(0);
  });
});

describe('signedInUid', () => {
  it('is null when nobody has signed in', async () => {
    expect(await load().auth.signedInUid()).toBeNull();
  });

  it('is the stored uid', async () => {
    const h = load();
    seed(h, { uid: 'abc', refreshToken: 'r' });
    expect(await h.auth.signedInUid()).toBe('abc');
  });

  it('reads an unreadable keychain as signed out rather than crashing', async () => {
    const h = load();
    h.secureStore.getItemAsync.mockRejectedValue(new Error('keychain'));
    expect(await h.auth.signedInUid()).toBeNull();
  });

  it('reads a corrupt stored value as signed out', async () => {
    const h = load();
    h.store.set(KEY, '{not json');
    expect(await h.auth.signedInUid()).toBeNull();
  });
});

describe('currentSession', () => {
  it('is null, not an error, when signed out', async () => {
    const h = load();
    expect(await h.auth.currentSession(CONFIG)).toBeNull();
    expect(h.rest.refreshSession).not.toHaveBeenCalled();
  });

  it('refreshes from the stored token and keeps the result in memory', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'refresh-1' });
    const fresh = session({ idToken: 'fresh' });
    h.rest.refreshSession.mockResolvedValue(fresh);

    expect(await h.auth.currentSession(CONFIG)).toBe(fresh);
    expect(h.rest.refreshSession).toHaveBeenCalledWith(CONFIG, 'refresh-1');

    expect(await h.auth.currentSession(CONFIG)).toBe(fresh);
    expect(h.rest.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('refreshes a cached session that is about to expire, not only one that has', async () => {
    // A token that lapses partway through an upload is the failure the skew exists to avoid.
    const h = load();
    h.rest.signInWithApple.mockResolvedValue(session({ expiresAt: Date.now() + FIVE_MINUTES - 1000 }));
    await h.auth.signIn(CONFIG);
    const fresh = session({ idToken: 'fresh' });
    h.rest.refreshSession.mockResolvedValue(fresh);

    expect(await h.auth.currentSession(CONFIG)).toBe(fresh);
    expect(h.rest.refreshSession).toHaveBeenCalledWith(CONFIG, 'refresh-1');
  });

  it('keeps using a cached session that has time left', async () => {
    const h = load();
    h.rest.signInWithApple.mockResolvedValue(session({ expiresAt: Date.now() + FIVE_MINUTES + 60_000 }));
    const first = await h.auth.signIn(CONFIG);

    expect(await h.auth.currentSession(CONFIG)).toBe(first);
    expect(h.rest.refreshSession).not.toHaveBeenCalled();
  });

  it('persists a rotated refresh token, so the next launch still works', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'old' });
    h.rest.refreshSession.mockResolvedValue(session({ refreshToken: 'new' }));

    await h.auth.currentSession(CONFIG);

    expect(stored(h)).toEqual({ uid: 'uid-1', refreshToken: 'new' });
  });

  it('does not rewrite the keychain when the refresh token is unchanged', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'refresh-1' });
    h.rest.refreshSession.mockResolvedValue(session({ refreshToken: 'refresh-1' }));

    await h.auth.currentSession(CONFIG);

    expect(h.secureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('keeps the last-backup time when the refresh token rotates', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'old', lastBackupAt: '2026-08-10T00:00:00.000Z' });
    h.rest.refreshSession.mockResolvedValue(session({ refreshToken: 'new' }));

    await h.auth.currentSession(CONFIG);

    expect(stored(h)).toEqual({ uid: 'uid-1', refreshToken: 'new', lastBackupAt: '2026-08-10T00:00:00.000Z' });
  });

  it.each(['unauthenticated', 'permission-denied', 'unknown'] as const)(
    'asks for a new sign-in when the refresh is refused (%s), and deletes nothing',
    async (code) => {
      // Deleting here opened the Apple sheet unasked and lost the last-backup time.
      // Google reports a dead refresh token as a 400, which `firebase-rest` maps to 'unknown'.
      const h = load();
      const credential = { uid: 'uid-1', refreshToken: 'dead', lastBackupAt: '2026-08-10T00:00:00.000Z' };
      seed(h, credential);
      h.rest.refreshSession.mockRejectedValue(new h.CloudError(code, 'dead'));

      await expect(h.auth.currentSession(CONFIG)).rejects.toMatchObject({
        code: 'unauthenticated',
        message: "The backup service didn't accept your sign-in. Sign in again, then retry.",
      });
      expect(stored(h)).toEqual(credential);
      expect(h.apple.signInAsync).not.toHaveBeenCalled();
    }
  );

  it.each(['network', 'unavailable'] as const)(
    'keeps the credential and rethrows on a %s failure',
    async (code) => {
      // A bad connection is not a revoked account. Signing out here would quietly strand
      // the backup behind a re-sign-in the person has no reason to expect.
      const h = load();
      seed(h, { uid: 'uid-1', refreshToken: 'good' });
      h.rest.refreshSession.mockRejectedValue(new h.CloudError(code, 'offline'));

      await expect(h.auth.currentSession(CONFIG)).rejects.toMatchObject({ code });
      expect(stored(h)).toEqual({ uid: 'uid-1', refreshToken: 'good' });
    }
  );

  it('keeps the credential and rethrows on an error it does not recognise', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'good' });
    h.rest.refreshSession.mockRejectedValue(new TypeError('boom'));

    await expect(h.auth.currentSession(CONFIG)).rejects.toThrow('boom');
    expect(h.store.has(KEY)).toBe(true);
  });
});

describe('lastBackupAt and recordBackupAt', () => {
  it('has no last backup before one is recorded', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'r' });
    expect(await h.auth.lastBackupAt()).toBeNull();
  });

  it('records the time alongside the credential, leaving the rest intact', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'r' });

    await h.auth.recordBackupAt('2026-08-12T18:00:00.000Z');

    expect(await h.auth.lastBackupAt()).toBe('2026-08-12T18:00:00.000Z');
    expect(stored(h)).toEqual({ uid: 'uid-1', refreshToken: 'r', lastBackupAt: '2026-08-12T18:00:00.000Z' });
  });

  it('records nothing when signed out, since the time means nothing without a credential', async () => {
    const h = load();
    await h.auth.recordBackupAt('2026-08-12T18:00:00.000Z');

    expect(h.secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(await h.auth.lastBackupAt()).toBeNull();
  });
});

describe('signOut', () => {
  it('clears the credential and the last-backup time together', async () => {
    const h = load();
    seed(h, { uid: 'uid-1', refreshToken: 'r', lastBackupAt: '2026-08-12T18:00:00.000Z' });

    await h.auth.signOut();

    expect(h.store.has(KEY)).toBe(false);
    expect(await h.auth.lastBackupAt()).toBeNull();
    expect(await h.auth.signedInUid()).toBeNull();
  });

  it('drops the in-memory session too', async () => {
    const h = load();
    await h.auth.signIn(CONFIG);

    await h.auth.signOut();

    expect(await h.auth.currentSession(CONFIG)).toBeNull();
  });

  it('says so when the keychain refuses the delete, and still forgets the session', async () => {
    const h = load();
    await h.auth.signIn(CONFIG);
    h.secureStore.deleteItemAsync.mockRejectedValue(new Error('keychain'));

    await expect(h.auth.signOut()).rejects.toThrow("Couldn't sign out");

    // The cached session is gone, so the next request has to go back to the stored token.
    await h.auth.currentSession(CONFIG);
    expect(h.rest.refreshSession).toHaveBeenCalled();
  });
});

describe('what is kept in the keychain', () => {
  it('says so when the keychain cannot be asked whether it is gone', async () => {
    const h = load();
    await h.auth.signIn(CONFIG);
    h.secureStore.getItemAsync.mockRejectedValue(new Error('locked'));

    await expect(h.auth.signOut()).rejects.toThrow("Couldn't sign out");
  });

  // expo-secure-store discards the delete's status, so a refusal resolves and the item stays.
  it('says so when the delete reports success and the sign-in is still there', async () => {
    const h = load();
    await h.auth.signIn(CONFIG);
    h.secureStore.deleteItemAsync.mockImplementation(async () => {});

    await expect(h.auth.signOut()).rejects.toThrow("Couldn't sign out");
  });

  it('stays on this device', async () => {
    const h = load();
    await h.auth.signIn(CONFIG);
    expect(h.secureStore.setItemAsync).toHaveBeenLastCalledWith(KEY, expect.any(String), { keychainAccessible: 'this-device' });
  });

  it('says so when it cannot be saved, and does not act signed in', async () => {
    const h = load();
    h.secureStore.setItemAsync.mockRejectedValue(new Error('keychain'));

    await expect(h.auth.signIn(CONFIG)).rejects.toThrow("couldn't save the sign-in");
    expect(await h.auth.currentSession(CONFIG)).toBeNull();
  });

  it.each([{}, { uid: 'uid-1' }, { uid: 1, refreshToken: 'r' }, null, 'text'])('reads %p as signed out', async (value) => {
    const h = load();
    seed(h, value as object);
    expect(await h.auth.signedInUid()).toBeNull();
    expect(await h.auth.currentSession(CONFIG)).toBeNull();
    expect(h.rest.refreshSession).not.toHaveBeenCalled();
  });
});
