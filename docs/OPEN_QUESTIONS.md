# Open questions

Things a Claude session cannot settle alone. Move an item to `DECISIONS.md` when it is answered.

## Founders need to decide

| # | Question | Needed by | Notes |
|---|---|---|---|
| Q1 | Is the name "Bustle" final? | M0 (bundle ID), M10 (listing) | Bustle is an established media brand; check trademarks and both stores. A co-founder's feature list used "Campus Transit", which sits close to LTC's official app, "Transit" |
| Q2 | Who enrols in the Apple and Google programmes, as an individual or an organisation? | M0 | Decides the seller name shown, and whether Play's 14-day closed test applies |
| Q3 | Hosting provider and region; domain | M0 | Canadian region preferred |
| Q4 | Confirm the stack (Expo, TypeScript, Fastify, Postgres) | M0 | Change it now or not at all |
| Q5 | Which on-device text-recognition library for screenshots? | M8 | Native code: needs approval and a 16 KB check |
| Q6 | Who writes and reviews the privacy policy and terms? | M9 | Not legal advice in this repo; have it reviewed |
| Q7 | Confirm the launch defaults in `DECISIONS.md` (four tabs, light theme only, no accounts) | M6 | |
| Q8 | Welcome screen says "no tracking". Change it when location features ship? | Phase 2 | Suggested: drop "no tracking", keep "No account, no email" |
| Q9 | Map, address-search and walking-directions providers, and the monthly budget | P2-8, P2-9 | Usually paid or rate-limited |
| Q10 | Source of off-campus café and restaurant data | P2-10 | OpenStreetMap with attribution, or a paid places service |
| Q11 | Ad categories allowed; partner contract terms; who sells | P2-11 | Default excludes alcohol, cannabis, vaping, gambling |
| Q12 | Comfortable asking for "Always" location, knowing a store may refuse it? | Phase 3 | The app must work without it either way |
| Q13 | Ask the Registrar (through the USC) for a per-term timetable file? | Any time | Would make a course picker possible and reduce reliance on uploads |
| Q14 | Talk to 20–30 off-campus students about what makes them miss buses | Before Phase 2 | Decides the order of Phase 2 |
| Q15 | Confirm the API rate limits: 600/min per IP, 120/min per device, 20 device creations per IP per 10 min, 20 feedback posts per device per hour | M10 | Chosen without traffic data (DECISIONS.md 2026-11-25 M3). Per-IP is loose because campus Wi-Fi shares addresses |
| Q17 | Behind the host's proxy, set Fastify `trustProxy` so per-IP limits see real client IPs | M0 deploy (H1) | Otherwise every user shares the proxy's limit |
| Q18 | Planner defaults: never suggest arriving more than 90 min early; the bus home may end at any stop within 150 m of a home stop; "tonight" ends at 04:00 | M4 sign-off | DECISIONS.md 2026-11-25 (M4) |
| Q19 | Should exams and custom items follow the same term and closure rules as classes (e.g. no alerts in reading week)? | M4 sign-off | Exams usually fall outside class weeks, so probably not for exams |
| Q20 | §9 deletes a device after 180 days inactive, but `last_seen_at` moves only when the app calls the API. A zero-touch student who never reopens the app is deleted mid-year while still relying on alerts. Should a sent alert, or a background refresh from the app, count as activity? | Before launch | Retention job (`jobs/retention.ts`) applies the rule as written today |
| Q21 | Retention for `skips` (no §9 row yet). Proposed: purge a skip once its date is 30 days past | M9 sign-off | Not built; single-class skips go with the class |
| Q22 | Keep route, stop and scheduled time on feedback rows for the 12 months after they are unlinked? Without them a kept row is only a verdict and a timestamp | M9 sign-off | New data field: needs §9, privacy policy and store forms |
| Q23 | "30 days" counted as calendar days on the Toronto clock (job runs nightly at 04:00, so a row may stay up to a day longer). OK? | M9 sign-off | One constant to change in `RETENTION` |
| Q24 | iOS keeps Keychain items after uninstall, so a reinstall reuses the old device and its server data, against §10.3 ("reinstalling creates a new device"). Fix: a first-run marker in normal app storage, which needs `expo-file-system` or AsyncStorage (new dependency; same one would let the stop list persist between launches). Approve? | M6 | DECISIONS 2026-11-25 (M6 API client) |
| Q25 | Tab icons: the designs draw them as SVG, which needs `react-native-svg` (native code, needs approval). Tabs show text labels until then. Approve, or keep text? | M6 | |
| Q26 | The active tab in the design is marked by colour alone (accent vs muted, about 1.2:1), which §8 forbids. Built with a small accent bar above the active label plus heavier weight. OK? | M6 | See the dev gallery (Settings, development builds only) |
| Q27 | Time library on the phone. §8 says one library (Temporal, wrapped in `packages/shared/time`), but Hermes may not ship Temporal. Mobile class entry uses `Intl`/`Date` for "today" instead, which is two patterns. Approve a Temporal polyfill so mobile uses the shared wrapper (preferred), or allow `Intl` for date-only code on the phone? | M6 | Check on a device build whether Hermes has Temporal first. Mobile tests run on Node, which has it, so a Temporal call can pass tests and still crash on the phone |
| Q28 | Classes typed by hand run from today for 16 weeks until the academic calendar exists (H6). OK? | M6 | Shown and editable on the form; a late-term class could alert into the break |
| Q29 | Typed times without am/pm: a start of 8–11 is morning, 12–7 afternoon; an end is the first matching time after the start. Right for Western's timetable? | M6 | |
| Q30 | The app parses server responses with the shared strict schemas, so any new response field (e.g. `monitor` in `/v1/today`, PR #9) makes older app builds reject the whole answer, which breaks §7.2 "additive changes". Recommended: the app parses responses with non-strict (strip) schemas; the server stays strict on requests. OK? | Before the first store build | Nothing has shipped, so nothing breaks yet |
| Q31 | No branch protection on bustle-v2 `main`: GitHub needs Pro (about US$4/month) or a public repo for protection/rulesets on a private personal repo (§10.4 "CI must pass to merge"). Upgrade? | Now | Until then, only PRs merged after green CI |
| Q32 | "Leave now" can be skipped. If the live prediction jumps earlier between two 30 s polls so that `leave_at` is already more than 60 s past, the student gets heads-up then "Too late", never "Leave now" (§5.3 as written; seen in real data 2026-11-30, PR #19). Send "Leave now" anyway whenever `leave_at` passed during the last poll interval and the bus is still catchable at a run? | Before launch | Current behaviour follows §5.3 literally |
| Q33 | After a quiet switch to a later bus, the heads-up shows the arrival time ("arrive NS 7:25") but not that it is after class starts (7:15). Add "(10 min late)" to any alert whose arrival is after class start, as the backup line already does? | Before launch | Wording change in `alert-text.ts` only |
| Q34 | Detours are only found at monitor time: the 03:00 plan can pick a stop LTC is skipping all day (2026-11-30: DUNDWEL2 skipped on every route 02 trip all evening). Should planning read current LTC alerts / skipped stops and avoid them? | Phase 1 polish or Phase 2 | Today the student gets one "No bus gets you there" message at monitor start |
| Q35 | After "Leave now", a bus that slips ≥ 3 min later still gets an update, worded with a leave time already past. Real data 2026-12-02 (route 02, Dundas at Maitland): "Leave now · Route 2 in 5 min" at 2:48, then at 2:52 "Leave at 2:50 · 3 min late · Route 2 at 2:55". Keep these updates (the student is probably at the stop) but reword them, e.g. "Route 2 now at 2:55 · 3 min late", or send none after "Leave now"? | Before launch | §5.4 hysteresis applies in every phase today; the fixture `ltc/2026-12-02-late` stops before this message |
| Q36 | When the bus the student was told about stops serving their stop (skipped or cancelled), the update names it by its timetabled time, because a skipped stop carries no live time. Real data 2026-12-02 (route 02, Dundas at Adelaide): heads-up "Route 2 at 3:08 · 32 min late", then "Route 2 at 2:36 won't stop where you need it · Leave at 3:06 · Take Route 2 at 3:10 instead". Name it by the time last told ("Route 2 at 3:08 won't stop…"), by both, or keep the timetable time? | Before launch | Test `replay-skip-transfer.test.ts` pins today's wording; the fix would carry the last told departure into the message |
| Q37 | The 4-pushes-per-commute cap (§5.4) can hold back the news that the bus is cancelled. Real data 2026-12-02 (route 13, White Oaks Mall): heads-up at 3:56, "Leave at 4:12 · 14 min late" at 4:03, "Leave at 4:17 · 19 min late" at 4:09, then the bus is cancelled at 4:09:31. That update would be the 4th push with "Leave now" still owed one, so it is held, as are two more ("Leave at 4:44", "Too late… take 5:01"). The student, told to leave at 4:17, next hears "Leave now · Route 13 in 6 min" at 4:55, for another bus. Should a switch away from a cancelled, skipped or missed bus always be sent (outside the cap), or should "moved" updates stop earlier to keep room for it? | Before launch | Test `replay-cancel-layover.test.ts` pins today's behaviour (held, cap) |
| Q38 | When the planned bus is cancelled, the monitor promotes the backup picked from the timetable at 03:00, even when live data shows another bus getting there sooner. Real data 2026-12-02 (route 13, Wellington at Horton): on the 4:09 cancellation the student was moved to the 4:40 bus (live 5:09, at Delaware Hall door 5:35), while the 5:00 bus was live at 4:57 (door 5:28) and the 4:55 at 5:04 (door 5:32). Search again with live times on a cancellation (§5.3 allows "promote the backup (or search again)")? | Before launch | Planner and monitor change; the replay test pins today's choice |
| Q39 | A backup with no live data is shown without the "scheduled time, no live data" label, e.g. "Leave now · Route 2 in 10 min · backup 5:51 (3 min late)" where 5:51 is the timetable (real data 2026-12-02, route 02 at Argyle Mall). §5.5 says never present a scheduled time as live; it is not called live here, but nothing says it is not. Label it ("backup 5:51 scheduled")? | Before launch | Wording change in `alert-text.ts` only |

## To verify in the build (replace the VERIFY notes in CLAUDE.md as you go)

- LTC feeds: the nine questions in §4.1 (HTTPS, update interval, trip ID matching, time
  fields, cancellations, occupancy, alert entities, past-midnight times, static refresh).
- Draft My Schedule timetable formats, from real samples (§6).
- Western building codes and locations (§4.5). The seed list in `CLAUDE.md` is from memory.
- 2026–27 term dates, reading weeks and exam periods (§4.5).
- What late-night services the USC currently runs (§2.4, later ideas).
- Campus eatery list and opening hours each term (§2.5).
- Current store requirements on the day of each submission (§12): required Xcode and SDK,
  Play target API level, 16 KB support of every native module, location and foreground-service
  policies before Phase 3.
- Whether Western's OWL (Brightspace) calendar feed is enabled and contains class times. If it
  does, it could become another import route.
