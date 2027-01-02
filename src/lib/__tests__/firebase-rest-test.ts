import { clearFaults, setFault } from '@/dev/faults';
import {
  CloudError,
  EXPIRY_SKEW_MS,
  appleSignInRequest,
  backupDocumentUrl,
  decodeBackupDocument,
  encodeBackupDocument,
  fetchBackupDocument,
  REQUEST_TIMEOUT_MS,
  UPLOAD_TIMEOUT_MS,
  isSessionExpired,
  refreshRequest,
  sessionFromRefresh,
  sessionFromSignIn,
  writeBackupDocument,
  deleteBackupDocument,
} from '@/lib/firebase-rest';

const CONFIG = { apiKey: 'test-api-key', projectId: 'regymin-test' };

/** Replaces global fetch for one test, and hands back the calls it recorded. */
function stubFetch(...responses: { status: number; body?: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const queue = [...responses];
  const fetchMock = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = queue.shift() ?? { status: 200, body: {} };
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      async json() {
        return next.body ?? {};
      },
      async text() {
        return JSON.stringify(next.body ?? {});
      },
    };
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return { calls, fetchMock };
}

const ORIGINAL_FETCH = global.fetch;
afterEach(() => {
  global.fetch = ORIGINAL_FETCH;
});

describe('appleSignInRequest', () => {
  it('posts the Apple identity token to the identity toolkit with the project API key', () => {
    const { url, init } = appleSignInRequest(CONFIG, { identityToken: 'apple.jwt', rawNonce: 'abc123' });
    expect(url).toBe('https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=test-api-key');
    expect(init.method).toBe('POST');
  });

  it('sends the raw nonce, not the hashed one Apple was given', () => {
    // Apple embeds SHA-256(nonce) in the token. Firebase re-hashes what we send and
    // compares; sending the hash would hash it twice and every sign-in would fail.
    const { init } = appleSignInRequest(CONFIG, { identityToken: 'apple.jwt', rawNonce: 'abc123' });
    const body = JSON.parse(String(init.body));
    expect(body.postBody).toContain('nonce=abc123');
    expect(body.postBody).toContain('providerId=apple.com');
    expect(body.postBody).toContain('id_token=apple.jwt');
    expect(body.returnSecureToken).toBe(true);
  });

  it('percent-encodes every value it puts in the form body', () => {
    // postBody is form-encoded inside a JSON field. A `+` or `=` in a token is a real
    // possibility in base64url padding and would silently truncate the value. Today's
    // nonce is a UUID and today's key is alphanumeric, so neither needs escaping -- this
    // pins the encoding in place before something changes and it does.
    const { url, init } = appleSignInRequest(
      { apiKey: 'key&evil=1', projectId: 'p' },
      { identityToken: 'a+b=c&d', rawNonce: 'n+once' }
    );
    const { postBody } = JSON.parse(String(init.body));
    expect(postBody).toContain('id_token=a%2Bb%3Dc%26d');
    expect(postBody).toContain('nonce=n%2Bonce');
    expect(url).toContain('key=key%26evil%3D1');
  });

  it('names the project as the request origin', () => {
    // requestUri is required even for a native flow; Firebase rejects the call without it.
    const body = JSON.parse(String(appleSignInRequest(CONFIG, { identityToken: 't', rawNonce: 'n' }).init.body));
    expect(body.requestUri).toContain('regymin-test');
  });
});

describe('refreshRequest', () => {
  it('exchanges a refresh token at the secure token endpoint', () => {
    const { url, init } = refreshRequest(CONFIG, 'refresh-me');
    expect(url).toBe('https://securetoken.googleapis.com/v1/token?key=test-api-key');
    // This endpoint takes a form body, not JSON -- unlike every other call here.
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(String(init.body)).toBe('grant_type=refresh_token&refresh_token=refresh-me');
  });

  it('percent-encodes the refresh token', () => {
    expect(String(refreshRequest(CONFIG, 'a+b/c').init.body)).toContain('refresh_token=a%2Bb%2Fc');
  });
});

