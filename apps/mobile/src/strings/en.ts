// Every user-facing string lives here, ready for translation (CLAUDE.md §8 Mobile). A second
// language is another object of type `Strings`. Placeholder copy below is replaced as each screen
// is built (M6, M7); none of it may ship (§12.0).

type Widen<T> = { readonly [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

const enStrings = {
  appName: 'Bustle',
  // ---- M6 onboarding (feat/m6-onboarding): screens 01–05 and notification setup. ----
  onboarding: {
    stepOf: 'Step {step} of {total}',
    welcome: {
      wordmark: 'Bustle',
      title: 'Your bus, timed to your classes.',
      body: 'Add your classes once. Bustle tells you when to leave, every day, without you opening it.',
      // An illustration of an alert, not data: no real route, stop or time (DESIGN.md notes).
      exampleLabel: 'Leave in',
      exampleValue: '12',
      exampleUnit: 'min',
      exampleTag: 'What an alert looks like',
      exampleHeadline: 'Your bus, on time',
      exampleDetail: 'Timed to your first class.',
      pointLive: 'Follows your bus live, late or early',
      pointBackup: 'Always gives you a backup bus',
      // "no tracking" is left out until the founders decide (OPEN_QUESTIONS Q8).
      pointPrivacy: 'No account, no email',
      start: 'Get started',
      startHint: 'Opens setup, step 1 of 4: your bus stop',
      disclaimer:
        'Not affiliated with or endorsed by London Transit Commission or Western University. Bus times are estimates and the data may be wrong.',
    },
    homeStop: {
      title: 'Where do you catch the bus?',
      subtitle: 'We save the stop, never your address.',
      searchLabel: 'Search stops',
      searchPlaceholder: 'Stop name or number',
      selected: 'Selected',
      selectHint: 'Makes this your home stop',
      noMatches: 'No stops match. Try the number on the stop sign.',
      loadingStops: 'Loading stops…',
      stopsFailed: 'Could not load the stop list. Check your connection and try again.',
      walkTitle: 'Walk to this stop',
      walkDetail: 'From your door',
      continue: 'Continue',
      saving: 'Saving…',
      saveFailed: 'Could not save your stop. Check your connection and try again.',
      retry: 'Try again',
    },
    addClasses: {
      title: 'Add your classes',
      subtitle:
        'Type in each class once: the building, the days and the times. It takes about two minutes.',
      privacy: 'We never ask for your Western login.',
      enterByHand: 'Enter classes by hand',
      addAnother: 'Add another class',
      continue: 'Continue',
      added: 'Classes added: {count}',
    },
    checkClasses: {
      title: 'Check your classes',
      subtitle: 'Tap any class to fix it.',
      empty: 'No classes yet. Add your first class to continue.',
      loadFailed: 'Could not load your classes. Check your connection and try again.',
      retry: 'Try again',
      edit: 'Edit',
      editHint: 'Opens this class to change it',
      room: '{building} {room}',
      add: 'Add a class we missed',
      arriveTitle: 'Arrive early by',
      arriveDetail: 'Before each class',
      confirm: 'Looks right',
      saving: 'Saving…',
      saveFailed: 'Could not save your settings. Check your connection and try again.',
      // ISO weekdays 1–7, Monday first.
      weekdays: {
        d1: 'Mon',
        d2: 'Tue',
        d3: 'Wed',
        d4: 'Thu',
        d5: 'Fri',
        d6: 'Sat',
        d7: 'Sun',
      },
      daySeparator: ', ',
      partSeparator: ' · ',
      timeRange: '{start} to {end}',
      am: 'a.m.',
      pm: 'p.m.',
    },
    alerts: {
      title: 'Turn on leave alerts',
      subtitle: 'You get two alerts per trip, and an update only if your bus changes.',
      // What each kind says, without sample routes, stops or times (DESIGN.md notes).
      exampleHeadsUpKind: 'Heads-up',
      exampleHeadsUpTitle: 'Leave in 10 min',
      exampleHeadsUpBody: 'Your bus and stop, and whether it is on time.',
      exampleUpdateKind: 'Update',
      exampleUpdateTitle: 'Your bus is running late',
      exampleUpdateBody: 'A new leave time, and whether you still make class.',
      exampleLeaveKind: 'Leave now',
      exampleLeaveTitle: 'Leave now',
      exampleLeaveBody: 'How long until your bus, and a backup bus.',
      allow: 'Allow notifications',
      asking: 'Waiting for your answer…',
      notNow: "Not now. I'll check the app myself.",
      test: 'Send me a test alert',
      testSent: 'Test alert sent. It should appear in a moment.',
      testFailed: 'Could not send the test alert.',
      denied: "Alerts are off. You can turn them on any time in your phone's settings.",
      tokenFailed: 'Alerts are on, but Bustle could not finish setting them up.',
      retry: 'Try again',
      done: 'Done',
      doneHint: 'Opens today’s commutes',
    },
    loading: 'Loading',
  },
  notifications: {
    channels: {
      leaveAlerts: {
        name: 'Leave alerts',
        description: 'Heads-up and leave now, before each trip',
      },
      digests: {
        name: 'Updates and service alerts',
        description: 'The trip home and service alerts for your routes',
      },
    },
    test: {
      title: 'Bustle test alert',
      body: 'This is how leave alerts reach you. Nothing to do.',
    },
  },
  // ---- end M6 onboarding ----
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
