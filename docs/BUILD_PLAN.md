# Busward build plan

The ordered work for a Claude Code session. `CLAUDE.md` holds the working rules and
`docs/SPEC.md` the full product and engineering spec (§ numbers refer to it); this file says what to build next and how to know it is done.
`docs/DESIGN.md` and `design/` show what it looks like.

Section references like §5.3 point into `CLAUDE.md`. Screen references like `06-today` point to
`design/screens/06-today.html` and `design/screenshots/06-today.png`.

---

## How to work through this plan

1. **One milestone at a time, in order.** Do not start a milestone until the one before it
   meets its "Done when" list, unless that milestone is blocked on a human (see below).
2. **Start each milestone by restating it**: the tasks, the files you expect to touch, and any
   question you need answered. Then build.
3. **End each milestone with a short report**: what was built, the commands run and their
   results, what was not done and why, and anything added to `docs/OPEN_QUESTIONS.md`.
4. **Never mark a milestone done with failing checks**, skipped tests or mocked-out behaviour
   that the "Done when" list asks to be real.
5. **When blocked on a human, say so and move on** to the next task that is not blocked. Do not
   invent the missing input (sample timetables, building data, feed shapes, provider choices).
6. **Phase discipline.** Phase 2 work starts only after milestone M10. Phase 3 only after its
   gate. A design screen existing is not permission to build it.
7. Record decisions in `docs/DECISIONS.md` as you make them, with the date and the reason.

---

## What only a human can supply

Ask for these at the start. Each one blocks the milestone shown.

| # | Needed from the founders | Blocks | Notes |
|---|---|---|---|
| H1 | Git host, hosting provider and region, a domain | M0 | Prefer a Canadian region (§3) |
| H2 | Apple Developer and Google Play accounts; who enrols and under what name | M0 (skeleton build) | A new personal Play account starts a 14-day closed-test clock (§12.3). Recruit 20 Android testers |
| H3 | Final app name and bundle ID | M0 | 2026-12-25: the name is Busward (it was "Bustle"); interim bundle ID `dev.rodeanazari.bustle`, confirm with the founder before any store registration |
| H4 | Real Draft My Schedule timetable PDFs (names removed); PDF only, no screenshots (2026-12-03) | M8 | Do not write the parser without them |
| H5 | Checked list of teaching buildings with codes and locations | M2 | Start from Western's published building list; a founder confirms every row |
| H6 | Term dates, reading weeks, holidays and exam periods for 2026–27 | M2 | From the Registrar's published dates |
| H7 | Privacy policy and terms, support email, public deletion page | M9, M10 | §9 lists what the policy must say |
| H8 | Two founders willing to ride real buses with the app for two mornings | M10 | The only real test of alert timing |
| H9 | Choice and budget for map, address-search and walking-directions providers (provider chosen 2026-12-07: OpenStreetMap stack with MapLibre; budget, hosting and paid sign-ups still open) | P2-8, P2-9 | §2.7, §14 |
| H10 | Café and restaurant list with opening hours, checked by a person | P2-10 | §2.5 |
| H11 | Partner agreements, ad categories, updated privacy policy and store declarations | P2-11 | §2.6, §12.4 |
| H12 | Sign-off on the location privacy design and store submissions | Phase 3 | §2.4, §10.7 |

---

## Phase 1: launch build

Target: code-complete in about 14 working days. The day ranges are a guide, not a promise.
Three things must start in the first two days because they take calendar time whatever the
code does: store accounts (H2), the Play closed test, and the feed logger (M1).

### M0. Scaffold and first deploy (day 0–1)

Tasks
- Monorepo as §3.1: `apps/mobile`, `apps/server`, `packages/shared|gtfs|campus`, `data/`, `docs/`.
- TypeScript strict config, lint, format, Vitest, GitHub Actions (typecheck, lint, test,
  secret scan, dependency audit) (§8, §10.6, §10.7).
- Local Postgres with Drizzle migrations; server with `/health` and `/status`.
- Deploy the server to the chosen host with a health check, auto-restart and an external
  uptime monitor.
