import {
  AlertsResponse,
  CreateDeviceRequest,
  DeparturesResponse,
  MissedResponse,
  CreateDeviceResponse,
  Places,
  PushTokenRequest,
  ScheduleItem,
  ScheduleItemInput,
  ScheduleItemsResponse,
  SettingsResponse,
  SettingsUpdate,
  SkipPlanResponse,
  StopsResponse,
  TodayResponse,
} from '@bustle/shared';
import type { z } from 'zod';
import {
  expectJson,
  expectSuccess,
  parseBody,
  segment,
  send,
  type FetchFn,
  type RawResponse,
  type SendOptions,
} from './http';
import type { SecretStore } from './secret-store';
import { ApiClientError } from './errors';

/** The stop list can be large; give it longer than the default. */
const STOPS_TIMEOUT_MS = 30_000;

export interface ApiClientOptions {
  /** From app config; undefined makes every call fail with `not_configured`. */
  baseUrl: string | undefined;
  fetch: FetchFn;
  secretStore: SecretStore;
  /** Sent when this install registers as a device (POST /v1/devices). */
  device: CreateDeviceRequest;
  timeoutMs?: number;
  /**
   * Called after the server rejected the stored secret and a new device was registered in its
   * place. The server-side data (home stops, schedule) went with the old device, so the app
   * should drop its cached copies and send the student back through setup.
   */
  onDeviceReplaced?: () => void;
}

export interface CallOptions {
  signal?: AbortSignal | undefined;
}

export interface ApiClient {
  putPushToken(body: PushTokenRequest, options?: CallOptions): Promise<void>;
  getPlaces(options?: CallOptions): Promise<Places>;
  putPlaces(body: z.input<typeof Places>, options?: CallOptions): Promise<Places>;
  getScheduleItems(options?: CallOptions): Promise<ScheduleItemsResponse>;
  createScheduleItem(body: ScheduleItemInput, options?: CallOptions): Promise<ScheduleItem>;
  updateScheduleItem(
    id: string,
    body: ScheduleItemInput,
    options?: CallOptions,
  ): Promise<ScheduleItem>;
  deleteScheduleItem(id: string, options?: CallOptions): Promise<void>;
  getSettings(options?: CallOptions): Promise<SettingsResponse>;
  putSettings(body: SettingsUpdate, options?: CallOptions): Promise<SettingsResponse>;
  getStops(options?: CallOptions): Promise<StopsResponse>;
  // ---- M7 Today (src/api/today.ts has the hooks).
  getToday(options?: CallOptions): Promise<TodayResponse>;
  /** Next departures at one stop, live where available. */
  getDepartures(stopId: string, options?: CallOptions): Promise<DeparturesResponse>;
  /** Current LTC alerts on these route ids (1–20). */
  getAlerts(routeIds: readonly string[], options?: CallOptions): Promise<AlertsResponse>;
  /** "I missed it" (CLAUDE.md §5.3). */
  reportMissed(planId: string, options?: CallOptions): Promise<MissedResponse>;
  skipPlan(planId: string, options?: CallOptions): Promise<SkipPlanResponse>;
  // ---- End of M7 Today.
  /**
   * DELETE /v1/devices/me, then forget the secret. A device the server no longer knows (401)
   * counts as deleted. Without a stored secret nothing is sent. If the server cannot be reached
   * the secret is kept and the error thrown, so the student can try again.
   */
  deleteDevice(options?: CallOptions): Promise<void>;
  /**
   * Any other API call, with the same device auth and one re-register on 401 as the methods
   * above. Typed wrappers for it live in their own modules (src/api/schedule.ts, stops.ts,
   * settings-api.ts), so screens built in parallel do not all edit this file.
   */
  request(request: AuthedRequest): Promise<RawResponse>;
}

export type AuthedRequest = Omit<SendOptions, 'secret' | 'signal'> & CallOptions;

