import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrast } from './contrast';
import { lightColours as c, type Colours } from './tokens';

// WCAG contrast for every text colour the screens actually use, on every surface text can sit
// on (CLAUDE.md §8: 4.5:1 for text). The token pairs are read from the source, not listed by
// hand, so a new `color: c.x` or a new background fails here until it is checked. Colours that
// come from a component's appearance function (`c[a.textColour]`) are tested beside that
// function (button.test.ts, pill.test.ts, text-field.test.ts).
//
// Every text size is held to 4.5:1, including the large hero numerals where WCAG would accept
// 3:1: every pair in use passes the stricter bar, so there is no need for the exception.

type Token = keyof Colours;

/** Backgrounds that hold ordinary text of any colour: page, cards, prompt cards, chips. */
const textSurfaces: readonly Token[] = ['bg', 'card', 'promptBg', 'chipBg'];

/**
 * Fills that hold only their own ink (or no text at all). A text colour listed here is checked
 * only against its fill, because it never sits on a plain surface: white text appears only on
 * the accent (hero block, primary button, selected chip), tagInk only on the pink tag.
 */
const fills: Partial<Record<Token, readonly Token[]>> = {
  accent: ['onAccent'],
  tagBg: ['tagInk'],
  border: [], // dividers and the onboarding progress bars
  control: [], // the switch track
};
const onlyOnFill = new Map<Token, Token>(
  Object.entries(fills).flatMap(([fill, inks]) => inks.map((ink) => [ink, fill as Token])),
);

const srcDir = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return e.name.endsWith('.tsx') ? [path] : [];
  });
}

/** `color: c.ink`, `color={theme.colours.accent}`, `backgroundColor: c.bg` and the like. */
function usedTokens(): { text: Set<string>; backgrounds: Set<string> } {
  const text = new Set<string>();
  const backgrounds = new Set<string>();
  const pattern =
    /\b(color|backgroundColor|placeholderTextColor)\s*[:=]\s*\{?\s*(?:c|theme\.colours)\.(\w+)/g;
  for (const file of sourceFiles(srcDir)) {
    for (const m of readFileSync(file, 'utf8').matchAll(pattern)) {
      const [, prop, token] = m;
      if (token === undefined) continue;
      (prop === 'backgroundColor' ? backgrounds : text).add(token);
    }
  }
  return { text, backgrounds };
}

const used = usedTokens();

describe('contrast of the colours the screens use (CLAUDE.md §8)', () => {
  it('finds the colours in the source (guards the scanner itself)', () => {
    expect(used.text.size).toBeGreaterThanOrEqual(5);
    expect([...used.text]).toContain('ink');
    expect([...used.backgrounds]).toContain('bg');
  });

  it('every token named in a style is a real token', () => {
    for (const t of [...used.text, ...used.backgrounds]) expect(Object.keys(c), t).toContain(t);
  });

  it('every background in use is either a text surface or a known fill', () => {
    for (const bg of used.backgrounds) {
      const known = textSurfaces.includes(bg as Token) || bg in fills;
      expect(known, `${bg}: add it to textSurfaces or fills in this test`).toBe(true);
    }
  });

  const pairs = (): [Token, Token][] =>
    [...used.text].flatMap((fg) => {
      const fill = onlyOnFill.get(fg as Token);
      return (fill === undefined ? textSurfaces : [fill]).map(
        (bg) => [fg as Token, bg] as [Token, Token],
      );
    });

  it.each(pairs())('%s text on %s meets 4.5:1', (fg, bg) => {
    expect(contrast(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });
});
