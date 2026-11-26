import { strings } from '../strings';
import { fill } from '../strings/format';
import type { Colours } from '../theme/tokens';

// DESIGN.md "Pill / tag": pink for context, lilac for neutral, outline green for live status.
// `selected` is the accent "Selected" pill on 02-home-stop. `warn` and `muted` are the outline
// styles for late and scheduled-only status: the colour table gives `warn` to late status, and
// `muted` text on a `control` border keeps "Scheduled" visibly quieter than "Live".

export type PillTone = 'context' | 'neutral' | 'selected' | 'good' | 'warn' | 'muted';

type ColourName = keyof Colours;

export type PillAppearance = {
  readonly background: ColourName | null;
  readonly border: ColourName | null;
  readonly textColour: ColourName;
};

export function pillAppearance(tone: PillTone): PillAppearance {
  switch (tone) {
    case 'context':
      return { background: 'tagBg', border: null, textColour: 'tagInk' };
    case 'neutral':
      return { background: 'chipBg', border: null, textColour: 'chipInk' };
    case 'selected':
      return { background: 'accent', border: null, textColour: 'onAccent' };
    case 'good':
      return { background: null, border: 'good', textColour: 'good' };
    case 'warn':
      return { background: null, border: 'warn', textColour: 'warn' };
    case 'muted':
      return { background: null, border: 'control', textColour: 'muted' };
  }
}

/**
 * Where a departure time comes from. `delayMinutes` is the live prediction minus the schedule:
 * positive is late, negative is early. CLAUDE.md §5.5: never present a scheduled time as live.
 */
export type DepartureStatus =
  { readonly source: 'live'; readonly delayMinutes: number } | { readonly source: 'scheduled' };

/**
 * The words and tone for a status pill. The words always say live or scheduled, and late or
 * early, so the colour is never the only signal (DESIGN.md "Contrast"). An early bus gets the
 * warning tone: it can leave before the student reaches the stop (CLAUDE.md §5.3).
 */
export function statusPillContent(status: DepartureStatus): { text: string; tone: PillTone } {
  const s = strings.components.status;
  if (status.source === 'scheduled') return { text: s.scheduled, tone: 'muted' };
  const minutes = Math.round(status.delayMinutes);
  if (minutes > 0) return { text: fill(s.liveLate, { minutes }), tone: 'warn' };
  if (minutes < 0) return { text: fill(s.liveEarly, { minutes: -minutes }), tone: 'warn' };
  return { text: s.liveOnTime, tone: 'good' };
}
