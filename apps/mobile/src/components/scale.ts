// Layout decisions that depend on the system text size (`useWindowDimensions().fontScale`).
// Text is never given a fixed height; these keep side-by-side layouts usable as text grows.

/**
 * The hero split is a 128-wide block beside a card (DESIGN.md). Above this text scale the card's
 * text no longer fits beside the block, so the two stack. 1.3 is roughly iOS "xxLarge", the
 * first size past the default range.
 */
export const heroStackAboveScale = 1.3;

export function heroStacks(fontScale: number): boolean {
  return fontScale > heroStackAboveScale;
}

/** A fixed-width column holding text (timeline times) widens with the text, never narrows. */
export function scaledWidth(base: number, fontScale: number): number {
  return Math.ceil(base * Math.max(1, fontScale));
}

/**
 * The hero numeral ("12", already 64 pt) stops growing at this multiple, as UIKit's large
 * titles do. Body text scales without a cap.
 */
export const heroNumeralMaxFontScale = 2;

/**
 * Tab labels stop growing at this multiple so the longest label ("Schedule") still fits a
 * quarter of a phone's width. UIKit's own tab bar does not scale labels at all.
 */
export const tabLabelMaxFontScale = 1.5;
