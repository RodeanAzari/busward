// Imported by index.ts before the app loads, so a crash while loading is reported too. Release
// builds only: in development the SDK is in the bundle but never loaded or started.
if (!__DEV__) {
  // A static import would load the SDK in development too.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require('./sentry') as typeof import('./sentry')).startCrashReporting();
}
