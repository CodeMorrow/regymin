import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { CloudBackupCard } from '@/components/cloud-backup-card';
import * as auth from '@/lib/cloud-auth';
import { BackupNeedsConfirmation } from '@/lib/cloud-backup';
import * as sync from '@/lib/cloud-sync';
import { CloudError } from '@/lib/firebase-rest';

/**
 * The cloud backup card, rendered.
 *
 * The dangerous button on this card is Restore, which replaces everything on the phone. What
 * these pin is the order of events around it: the backup is fetched and validated first, the
 * confirmation is written from what was actually fetched, nothing is touched until it is
 * confirmed, and a failure at any earlier point leaves the phone exactly as it was.
 */

const mockDb = {};

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
  },
}));

jest.mock('@/lib/cloud-auth', () => ({
  isAppleSignInAvailable: jest.fn(),
  lastBackupAt: jest.fn(),
  signedInUid: jest.fn(),
  signOut: jest.fn(),
}));

jest.mock('@/lib/cloud-sync', () => ({
  isCloudConfigured: jest.fn(),
  signInToCloud: jest.fn(),
  backupNow: jest.fn(),
  loadRemoteBackup: jest.fn(),
  restoreBackup: jest.fn(),
  summarizeDevice: jest.fn(),
  deleteCloudBackup: jest.fn(),
}));

const mockedAuth = auth as jest.Mocked<typeof auth>;
const mockedSync = sync as jest.Mocked<typeof sync>;

const SUMMARY = {
  days: 41,
  lifts: 96,
  firstDate: '2026-06-01',
  lastDate: '2026-08-10',
  createdAt: '2026-08-11T18:00:00.000Z',
};
const PAYLOAD = { marker: 'payload' } as never;
// What this phone holds: more, and newer, than SUMMARY, which is the case a restore must make visible.
const PHONE = { days: 120, lifts: 300, firstDate: '2026-04-01', lastDate: '2026-12-15', createdAt: '' };

