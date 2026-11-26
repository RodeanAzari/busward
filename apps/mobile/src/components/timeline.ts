import { strings } from '../strings';
import type { Colours } from '../theme/tokens';
import { joinLabel } from './a11y';

// DESIGN.md "Timeline": hollow dot = walking or waiting, filled = on the bus, pink = added stop
// (pink fill with a tagInk ring, as on 14-trip-with-coffee).

export type TimelineKind = 'walk' | 'bus' | 'stop';

export type TimelineItem = {
  readonly time: string;
  readonly title: string;
  readonly detail?: string;
  readonly kind: TimelineKind;
};

export function timelineDot(kind: TimelineKind): {
  fill: keyof Colours | null;
  ring: keyof Colours | null;
} {
  switch (kind) {
    case 'walk':
      return { fill: null, ring: 'accent' };
    case 'bus':
      return { fill: 'accent', ring: null };
    case 'stop':
      return { fill: 'tagBg', ring: 'tagInk' };
  }
}

/**
 * One screen-reader sentence per step. The title already says walking or riding ("Leave home",
 * "Board Route 2"); only an added stop needs its dot put into words.
 */
export function timelineRowLabel(item: TimelineItem): string {
  return joinLabel([
    item.time,
    item.kind === 'stop' && strings.components.timeline.addedStop,
    item.title,
    item.detail,
  ]);
}
