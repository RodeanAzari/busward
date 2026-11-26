// Sample content for the development-only component gallery (src/dev/Gallery.tsx). Kept out of
// en.ts on purpose: only the gallery imports this file, so it is left out of release bundles
// with it. Everything here is sample content from design/screens and must never ship (§12.0).

export const devGalleryStrings = {
  title: 'Component gallery',
  intro: 'Development builds only. Every shared component, with sample content.',
  back: 'Back',
  sections: {
    buttons: 'Buttons',
    cards: 'Cards',
    pills: 'Pills and status',
    hero: 'Hero split',
    timeline: 'Timeline',
    list: 'List rows',
    stepper: 'Stepper',
    toggle: 'Toggle',
    tabBar: 'Tab bar',
  },
  buttons: {
    primary: 'Continue',
    primaryDisabled: 'Continue (disabled)',
    secondary: 'Send me a test alert',
    prompt: 'I missed it',
    text: 'Not now',
    compactPrimary: 'See trip',
    compactSecondary: 'Skip today',
  },
  cards: {
    defaultTitle: 'A card',
    defaultBody: 'White, 1 px border, radius 16.',
    promptTitle: 'Detour on Route 2',
    promptBody: 'A prompt card, used for service alerts.',
  },
  pills: {
    context: 'Calculus · 9:30',
    neutral: '11:30',
    selected: 'Selected',
  },
  hero: {
    label: 'Leave in',
    value: '12',
    unit: 'min',
    tag: 'Calculus · 9:30',
    headline: 'Route 2 at 8:40',
    detail: 'On time. Richmond at Cheapside. Arrive Natural Sciences 9:05.',
    note: 'Backup: 8:55, still 10 min early',
  },
  timeline: [
    { time: '8:32', title: 'Leave home', detail: '7 min walk to your stop', kind: 'walk' },
    { time: '8:40', title: 'Board Route 2', detail: 'Richmond at Cheapside', kind: 'bus' },
    { time: '9:01', title: 'Get off at Natural Sciences', kind: 'bus' },
    { time: '9:02', title: 'Natural Sciences café', detail: 'About 6 min to order', kind: 'stop' },
    { time: '9:12', title: 'Arrive', detail: '18 min before class', kind: 'walk' },
  ],
  list: {
    valueTitle: 'Arrive before class',
    value: '10 min',
    toggleTitle: 'Leave alerts',
    toggleDetailTitle: 'Show class names on lock screen',
    toggleDetail: 'Off by default',
    plain: 'Upload new timetable',
    destructive: 'Delete my data',
  },
  stepper: {
    label: 'Walk to this stop',
    detail: 'From your door',
  },
  toggle: {
    label: 'Standalone toggle',
  },
  tabBar: 'The tab bar is at the bottom of the main screens (Today, Schedule, Stops, Settings).',
} as const;
