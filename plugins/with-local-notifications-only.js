const { withEntitlementsPlist } = require('expo/config-plugins');

/**
 * Removes the push-notification entitlement that expo-notifications adds by itself.
 *
 * The app schedules local notifications only -- an evening "log today" and a Monday "your
 * week is ready" -- and never registers for remote push. But expo-notifications ships an
 * autolinked config plugin that sets `aps-environment` unconditionally, and it does so even
 * when the package is not listed in `plugins`, so removing it from there changes nothing.
 *
 * The consequence is not cosmetic. The entitlement makes Xcode demand a provisioning
 * profile carrying the Push Notifications capability, and a build against a profile without
 * it fails outright:
 *
 *   Provisioning profile "..." doesn't include the aps-environment entitlement.
 *
 * The alternative fix is to add push capability to the App ID and regenerate the profile,
 * which would mean claiming a capability the app does not use in order to ship a feature
 * that does not need it. Stripping the entitlement is the honest direction.
 *
 * Listed last in app.json so this runs after the autolinked plugin has added the key.
 */
module.exports = function withLocalNotificationsOnly(config) {
  return withEntitlementsPlist(config, (config) => {
    delete config.modResults['aps-environment'];
    return config;
  });
};
