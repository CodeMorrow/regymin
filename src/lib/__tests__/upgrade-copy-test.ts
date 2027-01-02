import type { SQLiteDatabase } from 'expo-sqlite';

import { deleteUpgradeCopies, findUpgradeCopy, saveUpgradeCopy } from '@/lib/upgrade-copy';

/** The documents folder, as far as the copy uses it. */
const mockFiles = new Map<string, Uint8Array>();
let mockWriteFails = false;

jest.mock('expo-file-system', () => ({
  Paths: {
    document: {
      list: () => {
        const { File } = jest.requireMock<typeof import('expo-file-system')>('expo-file-system');
        return [...mockFiles.keys()].map((name) => new File(jest.requireMock<typeof import('expo-file-system')>('expo-file-system').Paths.document, name));
      },
    },
  },
  File: class {
    name: string;
    constructor(mockParent: unknown, mockName: string) {
      const { Paths } = jest.requireMock<typeof import('expo-file-system')>('expo-file-system');
      // Not the cache, which the system empties when it likes.
      if (mockParent !== Paths.document) throw new Error('not the documents folder');
      this.name = mockName;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    // Like SDK 58: nothing is on disk until the promise settles.
    async write(bytes: Uint8Array) {
      await new Promise((resolve) => setImmediate(resolve));
      // A full disk leaves part of the file behind.
      mockFiles.set(this.name, mockWriteFails ? bytes.slice(0, 1) : bytes);
      if (mockWriteFails) throw new Error('disk full');
    }
    async bytes() {
      return mockFiles.get(this.name)!;
    }
    delete() {
      mockFiles.delete(this.name);
    }
    moveSync(to: { name: string }) {
      if (mockFiles.has(to.name)) throw new Error('destination exists');
      mockFiles.set(to.name, mockFiles.get(this.name)!);
      mockFiles.delete(this.name);
    }
  },
}));

/** A database at `version`: its export carries the version where SQLite's header does, and a mark. */
function dbAt(version: number, mark = 0) {
  const bytes = new Uint8Array(100);
  bytes[63] = version;
  bytes[99] = mark;
  return {
    getFirstAsync: async () => ({ user_version: version }),
    serializeAsync: async () => bytes,
  } as unknown as SQLiteDatabase;
}

const copy = async () => {
  const bytes = await findUpgradeCopy()?.bytes();
  return bytes ? { version: bytes[63], mark: bytes[99] } : null;
};
const names = () => [...mockFiles.keys()];

beforeEach(() => {
  mockFiles.clear();
  mockWriteFails = false;
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

it('saves the database as it was before an upgrade', async () => {
  await saveUpgradeCopy(dbAt(15), 16);
  expect(await copy()).toEqual({ version: 15, mark: 0 });
});

it.each([
  ['a new install', 0],
  ['no upgrade due', 16],
  ['a database from a newer build', 17],
])('saves nothing for %s', async (_, version) => {
  await saveUpgradeCopy(dbAt(version), 16);
  expect(names()).toEqual([]);
});

it('keeps the earlier copy when an upgrade that stopped part way is retried', async () => {
  await saveUpgradeCopy(dbAt(13), 16);
  await saveUpgradeCopy(dbAt(15), 16);
  expect(await copy()).toEqual({ version: 13, mark: 0 });
});

it('refreshes the copy when the database is still at the version it was taken from', async () => {
  await saveUpgradeCopy(dbAt(15, 1), 16);
  await saveUpgradeCopy(dbAt(15, 2), 16);
  expect(await copy()).toEqual({ version: 15, mark: 2 });
});

it('keeps only the copy for the latest upgrade', async () => {
  await saveUpgradeCopy(dbAt(15), 16);
  await saveUpgradeCopy(dbAt(16), 17);
  expect(names()).toHaveLength(1);
  expect(await copy()).toEqual({ version: 16, mark: 0 });
});

it('does not throw when the copy cannot be written, leaves no partial file and keeps the old copy', async () => {
  await saveUpgradeCopy(dbAt(15), 16);
  mockWriteFails = true;
  await saveUpgradeCopy(dbAt(16), 17);
  expect(names()).toHaveLength(1);
  expect(await copy()).toEqual({ version: 15, mark: 0 });
});

it('deletes the copy and any half-written one, and nothing else', async () => {
  await saveUpgradeCopy(dbAt(15), 16);
  mockFiles.set('before-upgrade-to-v17.db.part', new Uint8Array(1));
  mockFiles.set('other.txt', new Uint8Array(1));
  deleteUpgradeCopies();
  expect(names()).toEqual(['other.txt']);
  expect(findUpgradeCopy()).toBeNull();
});

it('does not offer a half-written copy left by a launch that was killed', () => {
  mockFiles.set('before-upgrade-to-v16.db.part', new Uint8Array(1));
  expect(findUpgradeCopy()).toBeNull();
});
