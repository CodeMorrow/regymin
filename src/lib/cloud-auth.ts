import * as AppleAuthentication from 'expo-apple-authentication';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  CloudError,
  isSessionExpired,
  refreshSession,
  signInWithApple,
  type CloudSession,
  type FirebaseConfig,
} from '@/lib/firebase-rest';

/**
 * Identity for the cloud backup: Sign in with Apple, exchanged for a Firebase session.
 *
 * Apple rather than anonymous auth, which would have been less work. An anonymous UID
 * lives only in this app's storage -- lose the phone and you lose the only key to the
 * backup, which defeats the entire point of taking one. An Apple ID survives the phone.
 */

/**
 * What is persisted between launches: the refresh token and the uid, and nothing else.
 *
 * Not the whole session. iOS Keychain has historically rejected values over roughly 2 KB,
 * and a Firebase ID token alone is close to a kilobyte. The ID token is short-lived and
 * cheap to re-fetch, so it stays in memory and the small durable half goes to disk.
 */
interface StoredCredential {
  uid: string;
  refreshToken: string;
  /** When the backup this phone last wrote or restored was made, ISO. Kept alongside the credential because
   *  it is meaningless without one -- signing out clears both together. */
  lastBackupAt?: string;
}

const CREDENTIAL_KEY = 'regymin.cloud.credential';

/** The live session, refreshed as needed. Never persisted. */
let cached: CloudSession | null = null;

export function isAppleSignInSupported(): boolean {
  // Expo Go has no Apple Sign In entitlement, so the module is present but throws. Same
  // check `health-source` uses for HealthKit, for the same reason.
  return Platform.OS === 'ios' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
}

export async function isAppleSignInAvailable(): Promise<boolean> {
  if (!isAppleSignInSupported()) return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

async function readCredential(): Promise<StoredCredential | null> {
  try {
    const raw = await SecureStore.getItemAsync(CREDENTIAL_KEY);
    const stored = raw ? (JSON.parse(raw) as Partial<StoredCredential> | null) : null;
    // A value without these is no sign-in: refreshing with it would only be refused.
    return typeof stored?.uid === 'string' && typeof stored.refreshToken === 'string' ? (stored as StoredCredential) : null;
  } catch {
    // A keychain read can fail on a restored-from-backup device. Treat it as signed out
    // rather than crashing the Settings screen.
    return null;
  }
}

async function writeCredential(credential: StoredCredential): Promise<void> {
  // Not carried to another phone by a device backup; the new one signs in again.
  await SecureStore.setItemAsync(CREDENTIAL_KEY, JSON.stringify(credential), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function signedInUid(): Promise<string | null> {
  return (await readCredential())?.uid ?? null;
}

export async function lastBackupAt(): Promise<string | null> {
  return (await readCredential())?.lastBackupAt ?? null;
}

export async function recordBackupAt(when: string): Promise<void> {
  const credential = await readCredential();
  if (!credential) return;
  await writeCredential({ ...credential, lastBackupAt: when });
}

/**
 * Runs the Apple sheet and trades the result for a Firebase session.
 *
 * The nonce is the fiddly part and worth stating plainly: a random string is generated,
 * its SHA-256 is what Apple is asked to embed in the identity token, and the *original*
 * is what Firebase is sent. Firebase hashes it again and compares. Sending the hash would
 * hash it twice and every sign-in would fail with an unhelpful message.
 */
export async function signIn(config: FirebaseConfig): Promise<CloudSession> {
  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);

  const credential = await AppleAuthentication.signInAsync({
    // Neither name nor email is requested: nothing here needs them, and Apple only ever
    // provides them on the very first sign-in anyway.
    requestedScopes: [],
    nonce: hashedNonce,
  });
  if (!credential.identityToken) {
    throw new CloudError('unauthenticated', 'Apple did not return a sign-in token. Try again.');
  }

  const session = await signInWithApple(config, {
    identityToken: credential.identityToken,
    rawNonce,
  });
  // Signing in again to the same account keeps the last-backup time; another account's means nothing.
  const previous = await readCredential();
  try {
    await writeCredential({
      uid: session.uid,
      refreshToken: session.refreshToken,
      lastBackupAt: previous?.uid === session.uid ? previous.lastBackupAt : undefined,
    });
  } catch (error) {
    console.error('Failed to save the sign-in:', error);
    throw new CloudError('unavailable', "This phone couldn't save the sign-in. Try again.");
  }
  cached = session;
  return session;
}

/**
 * The session to make a request with, refreshing it first if it is close to expiring.
 *
 * Returns null when there is nothing stored -- that is "signed out", not an error, and
 * the caller shows the sign-in button rather than a failure. A refused refresh throws
 * `unauthenticated` instead: the card offers *Sign in again* and the credential stays.
 */
export async function currentSession(config: FirebaseConfig): Promise<CloudSession | null> {
  if (cached && !isSessionExpired(cached, Date.now())) return cached;

  const credential = await readCredential();
  if (!credential) return null;

  try {
    const session = await refreshSession(config, credential.refreshToken);
    cached = session;
    // Google may hand back a new refresh token; persisting it keeps the next launch working.
    if (session.refreshToken !== credential.refreshToken) {
      await writeCredential({ ...credential, refreshToken: session.refreshToken });
    }
    return session;
  } catch (error) {
    if (error instanceof CloudError && error.code !== 'network' && error.code !== 'unavailable') {
      // Refused, so only a new sign-in can help. Ask for one rather than deleting: the
      // last-backup time goes with the credential.
      throw new CloudError('unauthenticated', "The backup service didn't accept your sign-in. Sign in again, then retry.");
    }
    throw error;
  }
}

export async function signOut(): Promise<void> {
  cached = null;
  try {
    await SecureStore.deleteItemAsync(CREDENTIAL_KEY);
    // The native delete ignores the Keychain's status, so ask. Not `readCredential`, which swallows errors.
    if ((await SecureStore.getItemAsync(CREDENTIAL_KEY)) != null) throw new Error('The sign-in is still stored');
  } catch (error) {
    // The stored sign-in is still there, so saying "Signed out" would not be true.
    console.error('Failed to delete the sign-in:', error);
    throw new CloudError('unavailable', "Couldn't sign out on this phone. Try again.");
  }
}
