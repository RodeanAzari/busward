# Busward design reference

The chosen look is "Grape": a pale lilac page, white cards, deep purple as the one strong
colour, pink for secondary tags and prompts, and large rounded numerals.

- `design/screens/index.html` opens a gallery of all 26 screens. Each screen is a plain HTML
  file with inline styles, and the buttons link between screens.
- `design/screenshots/` has the same screens as PNG (780×1688, 2× scale).

**How to use these.** They are a reference for layout, wording, colour and spacing. Do not port
the HTML. Build React Native components on the tokens below, then compose screens from them.

**What they are not.** Fixed 390×844 mock-ups with sample content. The real app must respect
safe areas, scroll when content is long, handle large text sizes, and show real data. The
screens also show all three build phases at once; the table in "Screens" says what ships when.

---

## Colour tokens

| Token | Value | Use |
|---|---|---|
| `bg` | `#F7F3FF` | Page background |
| `card` | `#FFFFFF` | Cards, inputs, tab bar |
| `border` | `#E2D6FA` | Card borders, dividers |
| `ink` | `#1E1433` | Primary text |
| `muted` | `#5B5170` | Secondary text |
| `accent` | `#6D28D9` | Primary buttons, hero block, big numerals, active tab, route line |
| `onAccent` | `#FFFFFF` | Text on accent |
| `chipBg` / `chipInk` | `#EDE4FF` / `#4C1D95` | Neutral chips, time pills, text links |
| `tagBg` / `tagInk` | `#F9A8D4` / `#4A0D2E` | Pink context tags ("Calculus · 9:30", "Reliable") |
| `promptBg` / `promptInk` | `#FCE7F3` / `#831843` | Coffee and food prompts, service alerts, "I missed it" |
| `good` | `#0B6B3A` | Live and on-time status, "arrives early" |
| `warn` | `#9A3412` | Late status, flagged fields, destructive action |
| `control` | `#8E82A8` | Borders of inputs, steppers and neutral outline buttons |

Contrast, computed from these values (WCAG needs 4.5:1 for text and 3:1 for control borders):

| Pair | Ratio |
|---|---|
| ink on bg / card | 16.0:1 / 17.5:1 |
| muted on bg / card | 6.7:1 / 7.4:1 |
| white on accent; accent on card | 7.1:1 |
| accent on bg | 6.5:1 |
| chipInk on chipBg | 8.9:1 |
| tagInk on tagBg | 8.3:1 |
| promptInk on promptBg | 8.2:1 |
| good on card / bg | 6.6:1 / 6.0:1 |
| warn on card | 7.3:1 |
| control border on bg / card | 3.3:1 / 3.6:1 |

Status is never shown by colour alone: every status also has words ("Live · on time",
"Scheduled · no live data", "2 min late").

## Type

| Role | Font | Size / weight |
|---|---|---|
| Hero numeral ("12", "8:32") | Sora | 56–76 / 700, line-height 0.95 |
| Screen title | Sora | 30–34 / 700 |
| Card headline, route badge | Sora | 18–22 / 700 |
| Body | Inter | 15–16 / 400–500 |
| Row title | Inter | 15–16 / 600 |
| Secondary line | Inter | 13 / 400, `muted` |
| Label, pill, tab | Inter | 11–13 / 600 |

Bundle both fonts with the app (both are open-licensed Google Fonts). Never go below 11 pt.
Sizes are at default text scale; layouts must still work at the largest accessibility size.

## Map colours

The map's fills, taken from the map drawn on `19-map` (`mapColours` in the app's tokens). Map
text uses `ink` and `muted` with a white halo; the route line is `accent`; markers use the
colours above (home stop: white with an `accent` ring; campus stop: `tagBg` with a `tagInk` ring).

| Token | Value | Use |
|---|---|---|
| `land` | `#ECE6F8` | Map background |
| `park` | `#D9EFDD` | Parks, grass, woods |
| `campus` | `#E0D4FA` | University and school grounds |
| `water` | `#CFE3F7` | River and ponds |
| `road` | `#FFFFFF` | Streets and paths |

## Shape and spacing

- Screen padding 20; gaps between blocks 10–16; inside cards 12–16.
- Radius: hero blocks 26; cards 16; primary buttons 18; small buttons 14; pills and chips fully round.
- Borders 1 px `border` on cards; 1.5–2 px `accent` on selected items and outline buttons.
- Touch targets at least 44 pt high.
- No shadows, gradients or emoji. Icons are simple 2 px stroke line icons.

## Components

| Component | Where to see it | Notes |
|---|---|---|
| Hero split | `06-today`, `08`, `24`, `25` | 128-wide accent block with label, big numeral, unit; white card beside it with a tag, headline, one line of detail |
| "Leave at" header | `07-trip`, `22-plan-trip` | Small label, big accent time, status pill under it |
| Primary button | every flow | Full width, 54 high, accent fill |
| Secondary button | `07`, `09`, `14` | Outline in accent, 46–48 high |
| Text button | "Not now", "No thanks", "Skip this trip" | `muted`, 44 high |
| Card | everywhere | White, 1 px border, radius 16 |
| Timeline | `07`, `09`, `14`, `18`, `22`, `24` | Time, dot, title, sub-line. Hollow dot = walking or waiting, filled = on the bus, pink = added stop |
| Stop progress list | `08`, `25` | Vertical list of stops with the bus and the user's stop marked |
| Pill / tag | many | Pink for context, lilac for neutral, outline green for live status |
| Prompt card | `06`, `16`, `25` | Pink card with icon, question, sub-line, Yes and No |
| Place row | `13`, `17` | Name, added-time line, green arrival line, optional deal tag, "Add" |
| "Sponsored" / "Ad" label | `13`, `15`, `17`, banner on `06` | Small outlined text label, always beside the paid item |
| List rows in a group | `11-settings`, `20-plan` | Rows in one card with dividers; value or toggle on the right |
| Toggle, stepper | `11`, `02`, `04` | Stepper buttons 44×44 |
| Segmented control, chips | `20`, `21`, `19`, `10` | Selected = accent fill, white text |
| Day selector | `16-schedule` | Five day buttons with a class count |
| Departure row | `10-stops` | Route badge, time, status line, reliability note on the right |
| Step header | `02`–`05` | Four progress bars, "Step n of 4", title, one line |
| Tab bar | main screens | Icon over label; active in accent |

