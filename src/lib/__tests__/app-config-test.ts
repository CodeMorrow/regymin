import config from '../../../app.json';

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
