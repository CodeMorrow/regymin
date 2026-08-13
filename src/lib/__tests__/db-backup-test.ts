import { backupFileName } from '@/lib/db-backup';

describe('backupFileName', () => {
  it('names the file for the day it was taken', () => {
    expect(backupFileName('2026-08-12')).toBe('regymin-backup-2026-08-12.db');
  });

  it('keeps the .db extension so it opens as a database, not as text', () => {
    expect(backupFileName('2026-01-01').endsWith('.db')).toBe(true);
  });

  it('sorts chronologically as a filename', () => {
    // ISO dates in the name mean Files lists backups in order without any extra work.
    const names = ['2026-12-01', '2026-01-05', '2026-06-30'].map(backupFileName).sort();
    expect(names).toEqual([
      'regymin-backup-2026-01-05.db',
      'regymin-backup-2026-06-30.db',
      'regymin-backup-2026-12-01.db',
    ]);
  });

  it('does not collide with the CSV exports', () => {
    expect(backupFileName('2026-08-12')).not.toContain('.csv');
  });
});
