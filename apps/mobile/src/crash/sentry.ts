import * as Sentry from '@sentry/react-native';
import { appConfig } from '../config';
import { crashOptions } from './options';

/** Start crash reporting if this build has it. Called once, before the app loads (start.ts). */
export function startCrashReporting(): void {
  const options = crashOptions({ dsn: appConfig.sentryDsn, dev: __DEV__ });
  if (options !== null) Sentry.init(options);
}
