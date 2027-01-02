/**
 * The hand-off from the app to the share sheet.
 *
 * Exports carry health data, so the details that matter are where the file lands (the cache,
 * which the system reclaims, not documents, where copies would pile up forever), that a
 * second export on the same day does not fail on the first one's leftovers, and that the
 * share sheet is told what kind of file this is -- without a UTI iOS offers a generic "file"
 * and Files does not appear as a target.
 */

interface FakeFile {
  parent: unknown;
  name: string;
  uri: string;
  create: jest.Mock;
  write: jest.Mock;
}

function load({ sharingAvailable = true, writeFails = false }: { sharingAvailable?: boolean; writeFails?: boolean } = {}) {
  jest.resetModules();
  const calls: string[] = [];
  const files: FakeFile[] = [];
  const CACHE = { cache: true };

  jest.doMock('expo-file-system', () => ({
    Paths: { cache: CACHE },
    File: class {
      parent: unknown;
      name: string;
      uri: string;
      create = jest.fn(() => void calls.push('create'));
      write = jest.fn(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        if (writeFails) throw new Error('disk full');
        calls.push('write');
      });
      constructor(parent: unknown, name: string) {
        this.parent = parent;
        this.name = name;
        this.uri = `file:///cache/${name}`;
        files.push(this as unknown as FakeFile);
      }
    },
  }));
  const sharing = {
    isAvailableAsync: jest.fn(async () => sharingAvailable),
    shareAsync: jest.fn(async () => void calls.push('share')),
  };
  jest.doMock('expo-sharing', () => sharing);

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const source = require('@/lib/export-file') as typeof import('@/lib/export-file');
  return { source, sharing, files, calls, CACHE };
}

