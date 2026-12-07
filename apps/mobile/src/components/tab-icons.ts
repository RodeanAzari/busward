// Tab bar icons, copied from the tab bars in design/screens (06-today, 10-stops, 11-settings,
// 16-schedule): 24×24 viewBox, 2 px stroke, round caps and joins, no fill (DESIGN.md "Icons
// are simple 2 px stroke line icons"). Drawn by TabIcon.tsx. Map is Phase 2 (development builds
// only for now).

export type IconShape =
  | { kind: 'path'; d: string }
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx: number };

const path = (d: string): IconShape => ({ kind: 'path', d });
const circle = (cx: number, cy: number, r: number): IconShape => ({ kind: 'circle', cx, cy, r });

export const tabIcons = {
  /** A clock. */
  today: [circle(12, 12, 9), path('M12 7v5l3 2')],
  /** A calendar page. */
  schedule: [
    { kind: 'rect', x: 3, y: 5, width: 18, height: 16, rx: 2 },
    path('M3 10h18'),
    path('M8 3v4'),
    path('M16 3v4'),
  ],
  /** A folded map. */
  map: [path('M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z'), path('M9 4v14'), path('M15 6v14')],
  /** A map pin. */
  stops: [path('M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z'), circle(12, 10, 2.5)],
  /** Three sliders. */
  settings: [
    path('M4 6h10'),
    path('M18 6h2'),
    circle(16, 6, 2),
    path('M4 12h2'),
    path('M10 12h10'),
    circle(8, 12, 2),
    path('M4 18h10'),
    path('M18 18h2'),
    circle(16, 18, 2),
  ],
} as const satisfies Record<string, readonly IconShape[]>;

const byRoute = new Map<string, readonly IconShape[]>(Object.entries(tabIcons));

/** The icon for a tab route, or null for a route without one (the bar then shows the label only). */
export function tabIconFor(routeName: string): readonly IconShape[] | null {
  return byRoute.get(routeName) ?? null;
}