beforeEach(() => {
  jest.clearAllMocks();
  mockedSync.isCloudConfigured.mockReturnValue(true);
  mockedAuth.isAppleSignInAvailable.mockResolvedValue(true);
  mockedAuth.signedInUid.mockResolvedValue(null);
  mockedAuth.lastBackupAt.mockResolvedValue(null);
  mockedAuth.signOut.mockResolvedValue(undefined);
  mockedSync.signInToCloud.mockResolvedValue('uid-1');
  mockedSync.backupNow.mockResolvedValue({ ...SUMMARY, days: 2, lifts: 5 });
  mockedSync.loadRemoteBackup.mockResolvedValue({ summary: SUMMARY, payload: PAYLOAD });
  mockedSync.restoreBackup.mockResolvedValue(undefined);
  mockedSync.summarizeDevice.mockResolvedValue(PHONE);
  mockedSync.deleteCloudBackup.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

async function renderCard(onRestored: () => void = () => {}) {
  const view = await render(<CloudBackupCard onRestored={onRestored} />);
  await waitFor(() => expect(mockedAuth.isAppleSignInAvailable).toHaveBeenCalled());
  return view;
}

async function renderSignedIn(onRestored?: () => void) {
  mockedAuth.signedInUid.mockResolvedValue('uid-1');
  const view = await renderCard(onRestored);
  await screen.findByLabelText('Back up now');
  return view;
}

/** The buttons of the confirmation the card raised. */
const confirmation = () => {
  const [title, message, buttons] = (Alert.alert as jest.Mock).mock.calls[0] as [
    string,
    string,
    { text: string; onPress?: () => void }[],
  ];
  return { title, message, buttons };
};

describe('a build without Firebase', () => {
  it('says cloud backup is unavailable and offers nothing to press', async () => {
    mockedSync.isCloudConfigured.mockReturnValue(false);
    await render(<CloudBackupCard onRestored={() => {}} />);

    expect(screen.getByText(/no Firebase project configured/)).toBeTruthy();
    expect(screen.queryByLabelText('Sign in with Apple')).toBeNull();
    expect(screen.queryByLabelText('Back up now')).toBeNull();
  });
});

describe('what the backup is', () => {
  // The whole database goes up as readable text -- notes and Health-derived values included -- and the
  // person decides whether to press the button on that basis, so it is said before they sign in.
  it('says before signing in that the backup is not encrypted, and what is in it', async () => {
    await renderCard();

    expect(await screen.findByText(/does not encrypt it/i)).toBeTruthy();
    // Everything that is in it, not only the free text: the log, the notes, the settings, Health numbers.
    for (const part of [/your log/, /notes/, /settings/, /Health numbers/]) expect(screen.getByText(part)).toBeTruthy();
    expect(screen.queryByLabelText('Back up now')).toBeNull();
  });

  it('keeps saying it once signed in, where the button is', async () => {
    await renderSignedIn();

    expect(screen.getByText(/does not encrypt it/i)).toBeTruthy();
  });
});

describe('when the screen asks it to stand still', () => {
  // The Settings screen disables it while a Save is writing, so a Restore cannot replace the settings
  // out from under the write.
  it('disables every button while told to, and enables them again after', async () => {
    mockedAuth.signedInUid.mockResolvedValue('uid-1');
    const view = await render(<CloudBackupCard onRestored={() => {}} disabled />);
    await screen.findByLabelText('Back up now');

    for (const label of ['Back up now', 'Restore from cloud', 'Sign out']) {
      expect(screen.getByLabelText(label).props.accessibilityState.disabled).toBe(true);
    }

    await view.rerender(<CloudBackupCard onRestored={() => {}} disabled={false} />);
    for (const label of ['Back up now', 'Restore from cloud', 'Sign out']) {
      expect(screen.getByLabelText(label).props.accessibilityState.disabled).toBe(false);
    }
  });

  it('disables signing in too', async () => {
    await render(<CloudBackupCard onRestored={() => {}} disabled />);
    expect((await screen.findByLabelText('Sign in with Apple')).props.accessibilityState.disabled).toBe(true);
  });
});

describe('signing in', () => {
  it('explains where Apple sign-in does not work instead of offering a button that cannot', async () => {
    mockedAuth.isAppleSignInAvailable.mockResolvedValue(false);
    await renderCard();

    expect(await screen.findByText(/Sign in with Apple is not available here/)).toBeTruthy();
    expect(screen.queryByLabelText('Sign in with Apple')).toBeNull();
  });

  it('says that signing in uploads nothing', async () => {
    await renderCard();

    expect(await screen.findByText(/Nothing is uploaded until you press Back up/)).toBeTruthy();
  });

  it('signs in, then offers the backup', async () => {
    await renderCard();

    await fireEvent.press(await screen.findByLabelText('Sign in with Apple'));

    expect(mockedSync.signInToCloud).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Signed in. Back up whenever you like.')).toBeTruthy();
    expect(screen.getByLabelText('Back up now')).toBeTruthy();
  });

  it('says nothing when the Apple sheet is dismissed, since that is a decision and not a failure', async () => {
    mockedSync.signInToCloud.mockRejectedValue(Object.assign(new Error('cancelled'), { code: 'ERR_REQUEST_CANCELED' }));
    await renderCard();

    await fireEvent.press(await screen.findByLabelText('Sign in with Apple'));

    await waitFor(() => expect(mockedSync.signInToCloud).toHaveBeenCalled());
    expect(screen.queryByText(/went wrong/)).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Sign in with Apple')).toBeTruthy();
  });

  it('shows the message a CloudError carries, which was written for a person', async () => {
    mockedSync.signInToCloud.mockRejectedValue(new CloudError('network', 'Could not reach the backup service.'));
    await renderCard();

    await fireEvent.press(await screen.findByLabelText('Sign in with Apple'));

    expect(await screen.findByText('Could not reach the backup service.')).toBeTruthy();
  });

  it('colours a failure differently from a success', async () => {
    const colour = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color;
    mockedSync.signInToCloud.mockRejectedValueOnce(new CloudError('network', 'Could not reach it.'));
    mockedSync.signInToCloud.mockResolvedValue('uid-1');
    await renderCard();

    await fireEvent.press(await screen.findByLabelText('Sign in with Apple'));
    await screen.findByText('Could not reach it.');
    const failure = colour('Could not reach it.');

    await fireEvent.press(screen.getByLabelText('Sign in with Apple'));
    await screen.findByText('Signed in. Back up whenever you like.');
    expect(colour('Signed in. Back up whenever you like.')).not.toBe(failure);
  });

  it('gives a generic line for a bug, and logs it', async () => {
    mockedSync.signInToCloud.mockRejectedValue(new TypeError('boom'));
    await renderCard();

    await fireEvent.press(await screen.findByLabelText('Sign in with Apple'));

    expect(await screen.findByText(/Something went wrong. Nothing on this device was changed./)).toBeTruthy();
    expect(console.error).toHaveBeenCalled();
  });
});

describe('when signed in', () => {
  it('says nothing has been backed up yet, before the first backup', async () => {
    await renderSignedIn();

    expect(screen.getByText('Signed in. Nothing backed up yet.')).toBeTruthy();
  });

  it('says when the last backup was', async () => {
    mockedAuth.lastBackupAt.mockResolvedValue('2026-08-11T18:00:00.000Z');
    await renderSignedIn();

    expect(screen.getByText(/Last backed up/)).toBeTruthy();
    expect(screen.queryByText(/Nothing backed up yet/)).toBeNull();
  });

  it('says that restoring replaces everything and is not a merge', async () => {
    await renderSignedIn();

    expect(screen.getByText(/replaces everything on this phone with the backup/)).toBeTruthy();
    expect(screen.getByText(/not a merge/)).toBeTruthy();
  });

  it('signs out without touching the data on the phone', async () => {
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Sign out'));

    await waitFor(() => expect(mockedAuth.signOut).toHaveBeenCalled());
    expect(await screen.findByLabelText('Sign in with Apple')).toBeTruthy();
    expect(screen.getByText(/Your data on this phone is untouched/)).toBeTruthy();
    expect(mockedSync.restoreBackup).not.toHaveBeenCalled();
  });
});

describe('when the backup service rejects the sign-in', () => {
  const rejected = () => new CloudError('unauthenticated', 'Rejected.');

  async function rejectedBackup() {
    mockedSync.backupNow.mockRejectedValueOnce(rejected());
    await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await screen.findByLabelText('Sign in again');
  }

  it('offers to sign in again in place of Back up and Restore, keeping Sign out', async () => {
    await rejectedBackup();

    expect(screen.getByText('Rejected.')).toBeTruthy();
    expect(screen.queryByLabelText('Back up now')).toBeNull();
    expect(screen.queryByLabelText('Restore from cloud')).toBeNull();
    expect(screen.getByLabelText('Sign out')).toBeTruthy();
    expect(mockedSync.signInToCloud).not.toHaveBeenCalled();
  });

  it('offers the same after a rejected restore', async () => {
    mockedSync.loadRemoteBackup.mockRejectedValue(rejected());
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    expect(await screen.findByLabelText('Sign in again')).toBeTruthy();
  });

  it('brings the buttons back after signing in, and retries nothing', async () => {
    await rejectedBackup();

    await fireEvent.press(screen.getByLabelText('Sign in again'));

    expect(await screen.findByText('Signed in. Try again.')).toBeTruthy();
    expect(screen.getByLabelText('Back up now')).toBeTruthy();
    expect(screen.queryByLabelText('Sign in again')).toBeNull();
    expect(mockedSync.backupNow).toHaveBeenCalledTimes(1);
  });

  it('shows the last-backup time of whichever account signed in', async () => {
    mockedAuth.lastBackupAt.mockResolvedValueOnce('2026-08-11T18:00:00.000Z');
    await rejectedBackup();
    expect(screen.getByText(/Last backed up/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Sign in again'));

    expect(await screen.findByText('Signed in. Nothing backed up yet.')).toBeTruthy();
  });

  it('stays as it was when the Apple sheet is dismissed', async () => {
    mockedSync.signInToCloud.mockRejectedValue(Object.assign(new Error('cancelled'), { code: 'ERR_REQUEST_CANCELED' }));
    await rejectedBackup();

    await fireEvent.press(screen.getByLabelText('Sign in again'));

    await waitFor(() => expect(mockedSync.signInToCloud).toHaveBeenCalled());
    expect(screen.getByLabelText('Sign in again')).toBeTruthy();
    expect(screen.queryByLabelText('Back up now')).toBeNull();
  });

  it('says it is signing in, and takes no second press', async () => {
    let finish: (uid: string) => void = () => {};
    mockedSync.signInToCloud.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await rejectedBackup();

    const press = fireEvent.press(screen.getByLabelText('Sign in again'));

    expect((await screen.findByLabelText('Signing in…')).props.accessibilityState.disabled).toBe(true);
    await act(async () => finish('uid-1'));
    await press;
  });

  it('holds Sign in again while the screen asks it to stand still', async () => {
    mockedSync.backupNow.mockRejectedValueOnce(rejected());
    const view = await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await screen.findByLabelText('Sign in again');

    await view.rerender(<CloudBackupCard onRestored={() => {}} disabled />);

    expect(screen.getByLabelText('Sign in again').props.accessibilityState.disabled).toBe(true);
  });

  it('forgets the rejection on Sign out', async () => {
    await rejectedBackup();

    await fireEvent.press(screen.getByLabelText('Sign out'));
    await fireEvent.press(await screen.findByLabelText('Sign in with Apple'));

    expect(await screen.findByLabelText('Back up now')).toBeTruthy();
    expect(screen.queryByLabelText('Sign in again')).toBeNull();
  });

  it('keeps the usual buttons after any other failure', async () => {
    mockedSync.backupNow.mockRejectedValue(new CloudError('network', 'Offline.'));
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    expect(await screen.findByText('Offline.')).toBeTruthy();
    expect(screen.getByLabelText('Back up now')).toBeTruthy();
    expect(screen.queryByLabelText('Sign in again')).toBeNull();
  });
});

describe('backing up over a backup it would shrink', () => {
  // The cloud holds one document, and it is the only copy that survives a lost phone. Replacing it
  // with less is a decision, made looking at both numbers -- not something a tap on Back up does.
  const LOCAL = { ...SUMMARY, days: 3, lifts: 0, firstDate: '2026-08-08', lastDate: '2026-08-10' };
  const STORED = { ...SUMMARY, days: 120, lifts: 340, firstDate: '2026-02-01', lastDate: '2026-08-01' };

  const wouldShrink = () =>
    new BackupNeedsConfirmation('smaller', LOCAL, STORED, 'This phone has less than the backup in the cloud.');
  const unreadable = () =>
    new BackupNeedsConfirmation('unreadable', LOCAL, null, 'It is from a newer version of the app.');

  it('asks first, naming both what is in the cloud and what is on the phone', async () => {
    mockedSync.backupNow.mockRejectedValue(wouldShrink());
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    const { title, message } = confirmation();
    expect(title).toBe('Replace your backup with less?');
    expect(message).toContain('120 days and 340 lifts');
    expect(message).toContain('3 days and 0 lifts');
    expect(message).toContain('Feb 1, 2026 to Aug 1, 2026');
    expect(message).toMatch(/cannot be recovered|can't be recovered/);
    expect(message).toMatch(/restore first/i);
    expect(screen.queryByText(/^Backed up/)).toBeNull();
  });

  it('says in its own words when the phone has the same number of days but not the same days', async () => {
    mockedSync.backupNow.mockRejectedValue(
      new BackupNeedsConfirmation('different', LOCAL, STORED, 'Days differ.', ['2026-02-01', '2026-02-02'])
    );
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    const { title, message } = confirmation();
    expect(title).toBe('Replace your backup with different days?');
    expect(message).toContain('something logged on 2 days this phone does not have');
    expect(message).toContain('Feb 1');
    expect(message).toMatch(/cannot be recovered|can't be recovered/);
    expect(message).not.toMatch(/with less/i);
  });

  it('says so when the stored backup is not the one this phone last backed up or restored', async () => {
    mockedSync.backupNow.mockRejectedValue(
      new BackupNeedsConfirmation('elsewhere', { ...LOCAL, days: 120, lifts: 340 }, STORED, 'Not this phone\'s.')
    );
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    const { title, message } = confirmation();
    expect(title).toBe('Replace a backup this phone may not have written?');
    expect(message).toContain('120 days and 340 lifts');
    expect(message).toContain('has no record of backing up or restoring it');
    expect(message).not.toMatch(/is not the one/);
    expect(message).toMatch(/cannot be recovered|can't be recovered/);
    expect(message).toMatch(/restore first/i);
    expect(message).not.toMatch(/with less|different days/i);
  });

  it('says "1 day" for a single day the phone lacks, and names no more than three', async () => {
    mockedSync.backupNow.mockRejectedValueOnce(
      new BackupNeedsConfirmation('different', LOCAL, STORED, 'Days differ.', ['2026-02-01'])
    );
    await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    expect(confirmation().message).toContain('something logged on 1 day this phone does not have (Feb 1)');

    (Alert.alert as jest.Mock).mockClear();
    mockedSync.backupNow.mockRejectedValueOnce(
      new BackupNeedsConfirmation('different', LOCAL, STORED, 'Days differ.', ['2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04'])
    );
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    expect(confirmation().message).toContain(
      'something logged on 4 days this phone does not have (Feb 1, Feb 2, Feb 3, ...)'
    );
  });

  it('makes leaving the backup alone the safe answer, and replacing it the destructive one', async () => {
    mockedSync.backupNow.mockRejectedValue(wouldShrink());
    await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(confirmation().buttons).toEqual([
      expect.objectContaining({ text: 'Cancel', style: 'cancel' }),
      expect.objectContaining({ text: 'Replace backup', style: 'destructive' }),
    ]);
  });

  it('changes nothing when you cancel, and says so', async () => {
    mockedSync.backupNow.mockRejectedValue(wouldShrink());
    await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    await act(async () => confirmation().buttons.find((b) => b.text === 'Cancel')!.onPress?.());

    expect(mockedSync.backupNow).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/^Backed up/)).toBeNull();
    expect(await screen.findByText('Nothing was uploaded. Your cloud backup is as it was.')).toBeTruthy();
  });

  it('backs up with an explicit replace, and reports it, once you confirm', async () => {
    mockedSync.backupNow.mockRejectedValueOnce(wouldShrink());
    mockedSync.backupNow.mockResolvedValueOnce({ ...SUMMARY, days: 3, lifts: 0 });
    await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    await act(async () => confirmation().buttons.find((b) => b.text === 'Replace backup')!.onPress!());

    await waitFor(() => expect(mockedSync.backupNow).toHaveBeenLastCalledWith(mockDb, { replace: true }));
    expect(await screen.findByText('Backed up 3 days and 0 lifts.')).toBeTruthy();
  });

  it('shows a failure of the confirmed backup as a note, like any other', async () => {
    mockedSync.backupNow.mockRejectedValueOnce(wouldShrink());
    mockedSync.backupNow.mockRejectedValueOnce(new CloudError('network', 'No connection.'));
    await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    await act(async () => confirmation().buttons.find((b) => b.text === 'Replace backup')!.onPress!());

    expect(await screen.findByText('No connection.')).toBeTruthy();
    expect(screen.queryByText(/^Backed up/)).toBeNull();
  });

  it('updates when it was last backed up after a confirmed replace', async () => {
    mockedSync.backupNow.mockRejectedValueOnce(wouldShrink());
    mockedSync.backupNow.mockResolvedValueOnce({ ...SUMMARY, days: 3, lifts: 0, createdAt: '2026-09-02T12:00:00.000Z' });
    await renderSignedIn();
    expect(screen.queryByText(/Last backed up/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    await act(async () => confirmation().buttons.find((b) => b.text === 'Replace backup')!.onPress!());

    expect(await screen.findByText(/Last backed up/)).toBeTruthy();
  });

  it('says "1 day" and "1 lift", not "1 days" and "1 lifts"', async () => {
    mockedSync.backupNow.mockRejectedValue(
      new BackupNeedsConfirmation('smaller', { ...LOCAL, days: 1, lifts: 1 }, { ...STORED, days: 1, lifts: 4 }, 'x')
    );
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(confirmation().message).toContain('This phone has 1 day and 1 lift.');
    expect(confirmation().message).toContain('holds 1 day and 4 lifts');
  });

  it('says that restoring first replaces what has been logged on the new phone since', async () => {
    mockedSync.backupNow.mockRejectedValue(wouldShrink());
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(confirmation().message).toMatch(/restore first/i);
    expect(confirmation().message).toMatch(/replaces .*logged on this phone/i);
  });

  it('only ever asks with the plain call first, never with replace', async () => {
    mockedSync.backupNow.mockRejectedValue(wouldShrink());
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(mockedSync.backupNow).toHaveBeenCalledTimes(1);
    expect(mockedSync.backupNow).toHaveBeenCalledWith(mockDb);
  });

  it('says plainly when the stored backup cannot be read, and what replacing it costs', async () => {
    mockedSync.backupNow.mockRejectedValue(unreadable());
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    const { title, message } = confirmation();
    expect(title).toBe("Replace a backup this app can't read?");
    expect(message).toContain('It is from a newer version of the app.');
    expect(message).toMatch(/cannot be recovered|can't be recovered/);
    expect(confirmation().buttons.map((b) => b.text)).toEqual(['Cancel', 'Replace backup']);
  });

  it('still shows an ordinary failure as a note, not as a question', async () => {
    mockedSync.backupNow.mockRejectedValue(new CloudError('network', 'No connection.'));
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    expect(await screen.findByText('No connection.')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('backing up', () => {
  it('backs up the database and says how much', async () => {
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    await waitFor(() => expect(mockedSync.backupNow).toHaveBeenCalledWith(mockDb));
    expect(await screen.findByText('Backed up 2 days and 5 lifts.')).toBeTruthy();
  });

  it('says "1 day", not "1 days"', async () => {
    mockedSync.backupNow.mockResolvedValue({ ...SUMMARY, days: 1, lifts: 3 });
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    expect(await screen.findByText('Backed up 1 day and 3 lifts.')).toBeTruthy();
  });

  it('shows the reason when the backup fails', async () => {
    mockedSync.backupNow.mockRejectedValue(new CloudError('unavailable', 'The backup service is unavailable right now.'));
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Back up now'));

    expect(await screen.findByText('The backup service is unavailable right now.')).toBeTruthy();
    expect(screen.queryByText(/^Backed up/)).toBeNull();
  });

  it('locks every button while it runs, so a restore cannot start mid-backup', async () => {
    let finish: (value: typeof SUMMARY) => void = () => {};
    mockedSync.backupNow.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await renderSignedIn();

    // Not awaited: the handler's promise stays pending on purpose, and awaiting the press
    // would wait for it.
    void fireEvent.press(screen.getByLabelText('Back up now'));

    expect(await screen.findByLabelText('Backing up…')).toBeTruthy();
    expect(screen.getByLabelText('Restore from cloud').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Sign out').props.accessibilityState.disabled).toBe(true);

    await act(async () => finish(SUMMARY));
    await waitFor(() => expect(screen.getByLabelText('Restore from cloud').props.accessibilityState.disabled).toBe(false));
  });
});

describe('restoring', () => {
  it('says so, and raises no confirmation, when there is no backup yet', async () => {
    mockedSync.loadRemoteBackup.mockResolvedValue(null);
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    expect(await screen.findByText('There is no cloud backup for this account yet.')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockedSync.restoreBackup).not.toHaveBeenCalled();
    // The phone is read only once there is a backup to compare it with.
    expect(mockedSync.summarizeDevice).not.toHaveBeenCalled();
  });

  it('confirms against what is actually in the backup, and what it will replace', async () => {
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    const { title, message, buttons } = confirmation();
    expect(title).toBe('Restore from cloud?');
    expect(message).toContain('41 days and 96 lifts');
    expect(message).toContain('Jun 1, 2026 to Aug 10, 2026');
    expect(message).toContain('Everything currently on this phone will be replaced');
    expect(message).toContain('cannot be undone');
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Replace my data']);
  });

  it('names what this phone holds, so an older backup cannot pass for a newer one', async () => {
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(mockedSync.summarizeDevice).toHaveBeenCalledWith(mockDb);
    const { message } = confirmation();
    expect(message).toContain('This phone holds 120 days and 300 lifts covering Apr 1, 2026 to Dec 15, 2026.');
    // The phone comes after the backup and before the warning, so the two can be compared before the verdict.
    expect(message.indexOf('The backup holds')).toBeLessThan(message.indexOf('This phone holds'));
    expect(message.indexOf('This phone holds')).toBeLessThan(message.indexOf('Everything currently'));
  });

  it('says plainly when this phone holds nothing yet', async () => {
    mockedSync.summarizeDevice.mockResolvedValue({ days: 0, lifts: 0, firstDate: null, lastDate: null, createdAt: '' });
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(confirmation().message).toContain('This phone holds nothing yet.');
  });

  it.each([
    ['only lifts', 0, 5, 'This phone holds 0 days and 5 lifts covering Dec 14, 2026 to Dec 14, 2026.'],
    ['only daily entries', 3, 0, 'This phone holds 3 days and 0 lifts covering Dec 14, 2026 to Dec 14, 2026.'],
  ])('counts a phone that holds %s as holding something', async (_, days, lifts, expected) => {
    mockedSync.summarizeDevice.mockResolvedValue({
      days,
      lifts,
      firstDate: '2026-12-14',
      lastDate: '2026-12-14',
      createdAt: '',
    });
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(confirmation().message).toContain(expected);
    expect(confirmation().message).not.toContain('nothing yet');
  });

  it('asks nothing and touches nothing when this phone cannot be read', async () => {
    mockedSync.summarizeDevice.mockRejectedValue(new TypeError('database is locked'));
    const onRestored = jest.fn();
    await renderSignedIn(onRestored);

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    await screen.findByText(/Something went wrong/);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockedSync.restoreBackup).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('touches nothing until the confirmation is accepted', async () => {
    await renderSignedIn();

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(mockedSync.restoreBackup).not.toHaveBeenCalled();
  });

  it('does nothing when the confirmation is cancelled', async () => {
    const onRestored = jest.fn();
    await renderSignedIn(onRestored);

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    const cancel = confirmation().buttons.find((b) => b.text === 'Cancel');
    await act(async () => cancel!.onPress?.());

    expect(mockedSync.restoreBackup).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('replaces the data with the very backup that was shown, then tells the screen to reload', async () => {
    const onRestored = jest.fn();
    await renderSignedIn(onRestored);

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    const replace = confirmation().buttons.find((b) => b.text === 'Replace my data');
    await act(async () => replace!.onPress!());

    await waitFor(() => expect(mockedSync.restoreBackup).toHaveBeenCalledWith(mockDb, PAYLOAD));
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Restored 41 days and 96 lifts.')).toBeTruthy();
    // The phone now holds that backup, so the card says so without waiting for a refocus.
    expect(await screen.findByText(/Last backed up/)).toBeTruthy();
    expect(screen.queryByText(/Nothing backed up yet/)).toBeNull();
    // Fetched once, before the confirmation: the restore must not re-fetch a different backup.
    expect(mockedSync.loadRemoteBackup).toHaveBeenCalledTimes(1);
  });

  it('tells the screen while the restore is writing, so nothing there can write over it (item 43)', async () => {
    let finish!: () => void;
    mockedSync.restoreBackup.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const onRestoring = jest.fn();
    mockedAuth.signedInUid.mockResolvedValue('uid-1');
    await render(<CloudBackupCard onRestored={() => {}} onRestoring={onRestoring} />);
    await screen.findByLabelText('Back up now');

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    // Fetching and asking write nothing, so the screen is left alone until the write starts.
    expect(onRestoring).not.toHaveBeenCalled();
    // Not awaited inside act: the press's promise is the write, which stays pending until the test lets it go.
    await act(async () => {
      void confirmation().buttons.find((b) => b.text === 'Replace my data')!.onPress!();
    });

    await waitFor(() => expect(onRestoring).toHaveBeenLastCalledWith(true));
    await act(async () => finish());
    await waitFor(() => expect(onRestoring).toHaveBeenLastCalledWith(false));
  });

  it('lets the screen go again when the restore fails', async () => {
    mockedSync.restoreBackup.mockRejectedValue(new TypeError('disk full'));
    const onRestoring = jest.fn();
    mockedAuth.signedInUid.mockResolvedValue('uid-1');
    await render(<CloudBackupCard onRestored={() => {}} onRestoring={onRestoring} />);
    await screen.findByLabelText('Back up now');

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    await act(async () => confirmation().buttons.find((b) => b.text === 'Replace my data')!.onPress!());

    await screen.findByText(/Something went wrong/);
    expect(onRestoring.mock.calls).toEqual([[true], [false]]);
  });

  it('leaves the phone alone, and says so, when the backup cannot be read', async () => {
    mockedSync.loadRemoteBackup.mockRejectedValue(
      new CloudError('unknown', 'The stored backup is not readable. Nothing on this device was changed.')
    );
    const onRestored = jest.fn();
    await renderSignedIn(onRestored);

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));

    expect(await screen.findByText(/Nothing on this device was changed/)).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockedSync.restoreBackup).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('does not claim a restore happened when writing it fails', async () => {
    mockedSync.restoreBackup.mockRejectedValue(new TypeError('disk full'));
    const onRestored = jest.fn();
    await renderSignedIn(onRestored);

    await fireEvent.press(screen.getByLabelText('Restore from cloud'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    await act(async () => confirmation().buttons.find((b) => b.text === 'Replace my data')!.onPress!());

    expect(await screen.findByText(/Something went wrong. Nothing on this device was changed./)).toBeTruthy();
    expect(screen.queryByText(/^Restored/)).toBeNull();
    expect(onRestored).not.toHaveBeenCalled();
  });
});

describe('deleting the cloud backup', () => {
  const FAILED = 'The backup could not be deleted. It is still there.';
  const confirmDelete = () => act(async () => confirmation().buttons.find((b) => b.text === 'Delete backup')!.onPress!());

  async function askToDelete() {
    mockedAuth.lastBackupAt.mockResolvedValue(SUMMARY.createdAt);
    await renderSignedIn();
    await fireEvent.press(screen.getByLabelText('Delete cloud backup'));
  }

  it('is not offered when signed out', async () => {
    await renderCard();
    expect(screen.queryByLabelText('Delete cloud backup')).toBeNull();
  });

  it('asks first, in the approved words, and deletes nothing until confirmed', async () => {
    await askToDelete();

    const { title, message, buttons } = confirmation();
    expect(title).toBe('Delete your cloud backup?');
    expect(message).toBe(
      'This permanently deletes the copy stored under your Apple ID. It cannot be undone. Everything on this phone stays, and you stay signed in. The next Back up now makes a new copy.'
    );
    expect(buttons).toMatchObject([
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete backup', style: 'destructive' },
    ]);
    expect(mockedSync.deleteCloudBackup).not.toHaveBeenCalled();
  });

  it('says so once deleted, forgets the last backup time and stays signed in', async () => {
    await askToDelete();
    await confirmDelete();

    expect(mockedSync.deleteCloudBackup).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Cloud backup deleted. Your data on this phone is untouched.')).toBeTruthy();
    expect(screen.getByText('Signed in. Nothing backed up yet.')).toBeTruthy();
    expect(screen.getByLabelText('Back up now')).toBeTruthy();
  });

  it.each([
    ['a network failure', new CloudError('network', 'Could not reach the backup service.')],
    ['an unexpected error', new TypeError('boom')],
  ])('says the backup is still there after %s', async (_name, error) => {
    mockedSync.deleteCloudBackup.mockRejectedValue(error);
    await askToDelete();
    await confirmDelete();

    expect(screen.getByText(FAILED)).toBeTruthy();
    expect(screen.queryByText('Signed in. Nothing backed up yet.')).toBeNull();
  });

  it('says it is deleting, on screen and to VoiceOver, while it works', async () => {
    mockedSync.deleteCloudBackup.mockReturnValue(new Promise(() => {}));
    await askToDelete();
    // Not returned to act: the delete never finishes.
    await act(async () => {
      void confirmation().buttons.find((b) => b.text === 'Delete backup')!.onPress!();
    });

    expect(screen.getByLabelText('Deleting…')).toBeTruthy();
    expect(screen.getByText('Deleting…')).toBeTruthy();
    expect(screen.getByLabelText('Back up now')).toBeTruthy();
  });

  it('offers a new sign-in when the service rejects this one', async () => {
    mockedSync.deleteCloudBackup.mockRejectedValue(new CloudError('unauthenticated', 'no'));
    await askToDelete();
    await confirmDelete();

    expect(screen.getByText(FAILED)).toBeTruthy();
    expect(screen.getByLabelText('Sign in again')).toBeTruthy();
    expect(screen.queryByLabelText('Delete cloud backup')).toBeNull();
  });

  it('says nothing when the Apple sheet is dismissed', async () => {
    mockedSync.deleteCloudBackup.mockRejectedValue(Object.assign(new Error('x'), { code: 'ERR_REQUEST_CANCELED' }));
    await askToDelete();
    await confirmDelete();

    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it('cannot be pressed while the screen asks the card to stand still', async () => {
    mockedAuth.signedInUid.mockResolvedValue('uid-1');
    await render(<CloudBackupCard onRestored={() => {}} disabled />);

    await fireEvent.press(await screen.findByLabelText('Delete cloud backup'));

    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