describe('sessions', () => {
  const NOW = Date.parse('2026-08-12T18:00:00.000Z');

  it('turns a sign-in response into a session with an absolute expiry', () => {
    // expiresIn is a relative number of seconds, and arrives as a string. Storing it
    // verbatim would leave the app comparing a duration against a clock.
    const session = sessionFromSignIn(
      { localId: 'uid-1', idToken: 'id.jwt', refreshToken: 'refresh.jwt', expiresIn: '3600' },
      NOW
    );
    expect(session).toEqual({
      uid: 'uid-1',
      idToken: 'id.jwt',
      refreshToken: 'refresh.jwt',
      expiresAt: NOW + 3600 * 1000,
    });
  });

  it('reads the snake_case fields the refresh endpoint uses instead', () => {
    // The two endpoints disagree on casing. This is Google's API, not a typo.
    expect(
      sessionFromRefresh(
        { user_id: 'uid-1', id_token: 'new.jwt', refresh_token: 'new.refresh', expires_in: '3600' },
        NOW
      )
    ).toEqual({ uid: 'uid-1', idToken: 'new.jwt', refreshToken: 'new.refresh', expiresAt: NOW + 3600 * 1000 });
  });

  it('treats a token as expired slightly before it actually is', () => {
    // A token that expires during the upload is a failed backup. The skew buys enough
    // room to finish the request that is about to start.
    const session = { uid: 'u', idToken: 'i', refreshToken: 'r', expiresAt: NOW + EXPIRY_SKEW_MS - 1 };
    expect(isSessionExpired(session, NOW)).toBe(true);
    expect(isSessionExpired({ ...session, expiresAt: NOW + EXPIRY_SKEW_MS + 1 }, NOW)).toBe(false);
  });

  it('treats a token as expired exactly at the skew, and not a millisecond before', () => {
    // The comparison is <=: a token with exactly the skew left has no room for the request about to start.
    const session = { uid: 'u', idToken: 'i', refreshToken: 'r', expiresAt: NOW + EXPIRY_SKEW_MS };
    expect(isSessionExpired(session, NOW)).toBe(true);
    expect(isSessionExpired({ ...session, expiresAt: NOW + EXPIRY_SKEW_MS + 1 }, NOW)).toBe(false);
  });

  it('treats a session with no expiry as expired', () => {
    expect(isSessionExpired({ uid: 'u', idToken: 'i', refreshToken: 'r', expiresAt: 0 }, NOW)).toBe(true);
  });

  it('treats a response with no expiresIn as already expired', () => {
    // Number(undefined) is NaN, and every comparison with NaN is false, so the session never expired:
    // the dead token was reused until a request came back 401.
    const signedIn = sessionFromSignIn({ localId: 'u', idToken: 'i', refreshToken: 'r' } as never, NOW);
    const refreshed = sessionFromRefresh({ user_id: 'u', id_token: 'i', refresh_token: 'r' } as never, NOW);
    expect(isSessionExpired(signedIn, NOW)).toBe(true);
    expect(isSessionExpired(refreshed, NOW)).toBe(true);
  });
});

describe('the backup document', () => {
  it('lives at one document per signed-in user', () => {
    expect(backupDocumentUrl(CONFIG, 'uid-1')).toBe(
      'https://firestore.googleapis.com/v1/projects/regymin-test/databases/(default)/documents/backups/uid-1'
    );
  });

  it('stores the payload as one opaque string', () => {
    // Nothing ever queries inside it, and Firestore cannot store an array of objects
    // without rewriting every row into its typed-value format. One string field is both
    // cheaper and exactly as useful.
    const doc = encodeBackupDocument({
      json: '{"format":1}',
      createdAt: '2026-08-12T18:00:00.000Z',
      appVersion: '1.0.0',
      schemaVersion: 9,
    });
    expect(doc.fields.payload).toEqual({ stringValue: '{"format":1}' });
    expect(doc.fields.createdAt).toEqual({ timestampValue: '2026-08-12T18:00:00.000Z' });
  });

  it('writes an integer as the string Firestore requires', () => {
    // Firestore's REST encoding carries integers as strings; a raw number is rejected.
    const doc = encodeBackupDocument({ json: '{}', createdAt: 'x', appVersion: '1.0.0', schemaVersion: 9 });
    expect(doc.fields.schemaVersion).toEqual({ integerValue: '9' });
  });

  it('reads a stored document back', () => {
    const stored = encodeBackupDocument({
      json: '{"format":1}',
      createdAt: '2026-08-12T18:00:00.000Z',
      appVersion: '1.0.0',
      schemaVersion: 9,
    });
    expect(decodeBackupDocument(stored)).toEqual({
      json: '{"format":1}',
      createdAt: '2026-08-12T18:00:00.000Z',
      appVersion: '1.0.0',
      schemaVersion: 9,
    });
  });

  it('returns null for a document with no payload rather than an empty backup', () => {
    // An empty restore that reports success would wipe the device. Absence must be
    // distinguishable from an empty string.
    expect(decodeBackupDocument({ fields: {} })).toBeNull();
    expect(decodeBackupDocument({})).toBeNull();
    expect(decodeBackupDocument(null)).toBeNull();
  });

  it('returns null when the payload field is the wrong type', () => {
    // Not a hypothetical: the document could have been written by hand in the Firebase
    // console. Anything that is not a string cannot be JSON.parsed, and passing it along
    // would surface as an unreadable stack trace instead of "no backup".
    expect(decodeBackupDocument({ fields: { payload: { integerValue: '1' } } })).toBeNull();
    expect(decodeBackupDocument({ fields: { payload: { stringValue: 42 } } })).toBeNull();
  });
});

