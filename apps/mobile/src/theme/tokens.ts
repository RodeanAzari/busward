// Theme tokens, copied exactly from docs/DESIGN.md ("Grape"). Screens and components take every
// colour, font size, space and radius from here (CLAUDE.md §8 Mobile); never per-screen values.
// Only the light theme is designed. A dark theme would be a second `Colours` object chosen at
// runtime; do not invent one without founder approval.

export type Colours = {
  readonly bg: string;
  readonly card: string;
  readonly border: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly chipBg: string;
  readonly chipInk: string;
  readonly tagBg: string;
  readonly tagInk: string;
  readonly promptBg: string;
  readonly promptInk: string;
  readonly good: string;
  readonly warn: string;
  readonly control: string;
};

export const lightColours: Colours = {
  bg: '#F7F3FF',
  card: '#FFFFFF',
  border: '#E2D6FA',
  ink: '#1E1433',
  muted: '#5B5170',
  accent: '#6D28D9',
  onAccent: '#FFFFFF',
  chipBg: '#EDE4FF',
  chipInk: '#4C1D95',
  tagBg: '#F9A8D4',
  tagInk: '#4A0D2E',
  promptBg: '#FCE7F3',
  promptInk: '#831843',
  good: '#0B6B3A',
  warn: '#9A3412',
  control: '#8E82A8',
};

/**
 * Map fills (DESIGN.md "Map colours"), copied from the map drawn on design/screens/19-map.html.
 * Only the map style (src/map/style.ts) uses them; markers and labels use the colours above.
 */
export const mapColours = {
  land: '#ECE6F8',
  park: '#D9EFDD',
  campus: '#E0D4FA',
  water: '#CFE3F7',
  road: '#FFFFFF',
} as const;

/**
 * Font family names as registered with `useFonts` (see fonts.ts). Each weight is its own family,
 * so styles set `fontFamily` and never `fontWeight` (a synthetic weight would not match).
 */
export const fontFamilies = {
  sansRegular: 'Inter_400Regular',
  sansMedium: 'Inter_500Medium',
  sansSemiBold: 'Inter_600SemiBold',
  displayBold: 'Sora_700Bold',
} as const;

export type FontFamily = (typeof fontFamilies)[keyof typeof fontFamilies];

export type TextStyleToken = {
  readonly fontFamily: FontFamily;
  readonly fontSize: number;
  readonly lineHeight: number;
};

/** DESIGN.md "Type". Where it gives a range, the default is its low end; never below 11. */
export const type = {
  heroNumeral: { fontFamily: fontFamilies.displayBold, fontSize: 64, lineHeight: 61 }, // 56–76, lh 0.95
  screenTitle: { fontFamily: fontFamilies.displayBold, fontSize: 30, lineHeight: 36 }, // 30–34
  cardHeadline: { fontFamily: fontFamilies.displayBold, fontSize: 18, lineHeight: 24 }, // 18–22
  body: { fontFamily: fontFamilies.sansRegular, fontSize: 15, lineHeight: 21 }, // 15–16 / 400
  bodyMedium: { fontFamily: fontFamilies.sansMedium, fontSize: 15, lineHeight: 21 }, // 15–16 / 500
  rowTitle: { fontFamily: fontFamilies.sansSemiBold, fontSize: 15, lineHeight: 21 }, // 15–16 / 600
  secondary: { fontFamily: fontFamilies.sansRegular, fontSize: 13, lineHeight: 18 }, // 13, muted
  label: { fontFamily: fontFamilies.sansSemiBold, fontSize: 12, lineHeight: 16 }, // 11–13 / 600
} as const satisfies Record<string, TextStyleToken>;

/** DESIGN.md "Shape and spacing". */
export const spacing = {
  screen: 20,
  blockGap: 12, // 10–16 between blocks
  cardPadding: 14, // 12–16 inside cards
  touchTarget: 44,
} as const;

export const radii = {
  hero: 26,
  card: 16,
  primaryButton: 18,
  smallButton: 14,
  pill: 999, // fully round
} as const;

export const borders = {
  card: 1,
  selected: 2, // 1.5–2 on selected items and outline buttons
} as const;

export type Theme = {
  readonly colours: Colours;
  readonly type: typeof type;
  readonly spacing: typeof spacing;
  readonly radii: typeof radii;
  readonly borders: typeof borders;
};

export const lightTheme: Theme = { colours: lightColours, type, spacing, radii, borders };