- Expo app that launches to a placeholder screen and registers for push with an EAS
  development build. Upload it to TestFlight (internal) and the Play closed track.

Done when
- `pnpm typecheck && pnpm lint && pnpm test` pass locally and in CI.
- The deployed `/health` answers over HTTPS and the uptime monitor is watching it.
- A founder has the skeleton build on a real phone and it shows a test push.
- The Play closed test has testers enrolled (or H2 is recorded as outstanding).

### M1. LTC data in, and logging from day one (day 1–2)

Tasks
- Fetch the four LTC feeds and answer every question in the §4.1 VERIFY list. Write the answers
  to `docs/DECISIONS.md` and replace the VERIFY notes in `docs/SPEC.md`.
- `pnpm rt:capture`: save real static zips and real-time snapshots into `data/fixtures/`.
- GTFS static loader in `packages/gtfs` with validation and versioning (§4.2, §4.3).
- Poller following the §4.1 polling rules; in-memory real-time state; staleness detection.
- Feed logger writing `rt_observations` (§4.4), running in production.

Done when
- The static feed loads into Postgres from a real zip, and a bad zip is rejected while the
  previous version stays live (test).
- Service-day, past-midnight and holiday cases from §4.2 have tests built on real fixtures.
- Production has been logging observations for at least an hour and the row count is growing.
- `/status` reports feed freshness and static version.

### M2. Campus data (day 2–3) — needs H5, H6

Tasks
- `packages/campus`: `buildings.json`, `building_stops`, `academic-calendar.json`, with zod
  schemas and loaders (§4.5). Keyed by `campus_id`.
- A script that proposes candidate stops and walking minutes per building for a founder to
  correct.
- `GET /campus/:id`.

Done when
- Every building has at least one stop per direction of travel, or is listed in
  `docs/OPEN_QUESTIONS.md`.
- A founder has confirmed the building list (or the unverified rows are flagged in the data).
- Term, reading-week and holiday lookups have tests.

### M3. Devices, API and the security baseline (day 3–4)

Tasks
- Device creation and bearer-secret auth (§10.3). Tables from §7.3 with `ON DELETE CASCADE`.
- Routes from §7.2 for settings, places, schedule items, stops, departures, alerts.
- zod on every request and response; size limits; rate limits; error shape.
- The authorisation matrix test (device A cannot touch device B) covering every route.

Done when
- Every Phase 1 route in §7.2 exists with happy-path, validation and auth tests.
- The authorisation matrix runs in CI and fails if a route is added without a row.
- Deleting a device leaves zero rows that reference it (test).

### M4. Commute planner (day 4–6)

Tasks
- Pure functions in `packages/gtfs`: direct and one-transfer search, campus blocks, primary /
  backup / safe choice, return trip, walk-instead hint (§5.1, §5.2).
- Nightly and on-change planning job; `commute_plans` persistence; `NO_ROUTE` handling.
- `GET /today`.

Done when
- Tests written first, on real fixtures, cover: direct trip, one transfer, no route,
  back-to-back classes, a three-hour gap, a holiday, reading week, a class after the last bus.
- For a sample schedule and stop, `/today` returns a plan a founder agrees is the bus they
  would actually take.
- Engine coverage is at least 90% of lines.

### M5. Live monitor and notifications (day 6–8)

Tasks
- Monitor loop and state machine (§5.3); "I missed it" (`POST /plans/:id/missed`).
- Notifier with every rule in §5.4: idempotency, hysteresis, caps, expiry, replace-not-stack,
  quiet hours, channels, receipts.
- Degraded modes (§5.5).
- `pnpm rt:replay`: replay harness with a fake clock.

Done when
- Every case in the §5.6 list is a replay test asserting the exact notifications sent.
- A restart in the middle of a commute resumes without a duplicate or a missed alert (test).
- A real phone receives a heads-up and a leave-now for a real upcoming bus.

### M6. App foundations and onboarding (day 7–9)

Screens: `01-welcome`, `02-home-stop`, `03-upload-timetable`, `04-check-classes`,
`05-turn-on-alerts`.

Tasks
- Theme tokens and the shared components from `docs/DESIGN.md` (buttons, cards, pills, hero
  split, timeline, list rows, stepper, toggle, tab bar). Fonts loaded and bundled.