## Navigation

```
First launch:  Welcome → Home stop → Upload timetable → Check classes → Turn on alerts → Today

Tabs:          Today · Schedule · (Map, from Phase 2) · Stops · Settings

Today    → Trip → Missed bus
                → Where's my bus (P2) → Map (P2)
                → Coffee list (P2) → Trip with coffee
                → Start trip (P3) → Ride permission → Walking → On the bus → Arrived
         → "Where to?" (P2) → Plan → Options → Planned trip
         → Ad banner (after F15) → Partner deal
Schedule → Food list (P2) → Lunch added
         → New timetable → Upload timetable
Settings → Commute insights (P2)
```

## Screens

Phase 1 is the launch build. "Later parts" must not appear at launch.

| # | File | Phase | Later parts shown on this screen |
|---|---|---|---|
| 01 | `01-welcome` | 1 | Wording "no tracking" needs revisiting before location features ship (see Notes) |
| 02 | `02-home-stop` | 1 | — |
| 03 | `03-upload-timetable` | 1 | — |
| 04 | `04-check-classes` | 1 | — |
| 05 | `05-turn-on-alerts` | 1 | — |
| 06 | `06-today` | 1 | "Where to?" bar (P2); coffee card (P2); ad banner (after F15); Map tab (P2) |
| 07 | `07-trip` | 1 | "Where's my bus?" and "Add a coffee stop" (P2); reliability card (P2); "Start trip" (P3). At launch the main action is "I missed it" |
| 08 | `08-wheres-my-bus` | 2 | "Riders reported" card (P2 full-bus reports) |
| 09 | `09-missed-bus` | 1 | "Where's the 8:55?" (P2) |
| 10 | `10-stops` | 1 | Reliability and "often full" notes, "Report a full bus", "Where's my bus?" (P2) |
| 11 | `11-settings` | 1 | Food and coffee toggle, insights (P2); the night-before summary toggle is not built (dropped 2026-12-08); Ride mode (P3) |
| 12 | `12-insights` | 2 | Measured times and the Ride mode prompt (P3) |
| 13 | `13-coffee-list` | 2 | Sponsored row and deal tag (after F15) |
| 14 | `14-trip-with-coffee` | 2 | — |
| 15 | `15-partner-deal` | after F15 | — |
| 16 | `16-schedule` | 1 | "Want to grab a bite?" card (P2) |
| 17 | `17-food-list` | 2 | Sponsored row and deal tag (after F15) |
| 18 | `18-lunch-added` | 2 | — |
| 19 | `19-map` | 2 | "Coffee" filter (with P2-10); own position needs location |
| 20 | `20-plan` | 2 | — |
| 21 | `21-plan-results` | 2 | — |
| 22 | `22-plan-trip` | 2 | "Start trip" (P3) |
| 23 | `23-ride-permission` | 3 | — |
| 24 | `24-ride-walking` | 3 | — |
| 25 | `25-ride-on-bus` | 3 | — |
| 26 | `26-ride-arrived` | 3 | — |

## Needed for launch but not designed

Build these from the components above, keep to the tokens, and show the founders before moving
on. Do not invent new visual patterns for them.

- Manual class entry and edit, with the building picker (search by code or name) and room field
- Skip and pause sheets ("skip today", "skip this class this week", "pause until")
- Quiet hours picker; "class names on lock screen" setting
- "Was this alert right?" prompt (after a trip, and as a notification action)
- Service alert card on Today when an alert applies (the pattern exists on `10-stops`)
- Return trip detail
- States: loading, empty schedule, no route found, offline with last known plan, feed down
  (scheduled times only), notification permission denied, location denied, upload failed
- Delete my data confirmation; export
- About: disclaimer, data source, privacy policy, support
- Demo mode entry and its "send test alert now" control

## Notes and known gaps

- **All content is sample content.** Class names, stops, routes, times, the "16 of 20"
  figures, everything on the insights screen and everything in square brackets. None may ship.
- **Example states are not defaults.** Settings shows "Food and coffee suggestions" and Ride
  mode switched on to show the control. The default for food and coffee suggestions is off
  (CLAUDE.md §2.5); Ride mode follows the location permission (§2.4).
- **"No account, no email, no tracking"** on the Welcome screen is true at launch. Once the
  app uses location (Phase 2 onward) the phrase "no tracking" should go; "No account, no
  email" stays true. This is a founder wording decision (see `docs/OPEN_QUESTIONS.md`).
- **The map is an illustration,** not real streets. The real map depends on the provider chosen.
- **Stop names in the bus progress lists** are bracketed blanks; they come from GTFS.
- **Light theme only.** No dark palette exists yet.
- **Every café opens the same result** in the click-through, and the "No" answers reset when
  you leave a screen. That is a limit of the mock-up, not intended behaviour.
- The notification designs on `05-turn-on-alerts` show wording only; real notifications use
  the system's own style.
