# Accessibility checklist

CLAUDE.md §8 makes accessibility a launch requirement: screen-reader labels on every control,
font scaling without clipping, contrast ≥ 4.5:1, touch targets ≥ 44 pt, no colour-only meaning,
reduced motion respected. This file records what the M9 pass (2026-12-01) checked in code, and
what can only be checked on a phone. No development build exists yet (H3), so nothing here has
been tried with VoiceOver or TalkBack.

## Checked automatically (runs in `pnpm test`)

| Rule | Test |
|---|---|
| Every text colour used in a style meets 4.5:1 on every surface it can sit on (page, card, prompt card, chip); white only on accent, tagInk only on the pink tag. A new background fails until it is classified | `apps/mobile/src/theme/contrast-usage.test.ts` |
| Button, pill and text-field colours in every variant and state, including transparent buttons on the pink prompt card | `components/button.test.ts`, `pill.test.ts`, `text-field.test.ts` |
| Token values match DESIGN.md; control borders meet 3:1 | `theme/tokens.test.ts` |
| Every button is at least 44 pt high and 44 pt wide; text fields at least 44 high | `components/button.test.ts`, `text-field.test.ts` |
| Touchable controls exist only in `src/components`; each has `accessibilityRole` and `accessibilityLabel`; every `TextInput` has a label | `components/a11y-source.test.ts` |
| No `allowFontScaling`; `maxFontSizeMultiplier` only with a named cap from `components/scale.ts` | `components/a11y-source.test.ts` |
| Any file using `Animated`, `LayoutAnimation` or Reanimated also reads the reduce-motion setting | `components/a11y-source.test.ts` |
| Status pills always say live or scheduled, late or early, in words | `components/pill.test.ts` |
| Announcements fire only for a new message, never for a repeat | `components/a11y.test.ts` |

**Contrast result:** every token pair in use passes 4.5:1 (lowest checked: `good` on `chipBg` 5.39,
`accent` on `chipBg` 5.80). No token was changed. All text, including the large hero numerals,
is held to 4.5:1 rather than WCAG's 3:1 for large text.

## Fixed in this pass

- Text buttons with no side padding ("Back", "Cancel") were narrower than 44 pt; every button
  now has a 44 pt minimum width.
- Buttons and list rows whose action is running ("Saving…", "Exporting…", "Deleting…") are
  marked busy for screen readers, and rows stop responding while busy. The class edit screen's
  "Delete this class" row stays a button while a save runs instead of turning into plain text.
- Error lines that were not announced now use a polite live region: Stops (load failed, stop
  list failed), Settings (load failed, Open data link failed), Schedule (resume failed).
