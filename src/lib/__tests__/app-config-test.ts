import { execFileSync } from 'child_process';
import config from '../../../app.json';
import eas from '../../../eas.json';

/**
 * Guards on the native config that only fail at build time otherwise.
 *
 * A wrong entitlement does not break a test, a typecheck or a bundle — it fails inside
 * Xcode, ten minutes into a build, against a monthly quota.
 */
describe('iOS entitlements', () => {
  const plugins = config.expo.plugins as (string | unknown[])[];
  const names = plugins.map((p) => (Array.isArray(p) ? String(p[0]) : String(p)));

  it('strips the push entitlement expo-notifications adds by itself', () => {
    // The app only schedules local notifications. expo-notifications autolinks a plugin
    // that sets `aps-environment` regardless, and a profile without the Push Notifications
    // capability then fails the build outright.
    expect(names).toContain('./plugins/with-local-notifications-only');
  });

  it('strips it last, after the plugin that adds it has run', () => {
    // Order is the whole mechanism: registered earlier, it would delete a key that has not
    // been written yet and the entitlement would survive.
    expect(names[names.length - 1]).toBe('./plugins/with-local-notifications-only');
  });

  it('does not list expo-notifications as an explicit plugin', () => {
    // Listing it adds nothing here -- it autolinks either way -- and would only make the
    // push entitlement look intentional.
    expect(names).not.toContain('expo-notifications');
  });
});

describe('Health write access', () => {
  it('ships the usage description: asking to write without one is an immediate crash', () => {
    const plugins = config.expo.plugins as (string | [string, Record<string, unknown>])[];
    const health = plugins.find((p) => Array.isArray(p) && p[0] === '@kingstinct/react-native-healthkit');
    const description = (health as [string, Record<string, unknown>])[1].NSHealthUpdateUsageDescription;
    expect(typeof description).toBe('string');
    expect(description).toContain('water');
  });
});

describe('the developer fault menu', () => {
  // The menu lets a build be told to fail. It belongs in the build you test on your own
  // phone and nowhere near the one you would ship, and the only thing deciding that is this
  // file -- so a test reads it.
  const profiles = eas.build as Record<string, { env?: Record<string, string> }>;

  it('is switched on for the preview build you install on your own phone', () => {
    expect(profiles.preview.env?.EXPO_PUBLIC_FAULT_MENU).toBe('1');
  });

  it('is switched off by name for production, which beats anything a .env file says', () => {
    // Expo never lets a .env file overwrite a variable the build already has.
    expect(profiles.production.env?.EXPO_PUBLIC_FAULT_MENU).toBe('0');
  });

  it.each(['.env', '.env.production', '.env.local', '.env.production.local'])('keeps %s out of git, and so out of an EAS upload', (file) => {
    // Throws when git would not ignore the file.
    expect(() => execFileSync('git', ['check-ignore', '--no-index', '-q', file])).not.toThrow();
  });

  it('is not switched on for every profile at once', () => {
    // A top-level env would reach production too.
    expect((eas as { build: { env?: unknown } }).build.env).toBeUndefined();
  });

  it('is not baked into the app config, where every build would inherit it', () => {
    const extra = config.expo.extra as Record<string, unknown>;
    expect(JSON.stringify(extra)).not.toContain('FAULT_MENU');
    expect(JSON.stringify(config)).not.toContain('FAULT_MENU');
  });
});

describe('over-the-air updates', () => {
  const profiles = eas.build as Record<string, { channel?: string; environment?: string }>;

  it('ties an update to builds with the same native code', () => {
    // Anything looser can send JavaScript to a build missing the native module it calls.
    expect(config.expo).toHaveProperty('runtimeVersion', { policy: 'fingerprint' });
    expect(config.expo).toHaveProperty('updates.url', `https://u.expo.dev/${config.expo.extra.eas.projectId}`);
    // A platform value silently wins over the policy above.
    expect(config.expo.ios).not.toHaveProperty('runtimeVersion');
  });

  it.each(['preview', 'production'])('gives the %s build its own channel and variables', (name) => {
    // `eas update` does not read a profile's `env`; it reads the server environment named.
    expect(profiles[name]).toMatchObject({ channel: name, environment: name });
  });
});
