import { z } from 'zod';
import type { Fetcher } from '../feeds/capture.ts';
import { readBodyCapped } from '../feeds/read-capped.ts';

// Expo push service over plain fetch (founder decision 2026-11-25: no expo-server-sdk).
// Fields and limits checked against https://docs.expo.dev/push-notifications/sending-notifications/
// on 2026-11-25 (DECISIONS.md). Expo's error `message` strings can contain the push token,
// so only the error *code* is ever returned to callers (and so to logs, §10.4).

export const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
export const MAX_MESSAGES_PER_SEND = 100;
export const MAX_IDS_PER_RECEIPTS = 1000;
const TIMEOUT_MS = 10_000;
/** The largest answer, 1,000 receipts with an error each, is under 500 kB (security review F11). */
const MAX_BODY_BYTES = 1024 * 1024;

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** Seconds Expo and the platforms keep trying; Expo's default is four weeks. */
  ttl?: number;
  priority?: 'default' | 'normal' | 'high';
  /** iOS only. */
  sound?: 'default';
  /** Android only: the channel must already exist on the phone or nothing is shown. */
  channelId?: string;
  /** iOS only. */
  interruptionLevel?: 'active' | 'passive' | 'time-sensitive';
  /** Coalesces in-transit messages; on iOS it also replaces a displayed one. */
  collapseId?: string;
  /** Android only: replaces a displayed notification with the same tag. */
  tag?: string;
  /** A notification category the app registered; it adds that category's action buttons. */
  categoryId?: string;
}

/** A ticket for one message. `error` is Expo's code (e.g. DeviceNotRegistered) or ours. */
export type PushTicket = { status: 'ok'; id: string } | { status: 'error'; error: string };
export type PushReceipt = { status: 'ok' } | { status: 'error'; error: string };

/** Our codes for a whole request that failed, used as the per-message error. */
export type RequestFailure = 'timeout' | 'network' | `http_${string}` | 'bad_response';

export class ExpoRequestError extends Error {
  readonly code: RequestFailure;
  constructor(code: RequestFailure) {
    super(`Expo push request failed: ${code}`);
    this.name = 'ExpoRequestError';
    this.code = code;
  }
}

const ErrorDetails = z.looseObject({ error: z.string().optional() }).optional();
const Ticket = z.discriminatedUnion('status', [
  z.looseObject({ status: z.literal('ok'), id: z.string().min(1) }),
  z.looseObject({ status: z.literal('error'), details: ErrorDetails }),
]);
const SendResponse = z.looseObject({ data: z.array(Ticket) });
const Receipt = z.discriminatedUnion('status', [
  z.looseObject({ status: z.literal('ok') }),
  z.looseObject({ status: z.literal('error'), details: ErrorDetails }),
]);
const ReceiptsResponse = z.looseObject({ data: z.record(z.string(), Receipt) });

/** Expo leaves `details.error` out for some errors; keep the gap visible rather than guess. */
const code = (details: z.infer<typeof ErrorDetails>): string => details?.error ?? 'unknown';

export interface ExpoPushClient {
  /**
   * One ticket per message, in order. Messages go in batches of 100; a batch whose request
   * fails gets an error ticket per message with our failure code, and later batches still go.
   * Never throws for a failed request.
   */
  send(messages: readonly ExpoMessage[]): Promise<PushTicket[]>;
  /** Receipts by ticket id (Expo omits ids it has no receipt for). Throws ExpoRequestError. */
  getReceipts(ids: readonly string[]): Promise<Map<string, PushReceipt>>;
}

export function createExpoPush(deps: {
  fetcher: Fetcher;
  /** Expo "enhanced push security" token; sent as a bearer token when set (§10.4). */
  accessToken?: string | undefined;
  timeoutMs?: number;
}): ExpoPushClient {
  const post = async (url: string, payload: unknown): Promise<unknown> => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (deps.accessToken !== undefined) headers.Authorization = `Bearer ${deps.accessToken}`;
    let res: Response;
    try {
      res = await deps.fetcher(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
      });
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'TimeoutError';
      throw new ExpoRequestError(timedOut ? 'timeout' : 'network');
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new ExpoRequestError(`http_${String(res.status)}`);
    }
    try {
      return JSON.parse(new TextDecoder().decode(await readBodyCapped(res, MAX_BODY_BYTES)));
    } catch {
      throw new ExpoRequestError('bad_response');
    }
  };

  return {
    async send(messages) {
      const tickets: PushTicket[] = [];
      for (let i = 0; i < messages.length; i += MAX_MESSAGES_PER_SEND) {
        const batch = messages.slice(i, i + MAX_MESSAGES_PER_SEND);
        tickets.push(...(await sendBatch(batch)));
      }
      return tickets;
    },
    async getReceipts(ids) {
      const receipts = new Map<string, PushReceipt>();
      for (let i = 0; i < ids.length; i += MAX_IDS_PER_RECEIPTS) {
        const parsed = ReceiptsResponse.safeParse(
          await post(EXPO_RECEIPTS_URL, { ids: ids.slice(i, i + MAX_IDS_PER_RECEIPTS) }),
        );
        if (!parsed.success) throw new ExpoRequestError('bad_response');
        for (const [id, r] of Object.entries(parsed.data.data)) {
          receipts.set(
            id,
            r.status === 'ok' ? { status: 'ok' } : { status: 'error', error: code(r.details) },
          );
        }
      }
      return receipts;
    },
  };

  async function sendBatch(batch: readonly ExpoMessage[]): Promise<PushTicket[]> {
    const failAll = (error: string): PushTicket[] => batch.map(() => ({ status: 'error', error }));
    let body: unknown;
    try {
      body = await post(EXPO_SEND_URL, batch);
    } catch (err) {
      if (err instanceof ExpoRequestError) return failAll(err.code);
      throw err;
    }
    const parsed = SendResponse.safeParse(body);
    // Tickets are matched to messages by position, so a count mismatch makes them all unusable.
    if (!parsed.success || parsed.data.data.length !== batch.length) return failAll('bad_response');
    return parsed.data.data.map((t) =>
      t.status === 'ok' ? { status: 'ok', id: t.id } : { status: 'error', error: code(t.details) },
    );
  }
}
