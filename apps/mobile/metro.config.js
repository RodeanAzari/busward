// Expo's default Metro config plus Sentry's, which gives each release bundle the id that matches
// its uploaded source map (readable stack traces).
/* global require, module, __dirname */
// Metro loads this file as CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

module.exports = getSentryExpoConfig(__dirname);
