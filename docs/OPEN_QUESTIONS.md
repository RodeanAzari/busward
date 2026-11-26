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
| Q16 | Reinstalling the app creates a new device; the old one keeps the same push token and schedule, so the phone would get alerts twice. Rule? | M5 | Suggested: when a push token is registered, clear it from any other device; the old device then expires after 180 days inactive |
| Q17 | Behind the host's proxy, set Fastify `trustProxy` so per-IP limits see real client IPs | M0 deploy (H1) | Otherwise every user shares the proxy's limit |
| Q18 | Planner defaults: never suggest arriving more than 90 min early; the bus home may end at any stop within 150 m of a home stop; "tonight" ends at 04:00 | M4 sign-off | DECISIONS.md 2026-11-25 (M4) |
| Q19 | Should exams and custom items follow the same term and closure rules as classes (e.g. no alerts in reading week)? | M4 sign-off | Exams usually fall outside class weeks, so probably not for exams |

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