describe('writeBackupDocument', () => {
  const SESSION = { uid: 'uid-1', idToken: 'id.jwt', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 };

  it('PATCHes the user document with a bearer token', async () => {
    const { calls } = stubFetch({ status: 200, body: {} });
    await writeBackupDocument(CONFIG, SESSION, {
      json: '{"format":1}',
      createdAt: '2026-08-12T18:00:00.000Z',
      appVersion: '1.0.0',
      schemaVersion: 9,
    });
    expect(calls[0].url).toContain('/documents/backups/uid-1');
    // PATCH rather than POST: the document id is the uid, so there is exactly one backup
    // per account and each write replaces the last.
    expect(calls[0].init.method).toBe('PATCH');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer id.jwt');
  });

  it('reports a 404 as a failure, since only a read may treat it as no backup yet', async () => {
    stubFetch({ status: 404, body: { error: { message: 'Database not found' } } });
    await expect(
      writeBackupDocument(CONFIG, SESSION, { json: '{}', createdAt: 'x', appVersion: '1', schemaVersion: 9 })
    ).rejects.toBeInstanceOf(CloudError);
  });

  it('reports an expired sign-in in terms of what to do about it', async () => {
    stubFetch({ status: 401, body: { error: { message: 'Invalid token' } } });
    await expect(
      writeBackupDocument(CONFIG, SESSION, { json: '{}', createdAt: 'x', appVersion: '1', schemaVersion: 9 })
    ).rejects.toThrow(/sign in again/i);
  });

  it('reports a rejected permission separately from an expired token', async () => {
    // Both are 4xx and both mean "no", but only one is fixed by signing in again. Sending
    // someone back through Apple sign-in when the security rules are wrong is a loop.
    stubFetch({ status: 403, body: { error: { message: 'Missing or insufficient permissions' } } });
    const error = await writeBackupDocument(CONFIG, SESSION, {
      json: '{}',
      createdAt: 'x',
      appVersion: '1',
      schemaVersion: 9,
    }).catch((e) => e);
    expect(error.code).toBe('permission-denied');
    expect(error.message).toMatch(/security rules/i);
  });

  describe('a request that never answers', () => {
    // On a stalled connection fetch never settles, and the backup card would sit busy for good.
    const NEVER_ANSWERS = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const BACKUP_TO_WRITE = { json: '{}', createdAt: 'x', appVersion: '1', schemaVersion: 9 };

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('gives up after the timeout and says so, as something you can retry', async () => {
      global.fetch = jest.fn(NEVER_ANSWERS) as unknown as typeof fetch;
      const pending = fetchBackupDocument(CONFIG, SESSION).catch((e) => e);

      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

      const error = await pending;
      expect(error).toBeInstanceOf(CloudError);
      expect(error.code).toBe('network');
      expect(error.message).toMatch(/too long/i);
    });

    it('does not claim a write failed, since the server may have taken it', async () => {
      global.fetch = jest.fn(NEVER_ANSWERS) as unknown as typeof fetch;
      const pending = writeBackupDocument(CONFIG, SESSION, BACKUP_TO_WRITE).catch((e) => e);

      await jest.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS);

      expect((await pending).message).toMatch(/may not have finished/i);
    });

    it('gives the upload longer than everything else, since it carries the whole database', async () => {
      // About a megabyte near the ceiling is roughly 25 s at 400 kbit/s up, and a limit that fails it every
      // time on a weak signal is worse than one that waits a little longer on a real stall.
      global.fetch = jest.fn(NEVER_ANSWERS) as unknown as typeof fetch;
      let settled = false;
      const pending = writeBackupDocument(CONFIG, SESSION, BACKUP_TO_WRITE)
        .catch((e) => e)
        .finally(() => (settled = true));

      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS - REQUEST_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);

      expect((await pending).code).toBe('network');
      expect(UPLOAD_TIMEOUT_MS).toBe(60_000);
    });

    it('keeps the shorter limit for reading and everything else', async () => {
      global.fetch = jest.fn(NEVER_ANSWERS) as unknown as typeof fetch;
      let settled = false;
      const pending = fetchBackupDocument(CONFIG, SESSION)
        .catch((e) => e)
        .finally(() => (settled = true));

      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      await pending;

      expect(settled).toBe(true);
    });

    it('does not give up early', async () => {
      global.fetch = jest.fn(NEVER_ANSWERS) as unknown as typeof fetch;
      let settled = false;
      const pending = fetchBackupDocument(CONFIG, SESSION).catch((e) => e).finally(() => (settled = true));

      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      expect(settled).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      expect((await pending).code).toBe('network');
    });

    it('also gives up on a body that never finishes arriving', async () => {
      global.fetch = jest.fn(
        async (_url: string, init: RequestInit) =>
          ({
            ok: true,
            status: 200,
            json: () =>
              new Promise((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
              }),
          }) as unknown as Response
      ) as unknown as typeof fetch;
      const pending = fetchBackupDocument(CONFIG, SESSION).catch((e) => e);

      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

      expect((await pending).message).toMatch(/too long/i);
    });

    it('keeps the real answer when the server said no and only its message was slow', async () => {
      // A 401 is an answer. Reporting it as "too long" would hide that signing in again is the fix.
      global.fetch = jest.fn(
        async (_url: string, init: RequestInit) =>
          ({
            ok: false,
            status: 401,
            json: () =>
              new Promise((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
              }),
          }) as unknown as Response
      ) as unknown as typeof fetch;
      const pending = fetchBackupDocument(CONFIG, SESSION).catch((e) => e);

      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

      expect((await pending).code).toBe('unauthenticated');
    });

    it('leaves no timer running once a request has been answered', async () => {
      stubFetch({ status: 404 });
      await fetchBackupDocument(CONFIG, SESSION);

      expect(jest.getTimerCount()).toBe(0);
    });

    it('sends the abort signal with the request', async () => {
      const { calls } = stubFetch({ status: 404 });
      await fetchBackupDocument(CONFIG, SESSION);

      expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    });
  });

  it('surfaces a network failure as something you can act on', async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;
    const error = await writeBackupDocument(CONFIG, SESSION, {
      json: '{}',
      createdAt: 'x',
      appVersion: '1',
      schemaVersion: 9,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(CloudError);
    expect(error.message).toMatch(/connection/i);
  });
});

