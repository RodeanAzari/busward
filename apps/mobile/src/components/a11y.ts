/**
 * Joins the visible parts of a component into one screen-reader label, so a card is read as a
 * single sentence instead of one swipe per line. Empty or missing parts are dropped.
 */
export function joinLabel(parts: readonly (string | null | undefined | false)[]): string {
  return parts
    .filter((p): p is string => typeof p === 'string')
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .join(', ');
}
