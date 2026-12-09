# Open questions

Things a Claude session cannot settle alone. Move an item to `DECISIONS.md` when it is answered.

## Founders need to decide

| # | Question | Needed by | Notes |
|---|---|---|---|
| Q1 | Is the name "Bustle" final? | M0 (bundle ID), M10 (listing) | Bustle is an established media brand; check trademarks and both stores. A co-founder's feature list used "Campus Transit", which sits close to LTC's official app, "Transit" |
| Q2 | Who enrols in the Apple and Google programmes, as an individual or an organisation? | M0 | Decides the seller name shown, and whether Play's 14-day closed test applies |
| Q3 | Hosting provider and region; domain | M0 | Canadian region preferred |
| Q4 | Confirm the stack (Expo, TypeScript, Fastify, Postgres) | M0 | Change it now or not at all |
| Q6 | Who writes and reviews the privacy policy and terms? | M9 | Not legal advice in this repo; have it reviewed |
| Q7 | Confirm the launch defaults in `DECISIONS.md` (four tabs, light theme only, no accounts) | M6 | |
| Q8 | Welcome screen says "no tracking". Change it when location features ship? | Now (location on trips, 2026-12-07) | The app's Welcome already says only "No account, no email"; "no tracking" stays out now that a position is sent around trips. Founders confirm the wording |
| Q9 | Map, address-search and walking-directions providers, and the monthly budget | P2-8, P2-9 | Usually paid or rate-limited. **Founder request 2026-12-04:** before P2-8 or P2-9 starts, Claude writes a comparison (Google Maps, Mapbox, OpenStreetMap-based options and any other serious candidate) with current prices at our expected usage, free tiers, data and display terms, privacy, app size and native-code impact, and 16 KB page support, so the founders can pick. Do not choose a provider without it. **Written 2026-12-07: `docs/MAPS_PROVIDERS.md`** (prices, terms, privacy, app impact, a recommendation and six decisions for the founders). **Decided 2026-12-07: the open-source (OpenStreetMap) option; MapLibre approved** (DECISIONS 2026-12-07). Still open: hosted vs self-hosted, the budget and kill-switch quota, each paid service, the 30-address test |
| Q10 | Source of off-campus café and restaurant data | P2-10 | OpenStreetMap with attribution, or a paid places service |
| Q11 | Ad categories allowed; partner contract terms; who sells | P2-11 | Default excludes alcohol, cannabis, vaping, gambling |
| Q12 | Comfortable asking for "Always" location, knowing a store may refuse it? | Phase 3 | The app must work without it either way |
| Q13 | Ask the Registrar (through the USC) for a per-term timetable file? | Any time | Would make a course picker possible and reduce reliance on uploads |
| Q14 | Talk to 20–30 off-campus students about what makes them miss buses | Before Phase 2 | Decides the order of Phase 2 |
| Q31 | No branch protection on bustle-v2 `main`: GitHub needs Pro (about US$4/month) or a public repo for protection/rulesets on a private personal repo (§10.4 "CI must pass to merge"). Upgrade? | Now | Until then, only PRs merged after green CI |
| Q34 | Detours are only found at monitor time: the 03:00 plan can pick a stop LTC is skipping all day (2026-11-30: DUNDWEL2 skipped on every route 02 trip all evening). Should planning read current LTC alerts / skipped stops and avoid them? | Phase 1 polish or Phase 2 | Today the student gets one "No bus gets you there" message at monitor start |
| Q40 | The Draft My Schedule PDF sample has no building or room for any class. Is there another export (list view, "class details", Student Center "My Class Schedule") that shows locations? If not, the import preview asks the student to pick a building for each course once | M8 | The parser can read course, component, term, days and times from the grid; building is what the planner needs |

## To verify in the build (replace the VERIFY notes in docs/SPEC.md as you go)

- LTC feeds: the nine questions in §4.1 (HTTPS, update interval, trip ID matching, time
  fields, cancellations, occupancy, alert entities, past-midnight times, static refresh).
- Draft My Schedule timetable formats, from real samples (§6): one PDF sample so far (DECISIONS
  2026-12-03), which shows no building or room.
- Western building codes and locations (§4.5). The seed list in `CLAUDE.md` is from memory.
- 2026–27 term dates, reading weeks and exam periods (§4.5).
- What late-night services the USC currently runs (§2.4, later ideas).
- Campus eatery list and opening hours each term (§2.5).
- Current store requirements on the day of each submission (§12): required Xcode and SDK,
  Play target API level, 16 KB support of every native module, location and foreground-service
  policies before Phase 3.
- Whether Western's OWL (Brightspace) calendar feed is enabled and contains class times. If it
  does, it could become another import route.
