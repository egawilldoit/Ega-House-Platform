// Expo default monorepo config. Package exports stay enabled so
// @ega/api-client/* and @ega/contracts/* .ts exports resolve directly.
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

config.resolver.unstable_enablePackageExports = true;

module.exports = config;
