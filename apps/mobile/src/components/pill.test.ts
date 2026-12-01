import { describe, expect, it } from 'vitest';
import { contrast } from '../theme/contrast';
import { lightColours as c } from '../theme/tokens';
import { pillAppearance, statusPillContent, type PillTone } from './pill';

const tones: PillTone[] = ['context', 'neutral', 'selected', 'good', 'warn', 'muted'];

describe('pillAppearance', () => {
  it('matches DESIGN.md: pink context, lilac neutral, outline green live', () => {
    expect(pillAppearance('context')).toEqual({
      background: 'tagBg',
      border: null,
      textColour: 'tagInk',
    });
    expect(pillAppearance('neutral')).toEqual({
      background: 'chipBg',
      border: null,
      textColour: 'chipInk',
    });
    expect(pillAppearance('good')).toEqual({
      background: null,
      border: 'good',
      textColour: 'good',
    });
  });

  it.each(tones)('%s text meets 4.5:1 on every surface it can sit on', (tone) => {
    const a = pillAppearance(tone);
    const surfaces = a.background === null ? (['bg', 'card', 'promptBg'] as const) : [a.background];
    for (const s of surfaces) expect(contrast(c[a.textColour], c[s])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(tones)('%s outline (if any) meets 3:1 on the page and on cards', (tone) => {
    const { border } = pillAppearance(tone);
    if (border === null) return;
    for (const s of ['bg', 'card'] as const)
      expect(contrast(c[border], c[s])).toBeGreaterThanOrEqual(3);
  });
});

describe('statusPillContent', () => {
  // Wording from DESIGN.md "Contrast" ("Live · on time", "Scheduled · no live data",
  // "2 min late") and CLAUDE.md §5.5 (never present a scheduled time as live).
  it.each([
    [{ source: 'live', delayMinutes: 0 }, 'Live · on time', 'good'],
    [{ source: 'live', delayMinutes: 0.4 }, 'Live · on time', 'good'],
    [{ source: 'live', delayMinutes: 2 }, 'Live · 2 min late', 'warn'],
    [{ source: 'live', delayMinutes: 2.6 }, 'Live · 3 min late', 'warn'],
    [{ source: 'live', delayMinutes: -4 }, 'Live · 4 min early', 'warn'],
    [{ source: 'scheduled' }, 'Scheduled · no live data', 'muted'],
  ] as const)('%o reads "%s"', (status, text, tone) => {
    expect(statusPillContent(status)).toEqual({ text, tone });
  });

  it('a scheduled time never shares the live wording or the live colour', () => {
    const scheduled = statusPillContent({ source: 'scheduled' });
    for (const delayMinutes of [-3, 0, 3]) {
      const live = statusPillContent({ source: 'live', delayMinutes });
      expect(scheduled.text).not.toBe(live.text);
      expect(live.text.startsWith('Live')).toBe(true);
    }
    expect(scheduled.text.startsWith('Live')).toBe(false);
    expect(scheduled.tone).not.toBe('good');
  });

  it('late and early with the same minutes read differently (not colour alone)', () => {
    const late = statusPillContent({ source: 'live', delayMinutes: 5 });
    const early = statusPillContent({ source: 'live', delayMinutes: -5 });
    expect(late.text).not.toBe(early.text);
  });
});
