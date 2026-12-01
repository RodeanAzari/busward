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

/**
 * What to announce when a status on screen changes, or null for nothing. Only a new, non-empty
 * message is announced: the value a screen opens with is read when the student reaches it, and
 * a re-render that leaves the value as it was (a countdown tick) never repeats it.
 */
export function announcement(previous: string | null, next: string | null): string | null {
  if (next === null || next.trim() === '' || next === previous) return null;
  return next;
}

/**
 * The stack transition. With Reduce Motion (iOS) or Remove animations (Android) on, screens fade
 * instead of sliding in from the side (CLAUDE.md §8 reduced motion).
 */
export function stackAnimation(reduceMotion: boolean): 'fade' | 'default' {
  return reduceMotion ? 'fade' : 'default';
}
