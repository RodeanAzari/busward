import type { ErrorEvent } from '@sentry/react-native';
import { describe, expect, it } from 'vitest';
import { crashOptions } from './options';
import { MAX_MESSAGE, redact, scrubEvent } from './scrub';

const DSN = 'https://abc123@o1.ingest.de.sentry.io/42';
const PLAN_ID = '3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5b';

describe('crashOptions', () => {
  it('reports nothing in development or without a DSN', () => {
    expect(crashOptions({ dsn: DSN, dev: true })).toBeNull();
    expect(crashOptions({ dsn: undefined, dev: false })).toBeNull();
  });

  it('sends crashes only: no activity trail, sessions, traces or pictures (§9)', () => {
    const o = crashOptions({ dsn: DSN, dev: false });
    expect(o).toMatchObject({
      dsn: DSN,
      sendDefaultPii: false,
      maxBreadcrumbs: 0, // the only one of these limits native crash reports see too
      enableAutoSessionTracking: false,
      sendClientReports: false,
      enableCaptureFailedRequests: false,
      enableLogs: false,
      attachScreenshot: false,
      attachViewHierarchy: false,
    });
    expect(o?.beforeBreadcrumb?.({ message: 'tapped CALC 1000A' })).toBeNull();
    // Tracing and replay switch on when these keys are present at all.
    for (const key of ['tracesSampleRate', 'replaysSessionSampleRate', 'replaysOnErrorSampleRate'])
      expect(o).not.toHaveProperty(key);
  });

  it('passes every event through the scrubber', async () => {
    const o = crashOptions({ dsn: DSN, dev: false });
    const sent = await o?.beforeSend?.({ type: undefined, user: { id: 'device-1' } }, {});
    expect(sent).not.toHaveProperty('user');
  });
});

describe('scrubEvent', () => {
  // Everything the SDK can attach, with student data in each place it could end up.
  const secret = 'SECRET-CALC-1000A';
  const event: ErrorEvent = {
    type: undefined,
    event_id: 'e1',
    timestamp: 1,
    platform: 'javascript',
    level: 'fatal',
    release: 'busward@0.1.0',
    dist: '7',
    environment: 'production',
    message: `failed for ${PLAN_ID}`,
    user: { id: secret, ip_address: '1.2.3.4' },
    request: { url: `https://bustle-api.fly.dev/v1/plans/${PLAN_ID}`, headers: { a: secret } },
    server_name: secret,
    transaction: secret,
    tags: { t: secret },
    extra: { e: secret },
    breadcrumbs: [{ message: secret }],
    modules: { m: secret },
    contexts: {
      app: { app_version: '0.1.0', app_build: '7', device_app_hash: secret, app_name: secret },
      os: { name: 'Android', version: '16', kernel_version: secret },
      device: { model: 'Pixel 9', family: 'Pixel', arch: 'arm64', name: secret, id: secret },
      culture: { timezone: secret },
      expo_constants: { session_id: secret },
    },
    exception: {
      values: [
        {
          type: 'TypeError',
          value: `undefined is not a function at ${PLAN_ID}`,
          mechanism: { type: 'onerror', handled: false, data: { d: secret } },
          stacktrace: {
            frames: [{ filename: 'app:///index.bundle', lineno: 3, colno: 9, vars: { v: secret } }],
          },
        },
      ],
    },
  };

  it('keeps what is needed to find the bug', () => {
    expect(scrubEvent(event)).toEqual({
      type: undefined,
      event_id: 'e1',
      timestamp: 1,
      platform: 'javascript',
      level: 'fatal',
      release: 'busward@0.1.0',
      dist: '7',
      environment: 'production',
      message: 'failed for [removed]',
      contexts: {
        app: { app_version: '0.1.0', app_build: '7' },
        os: { name: 'Android', version: '16' },
        device: { model: 'Pixel 9', family: 'Pixel', arch: 'arm64' },
      },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'undefined is not a function at [removed]',
            mechanism: { type: 'onerror', handled: false },
            stacktrace: { frames: [{ filename: 'app:///index.bundle', lineno: 3, colno: 9 }] },
          },
        ],
      },
    });
  });

  it('drops student data wherever the SDK could put it', () => {
    const sent = JSON.stringify(scrubEvent(event));
    expect(sent).not.toContain(secret);
    expect(sent).not.toContain('1.2.3.4');
    expect(sent).not.toContain(PLAN_ID);
  });

  it('drops a field it does not know, such as one a later SDK adds', () => {
    const later = { ...event, something_new: secret } as ErrorEvent;
    expect(JSON.stringify(scrubEvent(later))).not.toContain(secret);
  });
});

describe('redact', () => {
  it.each([
    ['a URL with ids', `GET https://bustle-api.fly.dev/v1/plans/${PLAN_ID}?a=1 failed`],
    ['an id', `plan ${PLAN_ID} missing`],
    ['an email address', 'mail student.name@uwo.ca failed'],
    ['coordinates', 'at 43.00961, -81.27374 now'],
    ['a push token', 'token ExponentPushToken[abcDEF123] bad'],
    ['a push token in the short format', 'token ExpoPushToken[abcDEF123] bad'],
    ['a device secret', 'secret q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA= bad'],
  ])('removes %s', (_what, text) => {
    const out = redact(text);
    expect(out).toContain('[removed]');
    for (const part of [PLAN_ID, 'uwo.ca', '43.009', '81.273', 'abcDEF', 'q83vEj'])
      expect(out).not.toContain(part);
  });

  it('leaves an ordinary error message readable', () => {
    const text = "Cannot read property 'leave_at' of undefined (HTTP 503, attempt 2.5)";
    expect(redact(text)).toBe(text);
  });

  it('cuts a very long message', () => {
    expect(redact('no '.repeat(5000))).toHaveLength(MAX_MESSAGE + 1);
  });
});
