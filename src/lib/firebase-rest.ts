import { takeFault } from '@/dev/faults';

/**
 * Firebase Auth and Firestore over their REST APIs.
 *
 * The Firebase JS SDK is not used here on purpose. This app only signs in and reads,
 * writes or deletes one document, and the SDK would add a large
 * dependency with its own Metro resolution quirks and its own auth-persistence layer
 * duplicating the one already in this file. REST is also testable: every function below
 * either builds a request or interprets a response, so the behaviour can be pinned down
 * without a network or a live project.
 *
 * The API key is not a secret. It identifies the project in every Firebase web app that
 * ships it in a bundle; the Firestore security rules are what actually restrict access:
 *
 *   match /backups/{uid} {
 *     allow read, write: if request.auth != null && request.auth.uid == uid;
 *   }
 */

export interface FirebaseConfig {
  apiKey: string;
  projectId: string;
}

/** A signed-in session. `expiresAt` is an absolute epoch-ms instant, not the relative
 *  number of seconds Google returns -- a duration compared against a clock is a bug
 *  waiting to happen. */
export interface CloudSession {
  uid: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
}

/** How long one request may take before it is given up on. Without a limit a stalled connection
 *  never settles, and the backup card sits in its busy state with nothing to press. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** The upload carries the whole database (about a megabyte near the ceiling, roughly 25 s at 400 kbit/s
 *  up), so it gets longer than a read: a limit that fails it every time on a weak signal is worse than
 *  one that waits a little longer on a real stall. */
export const UPLOAD_TIMEOUT_MS = 60_000;

/** Refresh this long before the token actually expires, so a token cannot lapse partway
 *  through the upload it was fetched for. */
export const EXPIRY_SKEW_MS = 5 * 60 * 1000;

/** An error already phrased for the person reading it. `code` is for the app's own
 *  branching -- notably `unauthenticated`, which triggers a re-sign-in rather than a
 *  message. */
export class CloudError extends Error {
  readonly code: 'unauthenticated' | 'permission-denied' | 'network' | 'unavailable' | 'unknown';

  constructor(code: CloudError['code'], message: string) {
    super(message);
    this.name = 'CloudError';
    this.code = code;
  }
}

export interface AppleCredential {
  identityToken: string;
  /** The nonce *before* hashing. Apple embedded SHA-256 of it in the token; Firebase
   *  re-hashes what we send and compares the two. */
  rawNonce: string;
}

export interface BuiltRequest {
  url: string;
  init: RequestInit;
}

export function appleSignInRequest(config: FirebaseConfig, credential: AppleCredential): BuiltRequest {
  const postBody = [
    `id_token=${encodeURIComponent(credential.identityToken)}`,
    `nonce=${encodeURIComponent(credential.rawNonce)}`,
    'providerId=apple.com',
  ].join('&');
  return {
    url: `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(config.apiKey)}`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postBody,
        // Required even though nothing is redirected: the endpoint rejects the call
        // without an origin it recognizes as belonging to the project.
        requestUri: `https://${config.projectId}.firebaseapp.com`,
        returnSecureToken: true,
      }),
    },
  };
}

export function refreshRequest(config: FirebaseConfig, refreshToken: string): BuiltRequest {
  return {
    url: `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`,
    init: {
      method: 'POST',
      // Form-encoded, unlike every other call here. This is Google's API, not a slip.
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
    },
  };
}

interface SignInResponse {
  localId: string;
  idToken: string;
  refreshToken: string;
  expiresIn: string;
}

interface RefreshResponse {
  user_id: string;
  id_token: string;
  refresh_token: string;
  expires_in: string;
}

export function sessionFromSignIn(response: SignInResponse, now: number): CloudSession {
  return {
    uid: response.localId,
    idToken: response.idToken,
    refreshToken: response.refreshToken,
    expiresAt: now + Number(response.expiresIn) * 1000,
  };
}

/** The refresh endpoint returns the same session in snake_case. Google's inconsistency,
 *  contained here rather than leaking into the rest of the app. */
export function sessionFromRefresh(response: RefreshResponse, now: number): CloudSession {
  return {
    uid: response.user_id,
    idToken: response.id_token,
    refreshToken: response.refresh_token,
    expiresAt: now + Number(response.expires_in) * 1000,
  };
}

export function isSessionExpired(session: CloudSession, now: number): boolean {
  // Written as "not still valid" so a NaN expiry (a response with no expiresIn) reads as expired.
  return !(session.expiresAt - EXPIRY_SKEW_MS > now);
}

export async function signInWithApple(
  config: FirebaseConfig,
  credential: AppleCredential,
  now: number = Date.now()
): Promise<CloudSession> {
  const { url, init } = appleSignInRequest(config, credential);
  const body = (await send(url, init)) as SignInResponse;
  return sessionFromSignIn(body, now);
}

export async function refreshSession(
  config: FirebaseConfig,
  refreshToken: string,
  now: number = Date.now()
): Promise<CloudSession> {
  const { url, init } = refreshRequest(config, refreshToken);
  const body = (await send(url, init)) as RefreshResponse;
  return sessionFromRefresh(body, now);
}

export function backupDocumentUrl(config: FirebaseConfig, uid: string): string {
  // One document per account, keyed by uid. That is what makes the security rule a single
  // uid comparison, and what makes every backup replace the last rather than accumulate.
  return `https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/(default)/documents/backups/${encodeURIComponent(uid)}`;
}

export interface StoredBackup {
  json: string;
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
}

