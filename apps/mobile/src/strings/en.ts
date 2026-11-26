// Every user-facing string lives here, ready for translation (CLAUDE.md §8 Mobile). A second
// language is another object of type `Strings`. Placeholder copy below is replaced as each screen
// is built (M6, M7); none of it may ship (§12.0).

type Widen<T> = { readonly [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

const enStrings = {
  appName: 'Bustle',
  onboarding: {
    welcome: {
      title: 'Bustle',
      body: 'Setup is being built. This screen is a placeholder.',
      continue: 'Continue',
      continueHint: 'Opens the main screens',
    },
  },
  tabs: {
    today: { title: 'Today', accessibilityLabel: 'Today, your commutes for today' },
    schedule: { title: 'Schedule', accessibilityLabel: 'Schedule, your classes' },
    stops: { title: 'Stops', accessibilityLabel: 'Stops, departures from your stops' },
    settings: { title: 'Settings', accessibilityLabel: 'Settings' },
  },
  placeholder: {
    body: 'This screen is being built.',
  },
  // Shared components (DESIGN.md "Components"). `{name}` marks a value filled in by `fill`.
  components: {
    status: {
      liveOnTime: 'Live · on time',
      liveLate: 'Live · {minutes} min late',
      liveEarly: 'Live · {minutes} min early',
      scheduled: 'Scheduled · no live data',
    },
    stepper: {
      decrease: 'Less',
      increase: 'More',
      valueShort: '{value} min',
      valueOne: '{value} minute',
      valueOther: '{value} minutes',
    },
    timeline: {
      addedStop: 'Added stop',
    },
  },
  dev: {
    // Shown only in development builds (__DEV__), on the Settings tab.
    galleryLink: 'Component gallery (development only)',
  },
} as const;

/** The shape every language must provide: the same keys, any wording. */
export type Strings = Widen<typeof enStrings>;

export const en: Strings = enStrings;