export function createApiClient(options: ApiClientOptions): ApiClient {
  const { baseUrl, fetch: fetchFn, secretStore } = options;
  const timeout = options.timeoutMs;
  const withTimeout = (o: SendOptions): SendOptions =>
    o.timeoutMs === undefined && timeout !== undefined ? { ...o, timeoutMs: timeout } : o;

  // The secret in use, shared by concurrent calls so a burst of first requests registers one
  // device, not one each. Reset after a failure so the next call tries again.
  let current: Promise<string> | null = null;

  function track(promise: Promise<string>): Promise<string> {
    current = promise;
    promise.catch(() => {
      if (current === promise) current = null;
    });
    return promise;
  }

  async function register(): Promise<string> {
    const raw = await send(
      fetchFn,
      baseUrl,
      withTimeout({
        method: 'POST',
        path: '/v1/devices',
        body: parseBody(CreateDeviceRequest, options.device),
      }),
    );
    const { secret } = expectJson(raw, CreateDeviceResponse);
    await secretStore.set(secret);
    return secret;
  }

  function secret(): Promise<string> {
    return current ?? track(secretStore.get().then((s) => s ?? register()));
  }

  /**
   * Send with the device secret. On a 401 the secret is cleared and a new device registered,
   * then the request is sent once more; a second 401 is thrown, never retried again.
   */
  async function authed(request: AuthedRequest): Promise<RawResponse> {
    const { signal, ...rest } = request;
    const used = secret();
    const first = await send(
      fetchFn,
      baseUrl,
      withTimeout({ ...rest, signal, secret: await used }),
    );
    if (first.status !== 401) return first;

    // Only the first call to see this secret rejected replaces it; the others wait for that.
    if (current === used) {
      void track(
        (async () => {
          await secretStore.clear();
          const fresh = await register();
          options.onDeviceReplaced?.();
          return fresh;
        })(),
      );
    }
    return send(fetchFn, baseUrl, withTimeout({ ...rest, signal, secret: await secret() }));
  }

  return {
    async putPushToken(body, o) {
      const parsed = parseBody(PushTokenRequest, body);
      expectSuccess(
        await authed({ method: 'PUT', path: '/v1/devices/me/push-token', body: parsed, ...o }),
      );
    },
    async getPlaces(o) {
      return expectJson(await authed({ method: 'GET', path: '/v1/places', ...o }), Places);
    },
    async putPlaces(body, o) {
      const parsed = parseBody(Places, body);
      return expectJson(
        await authed({ method: 'PUT', path: '/v1/places', body: parsed, ...o }),
        Places,
      );
    },
    async getScheduleItems(o) {
      return expectJson(
        await authed({ method: 'GET', path: '/v1/schedule-items', ...o }),
        ScheduleItemsResponse,
      );
    },
    async createScheduleItem(body, o) {
      const parsed = parseBody(ScheduleItemInput, body);
      return expectJson(
        await authed({ method: 'POST', path: '/v1/schedule-items', body: parsed, ...o }),
        ScheduleItem,
      );
    },
    async updateScheduleItem(id, body, o) {
      const parsed = parseBody(ScheduleItemInput, body);
      const path = `/v1/schedule-items/${segment(id)}`;
      return expectJson(await authed({ method: 'PUT', path, body: parsed, ...o }), ScheduleItem);
    },
    async deleteScheduleItem(id, o) {
      const path = `/v1/schedule-items/${segment(id)}`;
      expectSuccess(await authed({ method: 'DELETE', path, ...o }));
    },
    async getSettings(o) {
      return expectJson(
        await authed({ method: 'GET', path: '/v1/settings', ...o }),
        SettingsResponse,
      );
    },
    async putSettings(body, o) {
      const parsed = parseBody(SettingsUpdate, body);
      return expectJson(
        await authed({ method: 'PUT', path: '/v1/settings', body: parsed, ...o }),
        SettingsResponse,
      );
    },
    async getStops(o) {
      return expectJson(
        await authed({ method: 'GET', path: '/v1/stops', timeoutMs: STOPS_TIMEOUT_MS, ...o }),
        StopsResponse,
      );
    },
    async getToday(o) {
      return expectJson(await authed({ method: 'GET', path: '/v1/today', ...o }), TodayResponse);
    },
    async getDepartures(stopId, o) {
      const path = `/v1/departures?stop_id=${segment(stopId)}`;
      return expectJson(await authed({ method: 'GET', path, ...o }), DeparturesResponse);
    },
    async getAlerts(routeIds, o) {
      if (routeIds.length === 0 || routeIds.length > 20) {
        throw new ApiClientError('invalid_request', 'invalid_request', 'Ask for 1 to 20 routes');
      }
      const path = `/v1/alerts?routes=${routeIds.map(segment).join(',')}`;
      return expectJson(await authed({ method: 'GET', path, ...o }), AlertsResponse);
    },
    async reportMissed(planId, o) {
      const path = `/v1/plans/${segment(planId)}/missed`;
      return expectJson(await authed({ method: 'POST', path, ...o }), MissedResponse);
    },
    async skipPlan(planId, o) {
      const path = `/v1/plans/${segment(planId)}/skip`;
      return expectJson(await authed({ method: 'POST', path, ...o }), SkipPlanResponse);
    },
    async deleteDevice(o) {
      // Wait for a registration in flight, so its device is the one deleted.
      const stored = current === null ? await secretStore.get() : await current.catch(() => null);
      if (stored !== null) {
        const raw = await send(
          fetchFn,
          baseUrl,
          withTimeout({
            method: 'DELETE',
            path: '/v1/devices/me',
            secret: stored,
            signal: o?.signal,
          }),
        );
        if (raw.status !== 401) expectSuccess(raw);
      }
      current = null;
      await secretStore.clear();
    },
    request: authed,
  };
}