- Navigation: onboarding stack, then four tabs (Today, Schedule, Stops, Settings).
- Onboarding flow wired to the API. Stop search on the device from `GET /stops`; "stops near
  me" computed on the device.
- Manual class entry and edit (not designed: build from components; see `docs/DESIGN.md`).
- Notification explainer, permission request and test alert.
- Strings file; accessibility labels; large-text layouts.

Done when
- A new user can go from first launch to a confirmed schedule and a test notification on iOS
  and Android, with the timetable upload step falling through to manual entry.
- Adding five classes by hand takes under two minutes.
- Screens match the references at default text size, and remain usable at the largest
  accessibility text size and with a screen reader.
- The founders have seen the undesigned screens.

### M7. Daily screens (day 9–10)

Screens (Phase 1 parts only; see the table in `docs/DESIGN.md`): `06-today`, `07-trip`,
`09-missed-bus`, `10-stops`, `11-settings`, `16-schedule`.

Tasks
- Today: next commute hero, backup, skip, later today, service alert when one applies.
- Trip detail with timeline, "I missed it", skip. Missed-bus re-plan screen.
- Schedule by day with skip and pause. Stops with next departures (live or scheduled, always
  labelled). Settings: timing, alerts, quiet hours, lock-screen class names, data.
- "Was this alert right?" prompt after a trip and as a notification action.
- Offline view of the last known plan; clear error and empty states.

Done when
- Every control on these screens either works or is absent. Nothing from Phase 2 or 3 is
  visible (no "Where to?", coffee card, ad banner, Ride mode, insights). The Map tab, "Where's my
  bus?" and reliability figures are built and ship at launch (DECISIONS 2026-12-25).
- Live versus scheduled times are labelled everywhere and never by colour alone.
- Maestro flows pass for onboarding, add a class and skip today.

### M8. Timetable import (day 8–10, alongside M6–M7) — needs H4

Tasks
- Fixtures from the real samples. On-device PDF text extraction (§6); screenshots are not
  supported (founder decision 2026-12-03).
- Parser to structured items with a confidence per field; building-code matching with aliases.
- Preview with flagged fields; file size and page caps; the file is discarded after parsing
  and never uploaded (§10.5).

Done when
- Every sample parses with all classes found, or the misses are flagged in the preview and
  listed in the report.
- Unrecognised buildings are flagged, never guessed (test).
- A corrupt file, a 50 MB file and a PDF of something else all fail safely to manual entry.

If H4 has not arrived by the time M7 is done, ship M10 with manual entry only and add M8 as the
first update.

### M9. Privacy, safety and demo mode (day 11–12) — needs H7

Tasks
- Delete my data and export (§9); nightly retention job with tests for every row of the §9 table.
- Demo mode: sample schedule, simulated feed, "send test alert now" (§12.1).
- About screen with the §11 disclaimer, data source, privacy policy and support links.
- Permission-denied states for notifications, location and photos.
- Accessibility pass (§8).

Done when
- Delete removes every server row for the device and clears local storage (test, and by hand).
- Retention tests pass against a database seeded with expired rows.
- A person who has never seen the app can trigger a demo alert from the written instructions.

### M10. Release gate and submission (day 13–14) — needs H7, H8

Tasks
- Two mornings of real commutes by two founders; fix what they find; freeze.
- `docs/SECURITY_REVIEW.md`: MASVS and API Top 10 walk-through (§10.7).
- Store assets, listing text, privacy answers, review notes (§12.1–12.3), all derived from §9.
- Run the §12.0 release gate on both platforms and record it.
- Submit to App Review. Apply for Play production when the closed test qualifies.

Done when
- Every line of §12.0 is ticked with evidence.
- Both founders reached class on time using only the alerts, on both mornings, or the misses
  are understood and fixed.
- Builds are submitted, or the remaining blocker is a store wait that is written down.

### If time runs short

Cut in this order: walk-instead hint, timetable recognition polish (manual entry must work),
return trip. Never cut: one-transfer trips, idempotent notifications, live-versus-scheduled
labelling, delete my data, demo mode, the authorisation matrix.