describe('deleteBackupDocument', () => {
  const SESSION = { uid: 'uid-1', idToken: 'id.jwt', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 };

  it('sends one authorised DELETE to the account document', async () => {
    const { calls } = stubFetch({ status: 200, body: {} });
    await deleteBackupDocument(CONFIG, SESSION);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(backupDocumentUrl(CONFIG, SESSION.uid));
    expect(calls[0].init.method).toBe('DELETE');
    expect(calls[0].init.headers).toEqual({ Authorization: 'Bearer id.jwt' });
  });

  it('throws when the service refuses', async () => {
    stubFetch({ status: 403 });
    await expect(deleteBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('fetchBackupDocument', () => {
  const SESSION = { uid: 'uid-1', idToken: 'id.jwt', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 };

  it('returns null when nothing has been backed up yet', async () => {
    // 404 is the normal state on a fresh account, not a failure to report.
    stubFetch({ status: 404, body: { error: { message: 'Document not found' } } });
    await expect(fetchBackupDocument(CONFIG, SESSION)).resolves.toBeNull();
  });

  it.each([
    ['no fields at all', { name: 'projects/p/databases/(default)/documents/backups/uid-1' }],
    ['fields but no payload', { fields: { createdAt: { timestampValue: '2026-08-12T18:00:00.000Z' } } }],
    ['a payload that is not a string', { fields: { payload: { integerValue: '1' } } }],
    ['an empty object', {}],
  ])('does not call a document that exists with %s "nothing stored"', async (_name, body) => {
    // Unreadable is not empty. A document in a shape this build cannot decode (written by a newer
    // build, say) is something to be asked about before it is replaced, and reported as unreadable
    // on a restore -- not treated as though the account had never been backed up.
    stubFetch({ status: 200, body });

    const stored = await fetchBackupDocument(CONFIG, SESSION);

    expect(stored).not.toBeNull();
    expect(stored?.json).toBe('');
  });

  it('returns the stored payload', async () => {
    const stored = encodeBackupDocument({
      json: '{"format":1}',
      createdAt: '2026-08-12T18:00:00.000Z',
      appVersion: '1.0.0',
      schemaVersion: 9,
    });
    const { calls } = stubFetch({ status: 200, body: stored });
    await expect(fetchBackupDocument(CONFIG, SESSION)).resolves.toEqual({
      json: '{"format":1}',
      createdAt: '2026-08-12T18:00:00.000Z',
      appVersion: '1.0.0',
      schemaVersion: 9,
    });
    expect(calls[0].init.method).toBe('GET');
  });

  it.each([
    [428, 'unknown'],
    [429, 'unavailable'],
    [499, 'unknown'],
    [500, 'unavailable'],
    [503, 'unavailable'],
  ])('maps a %s from the backup service to %s', async (status, code) => {
    stubFetch({ status, body: { error: { message: 'x' } } });
    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({ code });
  });

  it('still raises a real error', async () => {
    stubFetch({ status: 500, body: { error: { message: 'Internal' } } });
    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toThrow(CloudError);
  });
});

describe('injected faults', () => {
  // The developer menu fails the REST client before it reaches the network, so the screens
  // can be shown each error with a real phone and a working connection.
  const SESSION = { uid: 'uid-1', idToken: 'id.jwt', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 };
  const BACKUP = {
    json: '{"format":1}',
    createdAt: '2026-08-12T18:00:00.000Z',
    appVersion: '1.0.0',
    schemaVersion: 9,
  };

  afterEach(() => clearFaults());

  it('fails as a dropped connection, without making a request', async () => {
    const { fetchMock } = stubFetch();
    setFault('cloud-network', 'on');

    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({ name: 'CloudError', code: 'network' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails as a rejected sign-in, with the message a real 401 gives', async () => {
    stubFetch();
    setFault('cloud-unauthenticated', 'on');

    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({
      code: 'unauthenticated',
      message: "The backup service didn't accept your sign-in. Sign in again, then retry.",
    });
  });

  it('fails as a service outage, with the message a real 503 gives', async () => {
    stubFetch();
    setFault('cloud-unavailable', 'on');

    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({
      code: 'unavailable',
      message: 'The backup service is unavailable right now. Try again in a moment.',
    });
  });

  it('reaches writes too, not only reads', async () => {
    const { fetchMock } = stubFetch();
    setFault('cloud-network', 'on');

    await expect(writeBackupDocument(CONFIG, SESSION, BACKUP)).rejects.toMatchObject({ code: 'network' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reaches sign-in and refresh as well', async () => {
    stubFetch();
    setFault('cloud-unavailable', 'on');

    await expect(refreshSessionVia()).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('fails only the next request when it is a one-shot', async () => {
    stubFetch({ status: 404 });
    setFault('cloud-network', 'once');

    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({ code: 'network' });
    await expect(fetchBackupDocument(CONFIG, SESSION)).resolves.toBeNull();
  });

  it('uses up only one fault per request, when several are armed', async () => {
    stubFetch({ status: 404 });
    setFault('cloud-network', 'once');
    setFault('cloud-unavailable', 'once');

    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({ code: 'network' });
    await expect(fetchBackupDocument(CONFIG, SESSION)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('serves a backup that cannot be read, in place of the real one', async () => {
    const stored = encodeBackupDocument(BACKUP);
    stubFetch({ status: 200, body: stored });
    setFault('cloud-bad-backup', 'on');

    const result = await fetchBackupDocument(CONFIG, SESSION);

    expect(result?.json).toBe('{not json');
    expect(() => JSON.parse(result!.json)).toThrow();
  });

  it('serves the unreadable backup even when nothing is stored, so Restore can be tried on a fresh account', async () => {
    stubFetch({ status: 404 });
    setFault('cloud-bad-backup', 'on');

    await expect(fetchBackupDocument(CONFIG, SESSION)).resolves.toMatchObject({ json: '{not json' });
  });

  it('leaves the real backup alone once the fault is off', async () => {
    stubFetch({ status: 200, body: encodeBackupDocument(BACKUP) });
    setFault('cloud-bad-backup', 'on');
    setFault('cloud-bad-backup', 'off');

    await expect(fetchBackupDocument(CONFIG, SESSION)).resolves.toEqual(BACKUP);
  });
});

function refreshSessionVia() {
  // Imported here so the sign-in and refresh calls are exercised through the same `send`.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { refreshSession } = require('@/lib/firebase-rest') as typeof import('@/lib/firebase-rest');
  return refreshSession(CONFIG, 'refresh-token');
}