- The bus status on Today, trip detail and the missed-bus screen announces a new problem
  (cancelled, not stopping here, transfer won't connect, already left) once. Delay minutes and
  the leave countdown are not announced.
- With Reduce Motion (iOS) or Remove animations (Android) on, stack screens fade instead of
  sliding. Tab switches do not animate. The skip and pause sheets already fade.

## Per screen

Shared components (`src/components`) carry the labels, roles, states and sizes; screens use
them and add no touchables of their own.

| Screen | Labels and roles | Touch targets | Large text | Colour-only meaning | Motion / live updates |
|---|---|---|---|---|---|
| 01 Welcome | Header; example card read as one sentence; points as a list | Buttons | Hero stacks above 1.3× | Dots are decorative inside labelled rows | — |
| 02 Home stop | Search field labelled; stop rows are buttons with a hint; stepper is one adjustable control | Rows ≥ 50, stepper buttons 44 | Rows wrap; walk card wraps | "Selected" in words | Errors and "no matches" announced; Continue busy while saving |
| 03 Add classes | Header, buttons | Buttons | Scrolls | — | — |
| 04 Check classes | Rows read class and detail, "Edit" as value | Rows, stepper | Rows wrap | — | Errors announced; Confirm busy |
| 05 Turn on alerts | Example alerts read as one sentence each | Buttons | Scrolls | — | Notes and errors announced; Allow busy while asking |
| Class entry / edit | Every field labelled with error and hint; day chips are checkboxes with full day names; am/pm are a radio group | Chips 44 × 44 | Fields grow; am/pm wraps under the field | Errors in words, 2 px warn border | Form and server errors announced; Save busy |
| Today | Header; hero read as one sentence; "Your bus" status pill in words; later rows as buttons | Buttons, rows | Hero stacks; actions wrap | Live / scheduled / late in words | Countdown not announced; bus problems announced once; "as of" offline line is an alert |
| New-term card (Today) | Title and sentence read together, title a header; one button with a hint that typing classes in is possible there | Button | Text wraps | Words | Not announced: it is there when Today opens |
| Trip detail | Leave time read as "Leave at 8:41"; timeline rows read time, step and detail | Back is 44 × 44; buttons | Leave time capped at 2× (`heroNumeralMaxFontScale`); timeline column widens | Timeline dots backed by step titles | Bus problems announced; "I missed it" busy |
| Missed bus | Header, timeline | Buttons | Scrolls | Words | Bus problems announced |
| Schedule | Day chips are a radio group read as "Monday, 3 classes"; class rows are buttons | Chips, rows | Chips and actions wrap | Skipped and "not this week" in words | Errors announced |
| Skip / pause sheets | Sheet title is a header; rows are buttons; preset chips read the date | Rows, chips | Sheet scrolls | — | Rows busy while saving; errors announced |
| Stops | Stop chips are a radio group; departures read route, headsign, time and status | Chips, rows | Departure rows wrap | Live / scheduled in words | Errors announced; save and pick rows busy |
| Settings | Switch rows are switches with on/off state; steppers adjustable; sections are headers | Rows ≥ 50 | Stepper rows wrap | Delete row says "Delete my data" in words, not only red | Saved / errors announced; Save, export and delete busy |
| Demo panel | Demo marker read as words; buttons with hints | Buttons | Scrolls | "Demo" in words | Shown alert announced |
| Tab bar | Tabs with role, label and selected state | ≥ 56 high | Labels capped at 1.5× (`tabLabelMaxFontScale`) so "Schedule" fits | Active tab has a bar and heavier label as well as colour | No animation |

## Needs a phone (founders, once a development build exists, H3)

Run each on one iPhone and one Android phone. Note anything that fails in `docs/OPEN_QUESTIONS.md`.

**VoiceOver (iOS) and TalkBack (Android)**
- [ ] Swipe through every screen above: each control is reached once, read with its role
      ("button", "switch", "tab", "adjustable", "radio button", "checkbox"), and nothing
      decorative (progress bars, timeline dots, toggle tracks) is reached on its own.
- [ ] Day and stop chips: iOS reads the chosen one as selected/checked and Android as checked.
      (They set `checked`; if VoiceOver says nothing for radios, also set `selected`.)
- [ ] Steppers: VoiceOver swipe up/down and TalkBack volume/adjust change the minutes and read
      "5 minutes". On Android, check the − and + buttons are not also reached separately.
- [ ] A busy button ("Saving…") is read as dimmed or busy, and a busy row does not respond.
- [ ] Errors on each screen are spoken when they appear (turn on airplane mode and save).
- [ ] In demo mode, open Today and wait: the countdown is never spoken by itself. Then on a
      real commute (or a replay), a cancelled bus is spoken once as "Your bus, Cancelled".
- [ ] Skip and pause sheets: focus moves into the sheet; "Close" is reachable; focus returns
      after closing.
- [ ] Delete my data and skip confirmations (system alerts) are read in full.
- [ ] The leave-now notification's three buttons ("I missed it", "Bus was full", "Bus never came")
      are read by name and not cut off, also at the largest text size.

**Largest text sizes** (iOS Accessibility > Larger Text at maximum; Android Font size and
Display size at maximum)
- [ ] No text is cut off or overlapped on any screen; long stop names, times and route names
      wrap instead of truncating.
- [ ] Today's hero stacks the accent block above the card; the "See trip" / "Skip today" pair
      wraps.
- [ ] Every button and the tab bar stay on screen and tappable; screens scroll to reach them.
- [ ] The class form's am/pm choice moves under the time field instead of squeezing it.

**Reduce Motion / Remove animations**
- [ ] With the setting on, opening a trip or a class fades rather than slides; with it off,
      it slides. Toggling the setting while the app is open takes effect on the next screen.

**Touch**
- [ ] "Back" and "Cancel" text buttons are easy to hit with a thumb (44 × 44).
- [ ] Switch rows toggle from anywhere on the row.

## Known limits, left as they are

- Tab labels stop growing at 1.5× and the hero numeral at 2×, so the four tabs fit a phone's
  width and the numeral stays on screen. Body text has no cap.
- The tab bar has text labels only; the designed icons need an SVG library (founder approval).
- A few screen-reader labels join translated strings with fixed punctuation (the alert
  examples on 05, "Leave at 8:41" on trip detail). They read correctly in English; revisit
  when a second language is added.