---

## Phase 2: after launch (roughly weeks 3–8)

Build in this order. Each item is its own set of PRs and its own store update where store
answers change (§12.4). Items marked with a gate do not start until the gate is met.

| # | Item | Features | Screens | Gate |
|---|---|---|---|---|
| P2-1 | **Next (founder, 2026-12-23; may start before M10).** Reliability stats and reliability-weighted bus choice | F2, F12 | parts of `07-trip`, `10-stops` | At least three weeks of logged observations |
| ~~P2-2~~ | **Dropped 2026-12-23 (founder).** Full-bus reports and warnings | F11 | `10-stops` | Check §4.1 item 6 first: if the feed has occupancy, use it |
| ~~P2-3~~ | **Dropped 2026-12-23 (founder).** Exam mode | F13 | not designed | Sample exam timetables |
| P2-4 | Last-bus warning (night-before summary dropped: DECISIONS 2026-12-08). **Server built 2026-12-08** (DECISIONS 2026-12-08 "Last-bus warning"); defaults await founder sign-off | F7 | — (push only) | |
| P2-5 | Weather buffer (ECCC open data, founder decision 2026-12-08). **Built 2026-12-08** (DECISIONS 2026-12-08 "Weather buffer"): extra walking minutes when rain or snow is forecast, applied in the live monitor; defaults await founder sign-off; "prefer less walking" left out | F10 | — (a line on Today and the heads-up) | |
| P2-6 | Commute insights from alerts and feedback | F12 | `12-insights` | Trip history retention added to the privacy policy |
| P2-7 | Share an arrival link | F14 | not designed | §10.5 share-link rules |
| P2-8 | Live map tab and "Where's my bus?" | F3 | `19-map`, `08-wheres-my-bus` | H9; provider approved; location in store answers |
| P2-9 | Trip planner | F4 | `20-plan`, `21-plan-results`, `22-plan-trip` | H9; quotas and kill switch tested |
| P2-10 | Coffee and food stops | F15, F5 | `13`, `14`, `17`, `18`, cards on `06` and `16` | H10 |
| P2-11 | Partners, deals and banner ads | §2.6 | `15-partner-deal`, sponsored rows, banner on `06` | H11; "contains ads" declared; ratings redone |

**Before P2-8 (map) or P2-9 (planner) starts:** write the provider comparison with current
prices that the founders asked for on 2026-12-04 (OPEN_QUESTIONS Q9) and wait for their pick.
The founders know both features are planned for this phase; a co-founder asked about them after
the first phone demo.

Done-when for every Phase 2 item: tests for the new logic; the authorisation matrix extended;
the §9 table, privacy policy and store answers updated in the same change if any data is new;
§12.0 run before the store update; nothing from the launch build is slower or less reliable.

---

## Phase 3: Ride mode (after Phase 2)

Gate for the whole phase: H12, and the §10.7 "before Phase 3" review.

| # | Item | Screens | Notes |
|---|---|---|---|
| P3-1 | Ride mode at the "While using" level: start from the app or the leave alert, boarding detection, end on arrival | `23-ride-permission`, `24-ride-walking`, `25-ride-on-bus`, `26-ride-arrived` | Ships as its own release (§12.4) |
| P3-2 | On-trip alerts and automatic switch to the backup | `25-ride-on-bus` | |
| P3-3 | Learned walking speed and measured insights | `26-ride-arrived`, `12-insights` | On the device where possible (§9) |
| P3-4 | "Always" level: boarding detected with the app closed | `23-ride-permission` | Separate release; Play background-location review; must degrade to P3-1 if refused |
| P3-5 | Rider positions improving bus locations | — | §10.5 plausibility rules |
| P3-6 | Friends | not designed | Needs its own privacy design first |

---

## Reporting template

Use this at the end of every milestone.

```
Milestone: M_
Built: …
Checks run: pnpm typecheck / lint / test → results; other commands → results
Done-when list: each line, met or not
Not done, and why: …
Blocked on a human: …
New decisions (also in docs/DECISIONS.md): …
Next: …
```