describe('exportCsv', () => {
  it('writes the file into the cache directory under the given name', async () => {
    const { source, files, CACHE } = load();
    await source.exportCsv('regymin-2026-08-12.csv', 'a,b\n1,2\n');

    expect(files).toHaveLength(1);
    expect(files[0].parent).toBe(CACHE);
    expect(files[0].name).toBe('regymin-2026-08-12.csv');
  });

  it('creates it over any earlier export of the same name', async () => {
    const { source, files } = load();
    await source.exportCsv('regymin.csv', 'x');

    expect(files[0].create).toHaveBeenCalledWith({ overwrite: true, intermediates: true });
  });

  it('writes exactly the contents it was given', async () => {
    const { source, files } = load();
    await source.exportCsv('regymin.csv', 'date,weight\n2026-08-12,229.2\n');

    expect(files[0].write).toHaveBeenCalledWith('date,weight\n2026-08-12,229.2\n');
  });

  it('creates, then writes, then shares, in that order', async () => {
    const { source, calls } = load();
    await source.exportCsv('regymin.csv', 'x');

    expect(calls).toEqual(['create', 'write', 'share']);
  });

  it('tells iOS and Android what kind of file this is', async () => {
    const { source, sharing, files } = load();
    await source.exportCsv('regymin.csv', 'x');

    expect(sharing.shareAsync).toHaveBeenCalledWith(files[0].uri, {
      UTI: 'public.comma-separated-values-text',
      mimeType: 'text/csv',
      dialogTitle: 'Export Regymin data',
    });
  });

  it('reports that the share sheet opened', async () => {
    expect(await load().source.exportCsv('regymin.csv', 'x')).toEqual({ status: 'shared' });
  });

  it('hands back the file location instead of sharing where there is no share sheet', async () => {
    const { source, sharing, files } = load({ sharingAvailable: false });

    expect(await source.exportCsv('regymin.csv', 'x')).toEqual({ status: 'unavailable', uri: files[0].uri });
    expect(sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('lets a failing share sheet surface as an error rather than reporting success', async () => {
    const { source, sharing } = load();
    sharing.shareAsync.mockRejectedValue(new Error('no activity'));

    await expect(source.exportCsv('regymin.csv', 'x')).rejects.toThrow('no activity');
  });

  it('does not share a file it failed to write', async () => {
    const { source, sharing } = load({ writeFails: true });

    await expect(source.exportCsv('regymin.csv', 'x')).rejects.toThrow('disk full');
    expect(sharing.shareAsync).not.toHaveBeenCalled();
  });
});

describe('exportDatabaseFile', () => {
  it('writes the raw bytes, not a text rendering of them', async () => {
    const { source, files } = load();
    const bytes = new Uint8Array([83, 81, 76, 0, 255]);

    await source.exportDatabaseFile('regymin.db', bytes);

    expect(files[0].write).toHaveBeenCalledWith(bytes);
  });

  it('does not share a database it failed to write', async () => {
    const { source, sharing } = load({ writeFails: true });

    await expect(source.exportDatabaseFile('regymin.db', new Uint8Array([1]))).rejects.toThrow('disk full');
    expect(sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('lands in the cache, overwriting, like any other export', async () => {
    const { source, files, CACHE } = load();
    await source.exportDatabaseFile('regymin.db', new Uint8Array([1]));

    expect(files[0].parent).toBe(CACHE);
    expect(files[0].create).toHaveBeenCalledWith({ overwrite: true, intermediates: true });
  });

  it('shares it as generic data, since iOS has no database type', async () => {
    const { source, sharing, files } = load();
    await source.exportDatabaseFile('regymin.db', new Uint8Array([1]));

    expect(sharing.shareAsync).toHaveBeenCalledWith(files[0].uri, {
      UTI: 'public.data',
      mimeType: 'application/x-sqlite3',
      dialogTitle: 'Export Regymin data',
    });
  });

  it('hands back the location where sharing is unavailable', async () => {
    const { source, files } = load({ sharingAvailable: false });

    expect(await source.exportDatabaseFile('regymin.db', new Uint8Array([1]))).toEqual({
      status: 'unavailable',
      uri: files[0].uri,
    });
  });
});

describe('injected faults', () => {
  const arm = (mode: 'on' | 'once') =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/dev/faults') as typeof import('@/dev/faults')).setFault('export-unavailable', mode);

  it('reports the share sheet as unavailable, and says where the file went', async () => {
    const { source, sharing, files } = load();
    arm('on');

    expect(await source.exportCsv('regymin.csv', 'x')).toEqual({ status: 'unavailable', uri: files[0].uri });
    expect(sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('still writes the file, since only the sharing is being failed', async () => {
    const { source, files, calls } = load();
    arm('on');

    await source.exportDatabaseFile('regymin.db', new Uint8Array([1]));

    expect(files[0].write).toHaveBeenCalled();
    expect(calls).toEqual(['create', 'write']);
  });

  it('shares normally once a one-shot has been used', async () => {
    const { source } = load();
    arm('once');

    expect((await source.exportCsv('a.csv', 'x')).status).toBe('unavailable');
    expect((await source.exportCsv('b.csv', 'x')).status).toBe('shared');
  });
});

it('deletes the exports left in the cache, and nothing else there', () => {
  jest.resetModules();
  const gone: string[] = [];
  jest.doMock('expo-sharing', () => ({}));
  jest.doMock('expo-file-system', () => {
    class File {
      constructor(public name: string) {}
      delete() {
        gone.push(this.name);
      }
    }
    const names = ['regymin-daily-2026-08-14.csv', 'regymin-lifts-2026-08-14.csv', 'regymin-backup-2026-08-14.db', 'regymin-before-update.db', 'other.db', 'regymin-notes.txt', 'not-regymin-x.csv', 'regymin-x.db.bak'];
    return { File, Paths: { cache: { list: () => [...names.map((n) => new File(n)), { name: 'regymin-folder.db' }] } } };
  });

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require('@/lib/export-file') as typeof import('@/lib/export-file')).deleteExports();

  expect(gone).toEqual(['regymin-daily-2026-08-14.csv', 'regymin-lifts-2026-08-14.csv', 'regymin-backup-2026-08-14.db', 'regymin-before-update.db']);
});
