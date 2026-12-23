// Imported by index.ts before the app loads, so a crash while loading is reported too. Release
// builds only: Metro drops this branch, and the Sentry SDK with it, from development bundles.
if (!__DEV__) {
  // A static import would load the SDK in development as well.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require('./sentry') as typeof import('./sentry')).startCrashReporting();
}
