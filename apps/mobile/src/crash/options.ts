import type { ReactNativeOptions } from '@sentry/react-native';
import { scrubEvent } from './scrub';

// How crash reporting is set up (founder decision 2026-12-23: Sentry). Crash details only: no
// analytics, sessions, performance traces, screen recordings, screenshots or activity trail.
// Tested; sentry.ts only passes these to the SDK.

/**
 * Sentry's options, or null when this build does not report: development, or no DSN set at
 * build time (SENTRY_DSN, app.config.ts).
 */
export function crashOptions(build: {
  dsn: string | undefined;
  dev: boolean;
}): ReactNativeOptions | null {
  if (build.dev || build.dsn === undefined) return null;
  return {
    dsn: build.dsn,
    // No IP address, cookies or user details added by the SDK.
    sendDefaultPii: false,
    // The trail of taps, requests and logs before a crash can hold class names and ids. Zero also
    // reaches the native SDKs, whose reports do not pass through beforeSend.
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend: (event) => scrubEvent(event),
    // A session per app open is usage analytics, which we do not collect.
    enableAutoSessionTracking: false,
    sendClientReports: false,
    enableAutoPerformanceTracing: false,
    enableUserInteractionTracing: false,
    enableCaptureFailedRequests: false,
    enableLogs: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
  };
}
