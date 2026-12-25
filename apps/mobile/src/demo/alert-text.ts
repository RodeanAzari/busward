import type { DemoMessage } from '@busward/shared';
import { formatClock, torontoSecsOfDay } from '../today/time';

// The demo's test alert (§12.1 "send test alert now"). It is the push the server really sent
// during the recording (`DemoMessage`), word for word, with only its clock times moved.
//
// Why this is truthful: "Send test alert now" first moves the demo clock so the recorded
// message's moment is now (demo-mode.ts `jumpTo`). Then everything relative in the text ("Leave
// in 10 min", "in 5 min", "4 min late") is already true as recorded, and only the clock times
// ("8:49", "backup 8:58") need moving, by the same shift as every instant on the screens. No
// copy of the server's wording or rules lives here (apps/server/src/engine/alert-text.ts), so the
// two cannot drift: with no shift, the text is the recorded text exactly (tested).

/** The server's clock time: 12-hour "8:49" with no a.m./p.m. (alert-text.ts `clockTime`). */
const CLOCK = /\b(1[0-2]|[1-9]):([0-5]\d)\b/g;
const HALF_DAY_MIN = 12 * 60;

/** The alert the demo sends: the recorded "leave now", else the recorded heads-up. */
export function demoAlertMessage(messages: readonly DemoMessage[]): DemoMessage | null {
  return (
    messages.find((m) => m.kind === 'leave_now') ??
    messages.find((m) => m.kind === 'heads_up') ??
    null
  );
}

/**
 * Move each clock time in `text` by `shiftMs`. A 12-hour time has no a.m./p.m., so it is read
 * as the first instant at or after the message's own time with that Toronto clock (server alerts
 * are about the next hour or so), then shifted and written back the same way. Reading it 12 h
 * later would print the same 12-hour time, so no a.m./p.m. guess can change the text.
 */
export function retimeClocks(text: string, atIso: string, shiftMs: number): string {
  const at = Date.parse(atIso);
  const atMinute = at - (((at % 60_000) + 60_000) % 60_000);
  const atClock = Math.floor(torontoSecsOfDay(at) / 60) % HALF_DAY_MIN;
  return text.replace(CLOCK, (_match, h: string, m: string) => {
    const clock = (Number(h) % 12) * 60 + Number(m);
    const diff = (((clock - atClock) % HALF_DAY_MIN) + HALF_DAY_MIN) % HALF_DAY_MIN;
    return formatClock(atMinute + diff * 60_000 + shiftMs);
  });
}

export interface AlertText {
  title: string;
  body: string;
}

export function demoAlertText(message: DemoMessage, shiftMs: number): AlertText {
  return {
    title: retimeClocks(message.title, message.at, shiftMs),
    body: retimeClocks(message.body, message.at, shiftMs),
  };
}
