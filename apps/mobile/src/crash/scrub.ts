import type { ErrorEvent } from '@sentry/react-native';

// What a crash report may contain (CLAUDE.md §9 "Crash reports", §10.2: nothing sensitive in
// crash reports). An allowlist, not a blocklist: a report is rebuilt from the fields named here,
// so anything a later Sentry version adds stays out until someone adds it on purpose.

export const MAX_MESSAGE = 300;
const REMOVED = '[removed]';

/**
 * Error messages should hold no student data (§8), but a library's might. Order matters: URLs
 * go before the shorter patterns that match parts of them.
 */
const PATTERNS: readonly RegExp[] = [
  /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, // URLs (paths and queries hold ids)
  /\bExpo(?:nent)?PushToken\[[^\]]*\]/g, // both forms the API accepts
  /[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/gi, // email addresses
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, // plan, item and device ids
  /-?\b\d{1,3}\.\d{3,}\b/g, // coordinates
  /(?=[\w+/-]*\d)[\w+/-]{24,}={0,2}/g, // secrets and tokens: long runs with a digit
];

export function redact(message: string): string {
  const clean = PATTERNS.reduce((text, p) => text.replace(p, REMOVED), message);
  return clean.length > MAX_MESSAGE ? `${clean.slice(0, MAX_MESSAGE)}…` : clean;
}

const CONTEXT_FIELDS = {
  app: ['app_version', 'app_build'],
  os: ['name', 'version'],
  device: ['family', 'model', 'manufacturer', 'brand', 'arch', 'simulator'],
} as const;

/** Where in the code it happened; never `vars`, which holds local values. */
const FRAME_FIELDS = [
  'filename',
  'abs_path',
  'module',
  'function',
  'lineno',
  'colno',
  'in_app',
  'platform',
  'instruction_addr',
  'addr_mode',
  'debug_id',
] as const;

function pick(from: Record<string, unknown> | undefined, keys: readonly string[]) {
  return Object.fromEntries(
    keys.flatMap((k) => (from?.[k] === undefined ? [] : [[k, from[k]] as const])),
  );
}

type Exception = NonNullable<NonNullable<ErrorEvent['exception']>['values']>[number];

function exception(e: Exception): Exception {
  return {
    ...(e.type === undefined ? {} : { type: e.type }),
    ...(e.value === undefined ? {} : { value: redact(e.value) }),
    ...(e.mechanism === undefined
      ? {}
      : {
          mechanism: {
            type: e.mechanism.type,
            ...(e.mechanism.handled === undefined ? {} : { handled: e.mechanism.handled }),
          },
        }),
    ...(e.stacktrace?.frames === undefined
      ? {}
      : {
          stacktrace: { frames: e.stacktrace.frames.map((f) => pick({ ...f }, FRAME_FIELDS)) },
        }),
  };
}

/** The event to send: where the app failed and on what kind of phone, and nothing else. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const kept: ErrorEvent = { type: undefined };
  if (event.event_id !== undefined) kept.event_id = event.event_id;
  if (event.timestamp !== undefined) kept.timestamp = event.timestamp;
  if (event.platform !== undefined) kept.platform = event.platform;
  if (event.level !== undefined) kept.level = event.level;
  if (event.release !== undefined) kept.release = event.release;
  if (event.dist !== undefined) kept.dist = event.dist;
  if (event.environment !== undefined) kept.environment = event.environment;
  if (event.sdk !== undefined) kept.sdk = event.sdk;
  // Bundle ids Sentry matches to our uploaded source maps.
  if (event.debug_meta !== undefined) kept.debug_meta = event.debug_meta;
  if (event.message !== undefined) kept.message = redact(event.message);
  if (event.exception?.values !== undefined)
    kept.exception = { values: event.exception.values.map(exception) };
  kept.contexts = {
    app: pick(event.contexts?.app, CONTEXT_FIELDS.app),
    os: pick(event.contexts?.os, CONTEXT_FIELDS.os),
    device: pick(event.contexts?.device, CONTEXT_FIELDS.device),
  };
  return kept;
}
