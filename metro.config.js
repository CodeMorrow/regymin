const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// expo-sqlite's web implementation (wa-sqlite) ships a .wasm asset that Metro
// doesn't resolve as a module by default.
config.resolver.assetExts.push('wasm');

module.exports = config;