interface FirestoreDocument {
  fields: {
    payload: { stringValue: string };
    createdAt: { timestampValue: string };
    appVersion: { stringValue: string };
    schemaVersion: { integerValue: string };
  };
}

export function encodeBackupDocument(backup: StoredBackup): FirestoreDocument {
  return {
    fields: {
      // One opaque string rather than a document mirroring the schema. Nothing ever
      // queries inside it, and Firestore's typed-value encoding would otherwise have to
      // describe every column of every row.
      payload: { stringValue: backup.json },
      createdAt: { timestampValue: backup.createdAt },
      appVersion: { stringValue: backup.appVersion },
      // Firestore's REST encoding carries integers as strings; a number is rejected.
      schemaVersion: { integerValue: String(backup.schemaVersion) },
    },
  };
}

const UNREADABLE_BACKUP: StoredBackup = { json: '', createdAt: '', appVersion: '', schemaVersion: 0 };

export function decodeBackupDocument(document: unknown): StoredBackup | null {
  const fields = (document as FirestoreDocument | null)?.fields;
  const json = fields?.payload?.stringValue;
  // Absence has to stay distinguishable from an empty backup: a restore that reported
  // success on nothing would wipe the device.
  if (typeof json !== 'string') return null;
  return {
    json,
    createdAt: fields?.createdAt?.timestampValue ?? '',
    appVersion: fields?.appVersion?.stringValue ?? '',
    schemaVersion: Number(fields?.schemaVersion?.integerValue ?? 0),
  };
}

export async function writeBackupDocument(
  config: FirebaseConfig,
  session: CloudSession,
  backup: StoredBackup
): Promise<void> {
  await send(backupDocumentUrl(config, session.uid), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.idToken}`,
    },
    body: JSON.stringify(encodeBackupDocument(backup)),
  }, { timeoutMs: UPLOAD_TIMEOUT_MS });
}

export async function fetchBackupDocument(
  config: FirebaseConfig,
  session: CloudSession
): Promise<StoredBackup | null> {
  const document = await send(
    backupDocumentUrl(config, session.uid),
    { method: 'GET', headers: { Authorization: `Bearer ${session.idToken}` } },
    // A missing document is the normal state of a fresh account, not a failure.
    { treat404AsMissing: true }
  );
  // Only a 404 is "nothing stored". A document that exists but cannot be decoded comes back with
  // empty JSON, which every caller already treats as an unreadable backup: a backup asks before it
  // replaces one, and a restore says it cannot read it rather than that there is none.
  const real = document == null ? null : (decodeBackupDocument(document) ?? UNREADABLE_BACKUP);
  if (takeFault('cloud-bad-backup')) {
    // The developer menu: serve a document that cannot be parsed, even on an account with
    // no backup, so the Restore error path can be reached without damaging a real one.
    return {
      createdAt: real?.createdAt ?? new Date().toISOString(),
      appVersion: real?.appVersion ?? '0.0.0',
      schemaVersion: real?.schemaVersion ?? 0,
      json: '{not json',
    };
  }
  return real;
}

export async function deleteBackupDocument(config: FirebaseConfig, session: CloudSession): Promise<void> {
  await send(backupDocumentUrl(config, session.uid), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${session.idToken}` },
  });
}

async function send(
  url: string,
  init: RequestInit,
  options: { treat404AsMissing?: boolean; timeoutMs?: number } = {}
): Promise<unknown> {
  const injected = injectedFailure();
  if (injected) throw injected;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: controller.signal });
    } catch {
      // fetch only rejects for transport failures; every HTTP status resolves.
      throw controller.signal.aborted ? timeoutError() : networkError();
    }

    if (response.status === 404 && options.treat404AsMissing) return null;

    if (!response.ok) {
      throw errorForStatus(response.status, await readMessage(response));
    }
    return await response.json();
  } catch (error) {
    // The body can stall as well as the headers, and aborting rejects whichever is waiting.
    if (controller.signal.aborted && !(error instanceof CloudError)) throw timeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Worded for a write too: the request may have landed with only the answer lost. */
function timeoutError(): CloudError {
  return new CloudError('network', 'The backup service took too long to answer, so the last step may not have finished. Try again in a moment.');
}

function networkError(): CloudError {
  return new CloudError('network', 'Could not reach the backup service. Check your connection and try again.');
}

/**
 * The developer menu's way of making a request fail before it is sent. It reuses the real
 * constructors, so what appears on screen is word for word what a real failure shows. At
 * most one fault fires per request, in this order.
 */
function injectedFailure(): CloudError | null {
  if (takeFault('cloud-network')) return networkError();
  if (takeFault('cloud-unauthenticated')) return errorForStatus(401, '');
  if (takeFault('cloud-unavailable')) return errorForStatus(503, '');
  return null;
}

async function readMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body?.error?.message ?? '';
  } catch {
    return '';
  }
}

function errorForStatus(status: number, message: string): CloudError {
  if (status === 401) {
    return new CloudError('unauthenticated', "The backup service didn't accept your sign-in. Sign in again, then retry.");
  }
  if (status === 403) {
    return new CloudError(
      'permission-denied',
      'Firebase refused the request. Check that the Firestore security rules allow this account.'
    );
  }
  if (status === 429 || status >= 500) {
    return new CloudError('unavailable', 'The backup service is unavailable right now. Try again in a moment.');
  }
  // Not "Backup failed": this same path handles sign-in, and saying the backup failed when
  // nothing was ever uploaded sends you looking in the wrong place. Google's own message is for
  // whoever reads the log, not the screen.
  if (message) console.error('Firebase rejected the request:', message);
  return new CloudError('unknown', 'The backup service rejected the request.');
}
