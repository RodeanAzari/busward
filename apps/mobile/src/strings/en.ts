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
  // ---- Manual class entry and edit (src/app/class/, src/class-entry/). Not designed
  // (DESIGN.md "Needed for launch but not designed"); founders review the wording.
  classEntry: {
    newTitle: 'Add a class',
    editTitle: 'Edit class',
    intro: 'Copy it from your timetable. You can change it later.',
    cancel: 'Cancel',
    cancelHint: 'Goes back without saving',
    label: 'Course code',
    labelHint: 'As it appears on your timetable. Up to {max} characters.',
    building: 'Building code',
    buildingHint: 'The short code before the room number on your timetable.',
    room: 'Room (optional)',
    days: 'Days',
    dayNames: {
      d1: 'Monday',
      d2: 'Tuesday',
      d3: 'Wednesday',
      d4: 'Thursday',
      d5: 'Friday',
      d6: 'Saturday',
      d7: 'Sunday',
    },
    dayShort: {
      d1: 'Mon',
      d2: 'Tue',
      d3: 'Wed',
      d4: 'Thu',
      d5: 'Fri',
      d6: 'Sat',
      d7: 'Sun',
    },
    start: 'Starts',
    end: 'Ends',
    timeHint: 'Type 930 for 9:30, then pick am or pm if needed.',
    am: 'am',
    pm: 'pm',
    amLabel: 'Morning, am',
    pmLabel: 'Afternoon or evening, pm',
    timeGuessed: '{time} (guessed, tap am or pm to change)',
    dates: 'Dates',
    dateRange: '{first} to {last}',
    date: '{month} {day}, {year}',
    months: {
      m1: 'Jan',
      m2: 'Feb',
      m3: 'Mar',
      m4: 'Apr',
      m5: 'May',
      m6: 'Jun',
      m7: 'Jul',
      m8: 'Aug',
      m9: 'Sep',
      m10: 'Oct',
      m11: 'Nov',
      m12: 'Dec',
    },
    datesNote: 'We do not know your term dates yet. Change the last day if you know it.',
    changeDates: 'Change dates',
    firstDate: 'First day (YYYY-MM-DD)',
    lastDate: 'Last day (YYYY-MM-DD)',
    save: 'Save class',
    saveChanges: 'Save changes',
    saveAndAdd: 'Save and add another',
    saving: 'Saving…',
    saved: 'Saved {label}. Add the next class.',
    delete: 'Delete this class',
    deleteConfirmTitle: 'Delete this class?',
    deleteConfirmBody: 'You will stop getting alerts for {label}.',
    deleteConfirm: 'Delete',
    deleteCancel: 'Keep it',
    loading: 'Loading your class…',
    notFound: 'This class is no longer in your schedule.',
    loadError: 'Could not load your class. Check your connection and try again.',
    retry: 'Try again',
    back: 'Back',
    fixErrors: 'Check the fields marked below.',
    errors: {
      label_required: 'Enter the course code.',
      label_too_long: 'Use {max} characters or fewer.',
      building_required: 'Enter the building code.',
      building_invalid: 'Use letters, numbers and & only, up to {max} characters.',
      room_too_long: 'Use {max} characters or fewer.',
      days_required: 'Pick at least one day.',
      time_required: 'Enter a time.',
      time_invalid: 'Type a time like 930, 9:30 or 14:30.',
      end_not_after_start: 'The end must be after the start.',
      date_invalid: 'Use the form YYYY-MM-DD.',
      last_before_first: 'The last day must not be before the first.',
    },
    serverErrors: {
      offline: 'Could not reach Bustle. Check your connection and try again.',
      limit: 'You already have {max} classes, the most Bustle can hold.',
      gone: 'This class was already deleted.',
      rateLimited: 'Too many tries. Wait a minute, then try again.',
      other: 'Something went wrong. Your class was not saved. Try again.',
      deleteOther: 'Something went wrong. The class was not deleted. Try again.',
    },
  },
  // ---- End of class entry.
  dev: {
    // Shown only in development builds (__DEV__), on the Settings tab.
    galleryLink: 'Component gallery (development only)',
  },
} as const;

/** The shape every language must provide: the same keys, any wording. */
export type Strings = Widen<typeof enStrings>;

export const en: Strings = enStrings;
