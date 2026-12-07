/**
 * Tab options for a later-phase tab that shows only in development builds (CLAUDE.md §1: no
 * later-phase feature in a launch build). `href: null` hides the tab from the bar and redirects
 * a link to it; the layout passes `__DEV__`.
 */
export function devOnlyTab(isDev: boolean): { href?: null } {
  return isDev ? {} : { href: null };
}
