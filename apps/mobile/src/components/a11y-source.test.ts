import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Accessibility rules from CLAUDE.md §8 that can be checked by reading the source, since the
// app has no rendering tests yet (no development build, H3). Each rule says what a screen
// reader or a large-text user would lose if it broke.

const srcDir = fileURLToPath(new URL('..', import.meta.url));

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(path);
    return e.name.endsWith('.tsx') ? [path] : [];
  });
}

const files = tsxFiles(srcDir).map((path) => ({
  path: relative(srcDir, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));

/** The opening tag starting at `start` (`<Pressable ... >`), braces and arrows included. */
function openingTag(text: string, start: number): string {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === '>' && depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

function tags(name: string): { path: string; tag: string }[] {
  const pattern = new RegExp(`<${name}[\\s>]`, 'g');
  return files.flatMap(({ path, text }) =>
    [...text.matchAll(pattern)].map((m) => ({ path, tag: openingTag(text, m.index) })),
  );
}

const controls = ['Pressable', 'TouchableOpacity', 'TouchableHighlight', 'Switch'] as const;

describe('accessibility rules in the source (CLAUDE.md §8)', () => {
  it('finds the files and controls (guards the scanner itself)', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(tags('Pressable').length).toBeGreaterThanOrEqual(5);
  });

  it('touchable controls live only in src/components, where their size and labels are tested', () => {
    for (const name of controls) {
      for (const { path } of tags(name)) expect(path.startsWith('components/'), path).toBe(true);
    }
  });

  it.each(controls)('every <%s> has a role and a label for screen readers', (name) => {
    for (const { path, tag } of tags(name)) {
      expect(tag, path).toMatch(/accessibilityRole=/);
      expect(tag, path).toMatch(/accessibilityLabel=/);
    }
  });

  it('every <TextInput> carries a label (directly or through textFieldAccessibility)', () => {
    const inputs = tags('TextInput');
    expect(inputs.length).toBeGreaterThanOrEqual(1);
    for (const { path, tag } of inputs) {
      expect(tag, path).toMatch(/accessibilityLabel=|textFieldAccessibility\(/);
    }
  });

  it('text always scales with the system size: no allowFontScaling={false}', () => {
    for (const { path, text } of files) expect(text, path).not.toMatch(/allowFontScaling/);
  });

  it('font scaling is capped only with a named, documented limit from scale.ts', () => {
    for (const { path, text } of files) {
      for (const m of text.matchAll(/maxFontSizeMultiplier=\{([^}]*)\}/g)) {
        expect(m[1], path).toMatch(/^[a-zA-Z]\w*MaxFontScale$/);
      }
    }
  });

  it('any animation also reads the reduce-motion setting', () => {
    const animated = /\bAnimated\b|LayoutAnimation|react-native-reanimated/;
    for (const { path, text } of files) {
      if (animated.test(text)) expect(text, path).toMatch(/useReduceMotion|isReduceMotionEnabled/);
    }
  });
});
