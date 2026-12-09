# CLAUDE.md — Bustle (working name)

A zero-touch commute alarm for Western University students in London, Ontario.
The student imports their class schedule once and picks a home bus stop. From then on the app
pushes "leave at 8:41 for the 8:49 Route 2" before each trip to campus, adjusted by London
Transit (LTC) live data. No daily interaction is needed.

This file is the source of truth for any Claude Code session working in this repo. Read it
fully before writing code. Where it says **VERIFY**, the fact was not confirmed when this file
was last revised (2026-11-18); confirm it, then replace the note with what you found.

**Read in this order:** this file → `docs/PROGRESS.md` (where the build stands and what to do
next) → `docs/BUILD_PLAN.md` (what to build next and how to know
it is done) → `docs/DESIGN.md` and `design/` (what it looks like) → `docs/OPEN_QUESTIONS.md`
(what is blocked on a human).

"Bustle" is the current pick, pending a trademark and app store check (Bustle is also an
established online media brand). Do not put "Western", "UWO", "Mustangs", "LTC" or "London
Transit" in the app name, icon or bundle ID (see §11 Legal and branding).

---

## 1. How to work in this repo

- The founders own all product, privacy and store decisions. You build; they decide.
- **Build in phase order.** Work through `docs/BUILD_PLAN.md` one milestone at a time. The
  designs show the whole product across three phases; do not build a later-phase feature
  because a screen for it exists (§16 says which parts of each screen belong to which phase).
- **Ask before you:** add a paid service, add a dependency over ~50 kB or with native code,
  collect any new data field, change anything in §9 Privacy or §10 Security, change store
  listing text, or delete data/migrations.
- **Never:** ask users for Western credentials, scrape anything behind Western's login, commit
  secrets, invent the shape of LTC data (capture real fixtures instead), use LTC or Western
  logos, or add third-party analytics, ad-network or tracking SDKs. (Directly sold partner
  placements and banners are allowed under §2.6.)
- **Update `docs/PROGRESS.md` at the end of every session** (and at each milestone checkpoint).
  Keep only what a future session needs: the current milestone and state, environment
  gotchas, what is waiting on founders, known issues, and the next steps in order. Rewrite it;
  don't append a log. Remove anything finished or no longer true. History belongs in git and
  `docs/DECISIONS.md`.
- Keep `docs/DECISIONS.md` (dated, one paragraph each) and `docs/OPEN_QUESTIONS.md` current. Keep
  `docs/SERVICES.md` (outside services and accounts, and what to change before store
  submission) current in the same PR that adds or changes a service.
  When you resolve a **VERIFY** item, record the answer in DECISIONS.md and edit this file.
- "Done" means: typecheck, lint and tests pass; new logic has tests; no new warnings; the
  change is described in the PR in plain language. Never report work as done without running
  the checks.
- Prefer small PRs, one concern each. Conventional Commits (`feat:`, `fix:`, `chore:` …).
- **Keep 2–3 sessions building in parallel** (founder decision 2026-11-25). The lead session
  hands independent parts of the build to agents in separate git worktrees, each on its own
  branch, then reviews and merges their work. Pick parts that touch different files (a pure
  package module, one API route, one migration) so merges stay simple. Use a single session only
  when there is a reason, for example one change everything else depends on, or nothing
  independent left to hand out; say why in `docs/PROGRESS.md`.
- If a requirement here conflicts with what a founder says in the session, the founder wins;
  note the change in DECISIONS.md.

---

## 2. Product

### 2.1 Positioning (why this exists)

LTC's official app is Transit, free in London under a one-year pilot that began 2026-08-19.
Transit can plan a trip to a calendar event and its GO mode sends "Leave now" alerts, but the
rider has to open the app and start each trip, and GO only starts for trips leaving within 60
minutes. The map and trip planner are supporting features; they are not where we win. We win on:

1. **Zero touch.** Alerts arrive without opening the app.
2. **Western-specific knowledge.** Building codes, the right stop for each building, walking
   time on campus, term dates, reading week, exam period.
3. **Reliability memory.** We log the live feed all term and tell students which trips are
   actually dependable.

These three stay the priority. The founders have since chosen a broader feature set (live map,
planner, personalisation, crowdsourcing, social). Those ship in later phases (§2.4) and must
never delay or degrade the zero-touch alerts.

### 2.2 Target user

Upper-year undergraduates living off campus who bus to class. Every full-time undergraduate
already has an LTC pass on their Western ONECard, so there is no fare problem to solve.
First-years in residence are not the target. Fanshawe students are a later expansion.

### 2.3 Core user flow

1. Open app → one screen explaining what it does → no sign-up, no email.
2. Pick home stop (search by name/number, or "stops near me" computed on the device).
   Set "minutes to walk to this stop" (default 4).
3. Add schedule: upload the PDF of the Draft My Schedule timetable, or type
   classes in. Confirm a preview.
4. Explain notifications, then request permission. Send a test notification.
5. Done. Home screen shows today's commutes. The user can close the app for the term.

### 2.4 Feature list

The founders agreed a list of 15 user features (F1–F15). **All are in scope.** They ship in
three phases so the launch build stays small and collects no location on our servers.

| F | Feature | Phase 1: launch (2 weeks) | Phase 2: weeks 3–8 | Phase 3: Ride mode and beyond |
|---|---|---|---|---|
| F1 | Class schedule import | PDF upload + manual entry; days, times, building, room | Exam timetable import | |
| F2 | Departure recommendations | Full (§5) | Reliability-weighted bus choice | Uses learned walking speed |
| F3 | Real-time bus tracking | Live arrivals at the student's stops | Live map tab: the student's bus, route, stops and (with location) their own position | Positions improved by rider reports |
| F4 | Smart route planning | Home stop → class building, direct or one transfer | Address-to-address trip planner: any address, leave now / leave at / arrive by; preferences (§2.7) | |
| F5 | Campus building navigation | Building codes → nearest stop + walking minutes | Walking route from the stop to the building (hand off to the phone's maps app first; in-app map later) | |
| F6 | Personalized commuting | User-set walk time and buffers | Remembers choices made in the app (skips, backups taken, preferred route) | Learns walking speed and habits from Ride mode |
| F7 | Notifications and alerts | Heads-up, leave now, updates for delays, cancellations, broken transfers | Last-bus warning (night-before summary dropped, founder decision 2026-12-08) | On-trip alerts: "transfer here", "get off next stop" |
| F8 | Missed-bus recovery | Automatic re-plan when the bus is late or cancelled; backup bus; **"I missed it" button** | Alternative stops and walking connections | Detects a missed bus automatically |
| F9 | Return-trip planning | From the class schedule | | Timed to typical behaviour |
| F10 | Weather-aware routing | | Rain/snow time buffer; prefer less walking in bad weather | |
| F11 | Crowdsourced bus tracking | | One-tap "bus was full / passed me" reports | Location contributed while riding |
| F12 | Commute and attendance insights | | Insights from alerts and feedback taps (on-time vs late counts, usual leave times) | Measured door-to-door times and late-arrival trends |
| F13 | Examination mode | | Yes: separate schedule, bigger buffer, most reliable route | |
| F14 | Social commute coordination | | Share an arrival-time link | Friends see each other's planned arrivals and coordinate |
| F15 | Coffee and food stops | | "Want to grab a coffee / a bite?" with nearby options ranked by added time, added to the trip (§2.5) | Ranked from the student's actual position |

**Phase 1 checklist (required for launch)**

| # | Feature | Notes |
|---|---|---|
| 1 | Leave alerts | Heads-up ("leave in 10 min") and "Leave now", from live data (§5). |
| 2 | Backup bus | Every alert names the next option and what it costs ("you'd be 6 min late"). |
| 3 | "I missed it" | One tap in the app or on the notification promotes the backup and re-plans. |
| 4 | Campus blocks | Back-to-back classes produce one commute, not one per class (§5.2). |
| 5 | One-transfer trips | Direct-only routing is not enough for some students. |
| 6 | Return trip | Before the last class ends: next buses home plus tonight's last bus. |
| 7 | Service alerts | LTC alerts and detours, filtered to the user's routes only. |
| 8 | Skip / snooze / pause | "Skip today", "skip this class this week", "pause until <date>". |
| 9 | Term awareness | No alerts on holidays, reading week, or outside term dates. |
| 10 | Walk-instead hint | If walking beats the next viable bus door to door, say so. |
| 11 | Schedule import | PDF upload and manual entry (§6). |
| 12 | Feedback tap | "Was this alert right?" (yes / bus late / bus full / bus never came). |
| 13 | Demo mode | Simulated schedule and feed for store reviewers and off-hours testing (§12). |
| 14 | Delete my data | One tap, immediate, server-side (§9). |

**Phase 2 notes**

- **Reliability stats** need weeks of logged data, so the logger ships on day 1 (§4.4).
- **Live map (F3)** is a main tab (Today, Schedule, Map, Stops, Settings). It shows the
  student's bus, route, stops and campus building, with filter chips for "My bus", "My stops"
  and "Coffee". It is not a city-wide all-routes map. The maps provider needs founder approval
  (cost and data terms).
- **Planner (F4)** is a full address-to-address planner (§2.7), reached from a "Where to?" bar
  at the top of Today.
- **Insights (F12)** need a per-trip history kept longer than the operational logs (§9).
- Also in Phase 2: custom recurring destinations (work, gym), lock-screen widget / Live Activity.

**Phase 3: Ride mode (founder decision 2026-11-16: automatic)**

F6, F8 (automatic detection), F11 (location), F12 (measured) and the on-trip alerts in F7 all
need to know where the student is during a trip. They are delivered through Ride mode.

- **On by default once location is granted.** The app asks for location for the live map and
  planner. If it has not been granted when a location feature is first used, show the in-app
  explanation screen, then the system prompt. The base app must stay fully usable if the
  student says no.
- **Starts by itself.** Ride mode begins automatically when the app detects the student has
  boarded their planned bus (their position tracks the bus's live position after the stop).
  Show "Looks like you're on the bus" with a one-tap "Not on it" correction. Manual
  "Start trip" and "End trip" buttons remain on the trip and Ride mode screens.
- **Ends by itself** on arrival, or after 90 minutes, or on "End trip".
- **Two permission levels, both supported:**
  - *While using the app:* Ride mode starts when the student opens the app or taps their leave
    alert around trip time, then detects boarding. Android: a location-type foreground service
    started from that action.
  - *Always:* boarding is detected with the app closed. This needs "Always" on iOS (a second
    prompt after "While using"; iOS does not offer it first) and `ACCESS_BACKGROUND_LOCATION`
    on Android, which requires Play's background-location declaration and review. Never make
    "Always" a condition for any other feature.
- **Only around trips.** Collect location only inside a window around a planned or started
  trip (from 20 minutes before the leave time until arrival). Never all day.
- **Screens:** permission explainer; walking to the stop; on the bus (stops remaining, "alert
  me one stop before"); arrived (door-to-door time, "how full was the bus?", what was learned).
- **If the student will miss the bus,** switch to the backup automatically and say so.
- Raw location points are turned into anonymous bus observations and then deleted (§9).
- Do not ship Ride mode until the privacy policy and both store privacy answers are updated
  and a founder has signed them off.

**Later ideas (unscheduled):** Fanshawe and affiliate campuses via config (§4.5), Apple Watch /
Wear OS, Siri and Assistant shortcuts, more languages (strings are externalised from day 1),
late-night options card linking to USC services (**VERIFY** what USC currently runs).

**Never build:** fare payment or pass storage, pop-up or full-screen ads, ad-network SDKs,
per-user ad targeting, sale or sharing of user data, chat or public social feeds, location
collection outside trip windows, location use for ads. Partner placements,
deals and banner ads are allowed only as §2.6 describes.

### 2.5 Coffee and food stops (F15, Phase 2)

**What the student sees**
- On the way to class: a small card, "Want to grab a coffee?"
- In a gap between classes around lunch or dinner: "Want to grab a bite?"
- **No** dismisses it. **Yes** lists the closest cafés or restaurants, ordered by how much time
  each adds. Picking one adds it to the trip as a stop; "Remove stop" undoes it.

**Where it appears**
- In the app by default: the coffee card on Today, the food card in a gap on Schedule, and an
  "Add a coffee stop" button on the trip screen.
- As a push notification only if the student has switched on "Food and coffee suggestions".
  That toggle is off by default, has its own plain-language consent line, and can be switched
  off in Settings. Apple treats promotional pushes as opt-in only (guideline 4.5.4); treat these
  as promotional. Never send them on the "Leave alerts" channel.

**When to offer (all must be true)**
- There is enough spare time: `slack ≥ added_walk + dwell`, where `slack` is the time between the
  planned arrival and (`class start − arrive_buffer`).
- `dwell` is the time to queue and order: default 6 min for coffee, 25 min for a meal,
  user-adjustable, and overridable per place. Never show a detour without it.
- The place is open at the expected visit time.
- Meal prompts: the gap between classes is at least 40 minutes and overlaps 11:30–13:30 or
  17:00–19:30.
- Not during exam-mode trips, not when the student is already running late, not in quiet hours.
- If the planned bus leaves too little slack, offer the earlier bus instead, at the heads-up: "Take the 8:34 to fit in a coffee." Never offer mid-walk with no slack.

**Wording must stay honest**
- "Adds about 3 min to your walk and about 6 min to order. You'd arrive 5 min before class."
- Say "about". Never say "on time" when the remaining slack is zero or negative; hide the place.

**Ranking**
- By added minutes along the path we already know (campus stop → building, or building A →
  building B). This needs no device location. With Ride mode on, rank from the actual position.
- Show at most five. Ties: open longer first, then alphabetical. Organic results are ranked by
  time only. Paid partner spots are separate and labelled (§2.6).

**Don't nag**
- At most two prompts a day. After three "No" answers in a row for a prompt type, stop asking
  for that type for two weeks. One tap "Don't ask again" in the card.

**Data: `data/campus/places.json`**
- Fields: name, category (`coffee` | `food`), lat/lon, `building_code` if inside a building,
  opening hours per weekday plus dated exceptions, typical dwell, on/off campus, source,
  last-verified date.
- Seed from Western's Campus Eateries listings (eateries.uwo.ca), entered by hand and checked by
  a founder. Hours change for exams, holidays and summer, so **VERIFY** every term and show
  "hours may differ" in the UI.
- Off-campus places: OpenStreetMap (with attribution) or a commercial places API. A commercial
  API needs founder approval first because of cost and display terms.

**Privacy**
- Yes/No history and favourite places stay on the device and are used only to tune prompts.
  The server receives only the stop added to a trip.
- No restaurant or third party receives any user data.

**Build order:** between-classes version first (no bus timing involved), then the on-the-way
version, which needs the walking routes from F5.

### 2.6 Partners, deals and ads (founder decision 2026-11-14; build after F15)

The founders have decided the app will earn revenue three ways. None of this is in the launch
build.

1. **Partner cafés and restaurants.** Paid placement in the coffee and food list (F15).
2. **Deals.** Partner offers shown in the app, e.g. "10% off with code BUSTLE10".
3. **Banner ads.** Paid static banners. **Never** pop-ups, interstitials, full-screen takeovers,
   autoplay video or sound.

**Rules that protect the product**
- **Label everything paid.** Every paid item carries a visible "Sponsored" or "Ad" text label
  next to it (text, not colour alone). Deals show the partner's name, the terms and an expiry date.
- **Honesty beats revenue.** A sponsored place is never shown if it is closed or would make the
  student late. Time estimates are computed the same way for paid and unpaid places. The organic
  list stays ranked by added time; paid spots sit in their own slot (at most one above the list).
- **Where banners may appear:** Today (below the commute card), Schedule, Stops and the food
  list. **Never** in onboarding, on the live trip screen during an active trip, inside or styled
  like a leave alert, or covering any control.
- **Notifications:** no ad or deal is ever pushed unless the student has switched on "Food and
  coffee suggestions" (§2.5). Never on the "Leave alerts" channel.
- **Direct-sold only.** Creatives (image, text, link, label) are served from our own server. No
  ad networks or third-party ad SDKs: they would add tracking, a tracking-permission prompt on
  iOS, and new store privacy answers. Revisit only with founder approval and a privacy review.
- **Contextual, not personal.** Choose what to show from the screen, time of day and campus
  area. Never from an individual's history, schedule or location trail. Never share any user
  identifier with a partner.
- **Reporting to partners:** aggregate counts only (times shown, taps, code reveals), with a
  minimum count before a figure is reported.
- **Promo codes (v1):** a static code shown in the app ("show this at the counter"). No payment
  handling, no accounts. Count "reveal code" taps as the redemption signal.
- **Category limits (default; founders may change):** no alcohol, cannabis, vaping, gambling or
  high-cost credit ads.
- **Engineering:** remote config with a kill switch; an ad that fails to load collapses to
  nothing and never blocks the UI; every creative has alt text; campaigns have start/end dates
  and expire automatically.

**Before any paid item ships**
- Update the privacy policy and both store listings. Google Play requires declaring that the
  app contains ads, which adds a "Contains ads" label to the listing.
- Canadian advertising rules expect paid content to be clearly identified. Founders should
  confirm the labelling and partner contract terms with an advisor.
- Tables: `partners`, `campaigns(placement, creative, starts_at, ends_at)`, `deals`,
  `ad_counts(campaign_id, day, shown, taps, reveals)`. No per-device ad rows.

### 2.7 Trip planner (F4, Phase 2; founder decision 2026-11-16)

A general planner in the style students know from maps apps.

- **Entry:** a "Where to?" bar at the top of Today.
- **Inputs:** From and To accept any address, place name, saved place or "Current location".
  A three-way switch: Leave now / Leave at / Arrive by, with date and time.
- **Results:** up to three transit options plus walk-only. Each shows leave and arrive times,
  duration, legs (walk · route · walk), how early it arrives for "arrive by", and the
  reliability or crowding note for the main bus. Sort chips: Best, Fewer transfers, Less walking.
- **Trip detail:** step-by-step timeline, the backup option, and three actions: "Start trip"
  (Ride mode), "Alert me when to leave" (creates a one-off commute plan in the §5 engine), and
  "Save as a regular trip" (creates a recurring custom destination).
- **Engine:** extend §5 from fixed stop pairs to arbitrary origin and destination: find
  candidate stops within walking distance of each end, then search direct and one-transfer
  trips. Two transfers only if nothing else works.
- **New dependencies (founder approval needed before choosing):**
  - Address search and geocoding (a commercial places API, or an OpenStreetMap-based service
    with attribution and its usage limits).
  - Street walking times and paths (the Phase 1 straight-line estimate is not good enough for
    arbitrary addresses).
  - Call these through our server with caching and rate limits; never embed provider keys that
    can be abused in the app.
- **Scope limit:** LTC buses and walking only. No driving, cycling, ride-hailing or other
  cities.
- **Privacy:** typed addresses are sent to the geocoding provider to be resolved. Do not store
  search history on the server; recent and saved places live on the device. Say so in the
  privacy policy.

---

## 3. Tech stack

Chosen for two developers plus Claude Code moving fast. Change only with founder approval.

| Layer | Choice |
|---|---|
| Language | TypeScript, `strict: true`, everywhere |
| Repo | pnpm workspaces monorepo |
| Mobile | Expo (latest stable SDK; SDK 58 / React Native 0.88 at time of writing), Expo Router, EAS Build + Submit |
| Mobile libs | `expo-notifications`, `expo-secure-store`, `expo-document-picker`, `expo-location` (while-in-use, plus optional background for Ride mode; see §2.4), MapLibre (`@maplibre/maplibre-react-native`) with OpenStreetMap tiles and an OSM-based geocoder via our server (founder decision 2026-12-07; `docs/MAPS_PROVIDERS.md`), an on-device text-recognition module (**VERIFY** choice), TanStack Query, Zustand, zod |
| Server | Node (current LTS), Fastify, zod, pino |
| Database | PostgreSQL, Drizzle ORM + drizzle-kit migrations |
| Jobs | pg-boss (Postgres-backed queue; no Redis) |
| Transit | `gtfs-realtime-bindings` for protobuf; our own GTFS loader in `packages/gtfs` |
| Push | Expo Push Service (wraps APNs and FCM), called over HTTP with `fetch` (no SDK; DECISIONS 2026-11-25) |
| Hosting | One always-on container (poller needs a long-running process; not serverless). Prefer a Canadian region. |
| Weather | Environment and Climate Change Canada open data: London's hourly forecast as JSON from MSC GeoMet, fetched by the server only (P2-5; founder decision 2026-12-08; `docs/SERVICES.md`) |
| Errors | Sentry (or equivalent) with PII scrubbing on; nothing else third-party |
| Tests | Vitest; Maestro for 2–3 end-to-end mobile flows |
| CI | GitHub Actions: typecheck, lint, test on every PR |

Notes:
- Remote push does not work in Expo Go. Use EAS development builds from day 1.
- Before using any Expo/React Native API, check the current docs for the installed SDK.
  These move quickly and training knowledge may be stale.

### 3.1 Repo layout

```
apps/
  mobile/          Expo app
  server/          Fastify API + workers (poller, planner, notifier)
packages/
  shared/          zod schemas, API types, time utilities
  gtfs/            GTFS static loader, trip search, RT merge (pure functions, heavily tested)
  campus/          buildings, building→stop mapping, academic calendar (data + types)
data/
  fixtures/        captured real GTFS zips, RT snapshots and timetable samples (never hand-written)
  campus/          buildings.json, academic-calendar.json, places.json (Phase 2)
design/
  screens/         26 reference screens as plain HTML (open index.html)
  screenshots/     the same screens as PNG
docs/
  BUILD_PLAN.md  DESIGN.md  DECISIONS.md  OPEN_QUESTIONS.md
  PRIVACY_POLICY.md  STORE_LISTING.md  REVIEW_NOTES.md  SECURITY_REVIEW.md   (written during the build)
```

### 3.2 Commands (update once scaffolded)

```
pnpm i                      install
pnpm dev:server             API + workers with local Postgres
pnpm dev:mobile             Expo Go over a tunnel (demo mode only until a development build exists)
pnpm typecheck && pnpm lint && pnpm test     run before every commit
pnpm db:generate / db:migrate                Drizzle migrations
pnpm gtfs:refresh           download + load LTC static feed
pnpm rt:capture             save raw live feed snapshots into data/captures (gitignored)
pnpm fixtures:trim          cut captures down to a few routes into data/fixtures (committed)
pnpm rt:replay <dir>        replay captured snapshots through the notifier at Nx speed
pnpm demo:generate          regenerate apps/mobile/src/demo/demo-data.json (needs Postgres; commit it)
```

---

## 4. Data sources

### 4.1 LTC open data

Source page: https://www.londontransit.ca/open-data/
Terms: https://www.londontransit.ca/open-data/ltcs-open-data-terms-of-use/

| Feed | URL |
|---|---|
| GTFS static | `https://www.londontransit.ca/gtfsfeed/google_transit.zip` |
| Trip Updates | `gtfs.ltconline.ca/TripUpdate/TripUpdates.pb` (also `.json`) |
| Vehicle Positions | `gtfs.ltconline.ca/Vehicle/VehiclePositions.pb` (also `.json`) |
| Alerts | `gtfs.ltconline.ca/Alert/Alerts.pb` (also `.json`) |

What the terms say (confirmed 2026-11-13):
- Worldwide, royalty-free, non-exclusive licence for any lawful purpose, including business use.
- Attribution is optional but encouraged: say the data comes from LTC and link the open data page. We will do this.
- We may not suggest official status or LTC endorsement. No rights to LTC's name, logo or marks.
- Data is "as is"; LTC accepts no liability for errors.
- No API key is mentioned. No rate limit or update frequency is published.

What the feeds do (inspected 2026-11-21; evidence in DECISIONS.md):

1. Real-time is **HTTP only** (`https://` resets the connection). The static zip is HTTPS.
   Only the server fetches them. The mobile app never calls LTC directly.
2. The header timestamp advances every 30 s; poll every 30 s. All three real-time feeds share one header timestamp.
   Conditional GETs (`If-Modified-Since`, `If-None-Match`) return 304 on every feed.
3. Live `trip_id`s match only the static zip that covers today. LTC publishes the next zip
   2–3 weeks early at the same single URL, so the schedule in force can become undownloadable.
   Confirmed 2026-11-30: every live trip (479 of 479) matched the 2026-11-29 zip by `trip_id`,
   route, `stop_sequence` and `stop_id` (one stop update named a stop not in the zip).
4. Stop time updates carry arrival and departure, always with absolute `time`, sometimes
   `delay`, and always `scheduled_time`. At a timed wait (static departure later than
   arrival), a trip LTC is not yet tracking gets departure = the static *arrival*, in both
   `time` and `scheduled_time`. The bus will not leave before the static departure; read live
   departures with `expectedDeparture` (`packages/gtfs/src/live.ts`). Campus stops NATSCI,
   ALUMHAL1 and UNIVHOS2 have timed waits on some routes.
5. `SKIPPED` stops, `ADDED`/`DUPLICATED` trips (each added trip is sent twice, once as each)
   and `CANCELED` trips (all stops `SKIPPED`) appear. `direction_id` can be out of spec (11).
6. Vehicle Positions include `occupancy_status` and `occupancy_percentage`.
7. Alerts carry `informed_entity` with `route_id`, `stop_id` and sometimes `trip`. An end of
   `32503698000` means open-ended.
8. Service past midnight: static times reach `26:03:00`; RT `start_time` exceeds `24:00:00`
   with the service day as `start_date`. Static times are space-padded (`" 6:04:00"`).
9. Each new zip renumbers every `trip_id`.

Polling rules:
- One poller process for the whole system. Poll interval ≥ the feed's own refresh interval.
- Send a descriptive `User-Agent` with a contact email. Use conditional GETs.
- Exponential backoff on errors (max 5 min). Never retry in a tight loop.
- If the header timestamp is more than 120 s old, treat the feed as stale (§5.5).
- Refresh the static zip daily at 03:30 America/Toronto; load only if the file hash changed.
  Archive every zip fetched (it cannot be downloaded again once replaced). Keep every loaded
  version and pick the active one per service date from `feed_info` start/end dates; never
  drop the version covering today because a newer one arrived. When the active version
  changes, re-plan all future commutes because trip IDs change.

### 4.2 GTFS rules that are easy to get wrong

- All transit math is in **America/Toronto**, never the device or server timezone.
- A **service day** is not a calendar day. Times can exceed `24:00:00`. Represent stop times as
  seconds after "noon minus 12 h" on the service date, as the GTFS spec defines, so DST days work.
- Service on a date = `calendar.txt` weekday rule within date range, plus/minus
  `calendar_dates.txt` exceptions. Test holidays explicitly.
- A trip serves a stop pair only if `stop_sequence` at origin < at destination.
- Respect `pickup_type` / `drop_off_type` (no boarding where pickup is not allowed).
- The same physical location often has separate stop IDs per direction. Never merge them.
- Match real-time to static on `trip_id` + `start_date`.

### 4.3 Storage of transit data

Static: `feed_versions`, `routes`, `stops`, `trips`, `stop_times`, `calendar`,
`calendar_dates`, `shapes` (one row per shape, for the map; best-effort, DECISIONS 2026-12-08). Index `stop_times(stop_id, departure_secs)` and `stop_times(trip_id, stop_sequence)`.
Keep the latest real-time state in memory, keyed by `trip_id|start_date`.

### 4.4 Feed logger (ships on day 1)

For reliability stats we need history, and history cannot be backfilled. From the first deploy,
for every trip and every stop that any user watches **plus all stops within 1.5 km of campus**,
store the last prediction seen before the bus passed the stop:

`rt_observations(service_date, route_id, direction_id, stop_id, scheduled_departure_secs,
observed_departure_ts, delay_secs, was_canceled, feed_version)`

Key statistics on route + direction + stop + scheduled time-of-day + weekday type, never on
`trip_id`, because trip IDs change between feed versions. This table contains no user data.

### 4.5 Campus data (`packages/campus`)

- `buildings.json`: `{ code, name, lat, lon, aliases[] }` for every teaching building at
  Western and the affiliates (Huron, King's). Build it from Western's official building list
  and OpenStreetMap; a founder checks every row. **VERIFY** the code list. Unverified seed from
  memory: NS, SSC, UCC, MC, TC, SEB, TEB, ACEB, HSB, NCB, WSC, PAB, SH, UC, AHB, FNB, MSB, DSB,
  KB, ChB, B&GS, TH, StvH, LwH, AH, 3M, EC, VAC, MB, WL, IVEY, LAW.
- `building_stops`: for each building, the candidate stops within 600 m with walking minutes
  (walked along OpenStreetMap paths by Valhalla offline, `pnpm campus:walks`, else
  straight-line distance × 1.3 ÷ 80 m/min; hand-corrected where a river, fence or hill makes
  either wrong; DECISIONS 2026-12-07). Store per direction of travel.
- `academic-calendar.json`: term start/end, reading weeks, statutory holidays, exam periods,
  per academic year, from the Registrar's published dates. A founder updates it each term.
- All campus specifics live in data files keyed by `campus_id` so a second campus is a data
  change, not a code change.

### 4.6 Western schedule data

There is no Western API and no official calendar export that we found. Students see their
schedule in Student Center / Draft My Schedule, behind Western's login. We never touch that
login. Import options are in §6.

---

## 5. Core engine

This is the product. Implement it as pure functions in `packages/gtfs` and `apps/server`
workers, with tests written first.

### 5.1 Inputs

- **Home place:** `stop_id`, `walk_minutes` (user-set). Up to 3 home stops per user.
- **Settings:** `arrive_buffer_min` (default 10), `heads_up_min` (default 10),
  `home_gap_min` (default 180), quiet hours, per-feature toggles.
- **Schedule item:** label, `building_code`, `room` (display only), weekday(s), start, end, first/last date,
  optional week interval and exception dates, kind (`class` | `exam` | `custom`).

### 5.2 Daily planning

Runs per user at 03:00 America/Toronto, and again whenever their schedule, settings or the
static feed changes.

1. Expand today's items. Drop items on holidays, in reading week, outside term, skipped or paused.
2. Group into **campus blocks**: consecutive items whose gap is under `home_gap_min` stay in
   one block. Only the first item of a block gets an outbound commute. The last gets a return.
3. Outbound target: `target_arrival = first_item.start − arrive_buffer_min`.
4. Candidate search, for each (home stop, campus stop for that building):
   - **Direct:** trips serving home stop then campus stop today.
   - **One transfer:** trip A from home stop to transfer stop X, trip B from X (or a stop within
     150 m of X) to the campus stop, with at least 4 minutes between A's arrival and B's departure.
   - Door-to-door arrival = bus arrival + campus walk minutes.
5. Choose:
   - **Primary:** the latest departure whose door-to-door arrival ≤ `target_arrival`.
   - **Backup:** the next later option, with how late it makes the student.
   - **Safe:** the option before primary (shown when primary's reliability is poor).
   - Prefer direct over transfer unless the transfer leaves ≥ 10 minutes later.
6. Walk-instead: estimate walking time home stop → building. If it gets the student there
   within 5 minutes of the primary's door-to-door time, include "or walk: 19 min".
7. Persist a `commute_plan` (state `PLANNED`). If nothing works, persist `NO_ROUTE` and tell
   the user in-app (not by push) so they can add another home stop.

### 5.3 Live monitoring

Starting 60 minutes before the planned leave time, each poll:

```
predicted_departure = live prediction for (trip, home stop), else scheduled time
leave_at            = predicted_departure − walk_minutes − 1 min margin
```

- At `leave_at − heads_up_min`: send **heads-up**.
  "Leave in 10 min · Route 2 at 8:49 from Richmond at Cheapside · on time · arrive NS 9:14"
- At `leave_at`: send **leave now** (time-sensitive).
  "Leave now · Route 2 in 5 min · backup 8:58 (4 min late)"
- **Re-plan** immediately if: the trip is cancelled, the home stop is skipped, a transfer is
  no longer makeable, or the predicted campus arrival now misses the class start. Promote the
  backup (or search again) and send an **update**.
- A bus running **early** matters as much as late: if `leave_at` moves earlier, alert earlier.
- **"I missed it"** (button in the app and an action on the leave-now notification): mark the
  plan `REPLANNED`, promote the backup or search again from now, and send one update.

State machine: `PLANNED → MONITORING → HEADS_UP_SENT → LEAVE_SENT → DONE`, with
`REPLANNED`, `SKIPPED`, `NO_ROUTE`, `EXPIRED` as side states. Transitions are the only place
notifications are sent.

### 5.4 Notification rules

- **Idempotent.** Unique key `(plan_id, kind, sequence)` in `notification_log`; insert before
  send; a duplicate insert means do not send.
- **Hysteresis.** Send an update only if `leave_at` moved ≥ 3 minutes or the bus changed.
- **Cap.** At most 4 pushes per commute, 12 per user per day. Never flip-flop between two buses.
- **Expiry.** Set a short TTL (120 s) on "leave now" so a delayed push is dropped, not delivered late.
- **Replace, don't stack.** Use a per-plan collapse key so updates replace the earlier alert
  where the platform supports it.
- **Quiet hours** suppress everything except alerts for an item starting within them.
- iOS: request the Time Sensitive Notifications capability and set the interruption level on
  "leave now" only. Android: a dedicated high-importance channel "Leave alerts"; a separate
  default-importance channel for digests and service alerts.
- After each send, check push receipts. Remove tokens reported as unregistered.
- Every notification body must be useful on the lock screen without opening the app, and must
  not include the course name unless the user enabled "show class names on lock screen".

### 5.5 Degraded modes

| Situation | Behaviour |
|---|---|
| No live prediction for this trip | Use schedule. Append "scheduled time, no live data". |
| Feed stale (> 120 s) | Same as above for everyone. Ops alert once down 15 min (`GET /v1/health/feeds`, quiet 02:00–05:30; DECISIONS 2026-12-08). |
| Feed down > 15 min | Banner in app. Keep sending schedule-based alerts, clearly labelled. |
| Static feed fails validation | Keep the previous version. Ops alert. |
| Our server is down | Nothing is sent. Uptime is therefore a launch requirement: health check, auto-restart, external uptime monitor. |
| Push permission denied | App still works as a "today" screen. Show one gentle prompt, never nag. |

Always tell the truth about confidence. Never present a scheduled time as live.

### 5.6 Testing the engine

- **Fixtures are real.** `pnpm rt:capture` stores real static zips and real-time snapshots.
  Do not hand-write protobuf or GTFS rows except for minimal unit cases derived from real ones.
- **Replay harness.** `pnpm rt:replay` feeds captured snapshots through the monitor with a
  fake clock and asserts the exact sequence of notifications. This is the main regression suite.
- Required test cases: bus on time; late 3/8/20 min; early 4 min; cancelled before and after
  heads-up; stop skipped; transfer missed; feed stale mid-commute; DST change days (both);
  trip after midnight; holiday service; static feed swap mid-day; duplicate poll; server
  restart mid-commute (state must resume from the database).

---

## 6. Schedule import

The student gets their timetable from Draft My Schedule (behind Western's login, which we never
touch), saves it as a PDF, and uploads it during onboarding. Screenshots are not supported
(founder decision 2026-12-03). Every path
ends in the same **preview screen** where the user confirms or edits each item before anything
is saved.

1. **Upload the saved timetable page (primary; founder decision 2026-12-04).** The student
   saves Draft My Schedule's "My Current Schedule" page (.htm/.html, or the .mhtml Chrome for
   Android saves) and picks it from Files.
   It is read **on the device** (`apps/mobile/src/timetable`): course, component, section,
   days, start and end times with am/pm, building code and room, and term (Fall, Winter or
   both). Sample: `data/fixtures/timetables/draft-my-schedule-current-2026.htm`.
   **The PDF is the fallback (not built yet).** Read it on the device with PDF text extraction.
   Build against real samples stored as fixtures; do not guess the layout. First sample
   (2026-12-03, a founder's own): a two-page Draft My Schedule PDF, a course list (subject,
   number with term suffix, section, component, description, class number, instructor) and a
   weekly grid split into Fall and Winter sessions, with times written without am/pm. It
   shows no building or room.
2. **Manual entry (always available).** Label, building picker (search by code or name), room,
   days, start/end, date range defaulting to the current term (to the end of that term). Must be fast: five classes in
   under two minutes. This is the fallback whenever recognition fails.

Rules:
- The uploaded file never leaves the phone and is not kept after parsing. The server receives
  only the confirmed, structured items.
- Each extracted field carries a confidence. Low-confidence or unrecognised values are flagged
  in the preview with a picker, never silently guessed.
- Online or asynchronous classes (no location or time) are skipped with a note.
- Term change: prompt the student to upload the new timetable; keep the old one until confirmed.
- Phase 2 adds the exam timetable through the same flow.

---

## 7. Server

### 7.1 Processes

One deployable, three workers in-process (split later if needed):
`api` (Fastify), `poller` (real-time + static refresh + logger), `engine` (planner + monitor + notifier).
All durable state is in Postgres so a restart loses nothing.

### 7.2 API (v1, JSON, all under `/v1`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/devices` | Create anonymous device; returns `device_id` + secret (once) |
| PUT | `/devices/me/push-token` | Register/refresh Expo push token + platform |
| DELETE | `/devices/me` | Delete all data for this device, immediately |
| GET | `/devices/me/export` | Everything we hold for this device, as JSON |
| GET/PUT | `/settings` | Buffers, quiet hours, toggles |
| GET/PUT | `/places` | Home stops + walk minutes |
| GET/POST/PUT/DELETE | `/schedule-items` | Confirmed schedule |
| GET | `/today` | Today's plans with live state |
| POST | `/plans/:id/skip` | Skip one commute |
| POST | `/plans/:id/missed` | "I missed it": promote the backup or re-plan from now |
| POST | `/plans/:id/position` | Latest position inside the commute's trip window; the monitor re-plans from it (first Ride mode slice, "While using" only; DECISIONS 2026-12-07) |
| POST | `/pause` | Pause until date |
| POST | `/feedback` | "Was this alert right?" |
| POST | `/reports/full-bus` | Crowd report (Phase 2) |
| GET | `/stops` | All stops (id, code, name, lat, lon), cacheable, for on-device search |
| GET | `/departures?stop_id=` | Next departures, live where available |
| GET | `/alerts?routes=` | Current LTC alerts |
| GET | `/campus/:id` | Buildings + academic calendar |
| GET | `/status` | Feed freshness, static feed version |
| GET | `/health` | Liveness |
| GET | `/health/feeds` | Feed health for the external uptime monitor: 200 or 503 naming the failing check (§5.5; DECISIONS 2026-12-08) |

Rules: zod-validate every request and response; consistent error shape
`{ error: { code, message } }`; no user data in URLs or query strings; additive changes only
within `/v1`.

Later phases add (design each when its milestone starts; names are indicative):

| Phase | Path | Purpose |
|---|---|---|
| 2 | `GET /reliability?stop_id=&route=` | On-time history for a scheduled departure |
| 2 | `GET /plans/:id/vehicle` | Live position of the planned bus and its route between boarding and alighting (map, "Where's my bus"; built 2026-12-08, plan id in the path, not a query string; DECISIONS 2026-12-08). Also stop progress: stops away, the departure from the student's stop and the stop list from the bus to the alighting stop (`progress`) |
| 2 | `POST /planner/geocode`, `POST /planner/trips` | Address search (proxied to the provider) and trip options (§2.7) |
| 2 | `GET /places?plan_id=` / `?gap=` | Coffee and food options with added minutes (§2.5) |
| 2 | `POST /plans/:id/stops`, `DELETE …` | Add or remove a coffee or food stop |
| 2 | `GET /insights` | Personal commute summary (F12) |
| 2 | `POST /share`, `GET /s/:token` | Create and view an arrival link (F14) |
| after F15 | `GET /campaigns?placement=`, `POST /campaigns/:id/event` | Partner placements, deals, banners; aggregate counting only (§2.6) |
| 3 | `POST /rides`, `POST /rides/:id/points`, `POST /rides/:id/end` | Ride mode sessions and location inside a trip window (for the first slice, replaced by `POST /plans/:id/position`; DECISIONS 2026-12-07) |

### 7.3 Tables (user side)

`devices(id, secret_hash, platform, push_token, app_version, created_at, last_seen_at)`
`settings(device_id, …)` · `places(device_id, stop_id, walk_minutes, label)`
`schedule_items(id, device_id, label, building_code, room, weekdays, start_secs, end_secs, first_date, last_date, interval_weeks, exdates, kind)`
`commute_plans(id, device_id, service_date, item_id, state, primary, backup, leave_at, …)`
`notification_log(plan_id, kind, sequence, sent_at, receipt_status)`
`feedback(id, plan_id, verdict, created_at)` · `crowd_reports(id, route_id, stop_id, scheduled_secs, service_date, kind, created_at)` (no device link after 24 h)

---

## 8. Coding standards

**TypeScript**
- `strict`, `noUncheckedIndexedAccess`, no `any`, no non-null `!` without a comment saying why.
- Parse, don't cast: every external input (HTTP, feeds, files, storage) goes through zod.
- Pure functions for all transit and time logic; side effects at the edges.
- Named exports. Files under ~300 lines. No clever abstractions before the third use.

**Time**
- Store instants as UTC `timestamptz`. Store schedule times as local seconds-of-day + date.
- One time library across the repo, wrapped in `packages/shared/time`. No bare `new Date()`
  in engine code; inject a clock so tests and replay can control it.

**Errors and logging**
- Never swallow errors. Workers catch at the loop boundary, log, and continue.
- pino structured logs. Log IDs and counts, never schedule contents, labels, tokens or secrets.

**Database**
- Migrations only via drizzle-kit. Never edit an applied migration. Every query parameterised.
- Every user-owned table has `device_id` with `ON DELETE CASCADE`. A test proves that deleting
  a device leaves zero rows referencing it.

**Mobile**
- Works offline for viewing today's last-known plan. Clear, non-blocking error states.
- Accessibility is a launch requirement: screen-reader labels on every control, Dynamic Type /
  font scaling without clipping, contrast ≥ 4.5:1, touch targets ≥ 44 pt, no colour-only meaning,
  reduced-motion respected.
- Follow `docs/DESIGN.md`: one set of theme tokens and shared components, never per-screen
  colours or font sizes. Launch ships the light theme that is designed. Build on tokens so a
  dark theme can follow, but do not invent a dark palette without founder approval.
- All user-facing strings in a strings file, ready for translation.
- No hardcoded route numbers, stop IDs or building codes in code. Data only.
- Ask for each permission at the moment it is needed, after explaining why, never at launch.

**Testing**
- Engine and parsers: tests first, ≥ 90% line coverage. API: happy path + validation + auth per route.
- Mobile: unit tests for parsing and formatting; Maestro flows for onboarding, add class, delete data.

**Dependencies**
- Prefer Expo first-party modules. Pin versions. Run `pnpm audit` in CI; enable automated
  dependency update PRs. No dependency that phones home.

---

## 9. Privacy standards

Canadian federal privacy law (PIPEDA) applies to us. The schedule plus a push token is
personal information even without a name. This section is not legal advice; founders should
have the final policy reviewed.

**Principles**
1. **Collect the minimum.** No name, email, student number, phone number, contacts or
   advertising ID. No account. No Western login.
2. **Home stop, not home address.** For class commutes we store a stop ID the user chose, not
   an address. Addresses typed into the planner are resolved and not kept on the server.
3. **Location is used for trips, explained first, and never for ads.** Launch: optional,
   foreground only, coordinates stay on the device. From Phase 2 the live map and planner use
   location while the app is open. Ride mode (§2.4) is on by default once location is granted
   and collects only inside a window around a trip. "Always" access is an optional upgrade the
   student chooses; nothing else depends on it. Every level is explained in plain words before
   the system prompt, and the app stays usable if the student declines.
4. **Purpose-bound.** Data is used only to compute and send that user's alerts and to produce
   aggregate, non-identifying transit statistics. No selling or sharing of user data and no
   profiling. Ads and partner offers are contextual only (§2.6).
5. **User control.** Delete everything in one tap (immediate, including backups within 30 days).
   Export everything as JSON. Both work without contacting us.
6. **Honest disclosure.** A plain-language privacy policy, linked in the app and both store
   listings, stating what we collect, why, where it is stored (name the country and hosting
   provider), how long, and how to reach us.

**What we hold**

| Data | Why | Retention |
|---|---|---|
| Random device ID + hashed secret | Authenticate the device | Until deletion or 180 days inactive |
| Push token | Send alerts | Same; removed when the platform reports it invalid |
| Schedule items (label, building, times) | Compute commutes | Same; items past their end date purged after 30 days |
| Home stop(s), settings | Compute commutes | Same |
| Commute plans, notification log | Operate, debug, dedupe | 30 days |
| Alert feedback | Improve accuracy | 12 months, unlinked from device after 30 days |
| Crowd reports | Aggregate full-bus stats | Unlinked from device after 24 h |
| Crash reports | Fix bugs | Per provider default, PII scrubbing on, no IP storage |
| Trip history (per trip: planned vs outcome) — Phase 2 | Personal insights (F12) | 12 months; the user can clear it at any time |
| In-app choices (skips, backups taken) — Phase 2 | Personalisation (F6) | Same as device |
| Location during trip windows (Ride mode) — Phase 3 | Boarding detection, on-trip alerts, missed-bus detection, better bus positions | Raw points deleted within 24 h; only anonymous bus observations are kept |
| Current position for map and planner — Phase 2 | Show the student on the map; plan from where they are | Used for the request and not stored |
| Planner addresses — Phase 2 | Resolve a typed address to a place | Sent to the geocoding provider; not stored on our server; recents stay on the device |
| Learned walking speed and habits — Phase 3 | Personalisation (F6) | On the device where possible; any server copy until deletion |
| Ad and deal totals (shown, taps, code reveals) — with §2.6 | Report to partners, bill campaigns | Aggregates only; never stored per device |
| Food-prompt answers and favourite places — Phase 2 | Tune coffee and food suggestions (F15) | On the device only |
| Shared arrival links and friend connections — Phases 2–3 | Social coordination (F14) | Links expire when the trip ends; friend lists need a founder-approved design first |

Labels default to the course code. A setting lets the user keep labels on the device only and
send the server "Class" instead.

**Rules for code**
- A new data field requires founder approval and an update to this table, the privacy policy,
  and both store privacy forms, in the same PR.
- Nightly job enforces every retention period above. It has tests.
- Push payloads carry no more than what appears on the lock screen.
- No third party may receive user data except: the push provider (token + message), the crash
  reporter (scrubbed diagnostics) and, from Phase 2, the founder-approved maps and geocoding
  providers (map tiles for the viewed area; typed addresses, sent from our server without any
  device identifier). Each one is named in the privacy policy.
- Before any build with Ride mode or friends features is submitted, the privacy policy and both
  store privacy forms must be updated (location and contacts-like data change the answers).
- Users are assumed to be adults or near-adults; the app is not directed at children. Set store
  age settings accordingly and do not add features aimed at under-13s.
- If a breach creates a real risk of significant harm, PIPEDA requires reporting to the
  Privacy Commissioner and notifying affected users. Keep an incident log. Founders decide.

---

## 10. Security standards

Baseline: the OWASP Mobile Application Security Verification Standard (MASVS v2: storage,
cryptography, authentication, network, platform, code, resilience, privacy) for the app, and the
OWASP API Security Top 10 for the server. This section applies them to Bustle. Changing anything
here needs founder approval (§1).

### 10.1 What we protect, and from what

| Asset | Why it matters |
|---|---|
| A student's schedule and home stop | Together they say where a person will be and when |
| Location during trips (Phase 3) | The most sensitive data we will ever hold |
| Device secrets and push tokens | Whoever holds them can read a schedule or send that phone alerts |
| Alert integrity | A false or missing alert makes someone miss a class or an exam |
| Provider and signing keys | Abuse costs money or lets someone ship as us |

Threats to design against: a database or backup leak; one device reading another's data;
abuse of open endpoints (device creation, crowd reports, the geocoding proxy); a malicious
uploaded file; faked crowd or ride data; a hostile link inside partner content; a compromised
dependency; a founder account takeover; secrets committed to the repo.

### 10.2 Mobile app

- **Storage:** the device secret lives only in the platform keystore (`expo-secure-store`).
  Nothing sensitive in AsyncStorage, logs or crash reports. Schedule cache may sit in app storage but is excluded from cloud and device backups
  (Android `allowBackup` off or a backup exclusion; iOS excluded from iCloud backup).
- **Network:** HTTPS only. No cleartext exceptions (iOS App Transport Security left on; Android
  `usesCleartextTraffic=false`). The app talks only to our API and the approved map provider.
  Certificate pinning is not required for v1.
- **No secrets in the bundle.** Anything shipped in the app is public. Provider keys stay on
  the server; a map key that must ship is restricted to our bundle IDs and to map display only.
- **Platform:** request the minimum permissions, each at the moment of use. Validate every
  deep link, notification action and share link as untrusted input. External links open in the
  system browser, never an in-app WebView. No WebViews that load remote content.
- **Release builds:** no dev menu, no debug logging, no test endpoints, no demo-mode data
  reachable except through the documented reviewer entry (§12.1).
- **Over-the-air updates** (EAS Update), if used: signed, limited to fixes, and never used to
  add a feature the stores have not reviewed.
- **Resilience:** jailbreak/root detection and anti-tampering are not required for this app.

### 10.3 Server and API

- **Device auth:** on first launch the server issues a 256-bit random secret, returned once.
  The server stores only a SHA-256 hash and compares in constant time. Every request sends the
  secret as a bearer token. Reinstalling creates a new device; there is no recovery.
- **Authorisation:** every query is scoped by the authenticated `device_id`, taken from the
  token and never from the request body or path. A test matrix proves device A cannot read,
  change or delete device B's rows on every route. Add a row to the matrix with every new route.
- **Input:** zod on every request; reject unknown fields; limits on body size (64 kB), arrays
  (≤ 60 schedule items) and strings (label ≤ 40 chars). Parameterised queries only.
- **Rate limits:** per IP and per device on everything; strict on `POST /devices`, feedback,
  crowd reports and the planner. If device-creation abuse appears, add platform attestation
  (App Attest / Play Integrity) rather than CAPTCHAs.
- **Responses:** no stack traces or internal IDs in errors. Security headers on the two public
  web pages (privacy/deletion page and share links). CORS closed: the API has no browser clients.
- **Operations:** no admin routes on the public API. Campaign and ops tooling sits behind a
  separate authenticated path with 2FA and an audit log.
- **Timeouts and limits** on every outbound call (LTC feeds, push, providers) so a slow
  dependency cannot stall the alert loop.

### 10.4 Data and infrastructure

- **Database:** TLS, least-privilege app role (no superuser, no DDL at runtime), network access
  restricted to the app, encrypted backups with a tested restore.
- **Secrets:** environment or secret store only. `.env*` git-ignored. A secret scanner runs
  before commit and in CI. Rotate anything that ever touches a commit.
- **Logs:** IDs and counts only. Never tokens, secrets, labels, addresses, coordinates or full
  request bodies. 14-day retention.
- **Accounts:** founders use 2FA on hosting, GitHub, Apple, Google, Expo and the domain
  registrar. Branch protection on `main`; CI must pass to merge.
- **Push:** enable Expo's access-token requirement so only our server can send to our tokens.
- **Runtime:** container runs as non-root; only the API port is exposed; health check,
  auto-restart and an external uptime monitor (§5.5).

### 10.5 Feature-specific rules

- **Timetable upload (§6):** the file is untrusted. Parse it on the device with a size cap
  (15 MB, 10 pages), never execute or render embedded content, never upload it, and discard it
  after parsing.
- **Planner proxy (§2.7):** provider keys stay server-side. Per-device and global daily quotas,
  cached results, input length limits, results restricted to the London region, and no logging
  of query text.
- **Partner content (§2.6):** creatives are static images and plain text served from our
  server. No HTML, scripts or third-party pixels. Link targets are HTTPS and on an allowlist
  set when the campaign is created. Validate image type and size on upload.
- **Share links (F14):** unguessable token (≥ 128 bits), expires when the trip ends, revocable,
  and shows only the arrival time and destination label.
- **Location (Phase 3):** accepted only inside a trip window for a ride the device owns; stored
  apart from other tables; raw points deleted within 24 hours; never logged; never joined to
  campaign data.
- **Crowd and ride data:** plausibility checks (the device had a plan on that route; position
  and speed fit the route), rate limits, and aggregates shown only above a minimum count. One
  device can never move a bus on other people's maps by itself.
- **Notifications:** payloads carry only what may appear on a lock screen (§5.4).

### 10.6 Supply chain and build

- Lockfile committed; versions pinned; `pnpm audit` in CI; update PRs reviewed weekly.
- Prefer Expo first-party modules. Any dependency with native code or network access needs
  founder approval (§1) and a note in DECISIONS.md saying what it sends and where.
- No analytics, ad-network or tracking SDKs. Check each new SDK's privacy manifest.
- Builds come from CI/EAS, not laptops. Signing keys live in EAS and the stores only.

### 10.7 Verification gates

| When | What must pass |
|---|---|
| Every PR | Typecheck, lint, tests, secret scan, dependency audit, authorisation matrix |
| Before each store submission | §12.0 release gate; MASVS and API Top 10 walk-through recorded in `docs/SECURITY_REVIEW.md` with each item marked pass, fail or not applicable; deletion and retention tests green against a production-like database; restore from backup tested |
| Before Phase 2 planner, map or ads ship | Provider data flows reviewed; quotas and kill switches tested; privacy policy updated |
| Before Phase 3 ships | Review of the location pipeline end to end by someone who did not write it; founder sign-off |

### 10.8 Incidents and reports

- Publish a security contact address on the website and in `/.well-known/security.txt`.
- Keep `docs/INCIDENTS.md`: what happened, what data, what was done. If a breach creates a real
  risk of significant harm, PIPEDA requires reporting and notifying users (§9). Founders decide.
- A kill switch can disable, without a new build: partner content, the planner proxy, crowd
  reports and Ride mode uploads.

---

## 11. Legal and branding

- We are independent. Every store listing and the app's About screen must say so:
  "Bustle is not affiliated with or endorsed by London Transit Commission or Western
  University. Transit data provided by London Transit Commission under its Open Data Terms of
  Use: https://www.londontransit.ca/open-data/"
- No LTC or Western logos, crests, colours-as-branding, or mascots. No "official".
  Refer to them in plain text only ("for Western students", "LTC buses").
- The data licence covers the data, not the names or marks.
- Show a "data may be wrong; times are estimates" notice in About and the first-run screen.
- Privacy policy and terms of use are hosted at stable public URLs before any store submission.

---

## 12. Store submission requirements

Requirements change. Re-check the official pages linked below on the day you submit. Keep the
answers you give in `docs/STORE_LISTING.md` so both stores stay consistent with §9.

### 12.0 Release gate (run before every submission to either store)

Most rejections are for an app that did not work for the reviewer, or a privacy answer that
does not match what the app does. Clear every line; record the run in `docs/REVIEW_NOTES.md`.

**It works for a stranger**
- [ ] Fresh install on a real iPhone and a real Android phone: onboarding to first alert with
      no crash, dead button, empty screen or placeholder text ("[Partner café]", sample data,
      lorem ipsum). Nothing unfinished is reachable.
- [ ] Demo mode lets a reviewer anywhere in the world see a leave alert within a minute, and
      the review notes say exactly how.
- [ ] The app is useful with every permission denied (notifications, location, photos).
- [ ] No sign-in is required, and none is asked for.

**It says what it does**
- [ ] Store name, description and screenshots show only features that are in this build, and
      do not mention the other platform or a price.
- [ ] The independence disclaimer and LTC source link (§11) are in the listing and in the app.
- [ ] Support URL and privacy policy URL load, and the policy matches §9 for this build.

**Privacy answers match the build**
- [ ] Apple App Privacy and Google Data safety answers were re-derived from §9 for this build.
- [ ] Every permission string names its real purpose. No permission is declared that this build
      does not use.
- [ ] Delete my data and export work on device and remove every server row (test proves it).
- [ ] Privacy manifest lists every required-reason API, including those from SDKs.

**Platform rules**
- [ ] iOS built with the currently required Xcode and SDK; Android targets the currently
      required API level and passes the 16 KB page-size check.
- [ ] Notifications: nothing promotional unless the user opted in (§2.5); app works with
      notifications off.
- [ ] Anything paid is labelled; ads declaration and age/content ratings are current (§2.6).
- [ ] Location: declarations match the permission level this build requests (§12.4).

**Security**
- [ ] §10.7 gate passed and recorded.

### 12.1 Shared assets (prepare once)

- App name, subtitle/short description, full description (with the §11 disclaimer and source link)
- Icon (1024×1024, no transparency for iOS), feature graphic for Play (1024×500)
- Screenshots for the required device sizes on each store (check current size lists)
- Privacy policy URL, support URL/email, marketing URL (optional)
- `docs/REVIEW_NOTES.md`: how to use **demo mode**, since a reviewer is not in London at 8 am.
  Demo mode loads a sample schedule and a simulated feed, and has a "send test alert now"
  button. Include a 30-second screen recording link.

### 12.2 Apple App Store

Accounts and tooling
- Apple Developer Program: US$99/year. Individual enrolment needs no D-U-N-S number and is
  usually quick; organisation enrolment needs a legal entity and a D-U-N-S number and can take
  days to weeks. Individual accounts show the founder's legal name as seller.
- Builds must use Xcode 26 or later with the iOS 26 SDK or later (in force since 2026-04-28).
  The current EAS image satisfies this; confirm at build time.
- TestFlight: internal testers immediately; external testers need a beta review first.

App Store Connect checklist
- [ ] Bundle ID, signing, push notification capability (APNs key uploaded to Expo)
- [ ] Time Sensitive Notifications capability
- [ ] **App Privacy** answers matching §9. Starting point (founders confirm): User Content
      (schedule) and Identifiers (device/push identifier) used for App Functionality;
      Diagnostics (crash data). Not linked to identity, not used for tracking. No tracking, so no
      App Tracking Transparency prompt. Phase 2 (map, planner) and Phase 3 (Ride mode) add Precise
      Location, and Search History may apply to the planner; update before submitting.
- [ ] Privacy manifest (`PrivacyInfo.xcprivacy`) present, including required-reason API
      declarations from third-party SDKs
- [ ] Purpose strings for every permission used: location when-in-use, location always (only
      once Ride mode's "Always" level ships). Specific
      wording ("to find bus stops near you"), not generic.
- [ ] Export compliance: only standard HTTPS encryption; set `ITSAppUsesNonExemptEncryption` to false
- [ ] Age rating questionnaire completed
- [ ] iPhone only for v1 (`supportsTablet: false`) to avoid iPad layout review
- [ ] Review notes + demo mode instructions + contact phone/email

Review guidelines most likely to bite (read the current text)
- **2.1 Completeness:** no crashes, placeholders or dead links; reviewer must be able to see the core feature → demo mode.
- **4.2 Minimum functionality:** must be more than a wrapped website; our native alerts cover this.
- **2.3 Accurate metadata:** screenshots and text must show this build, not the roadmap.
- **4.5.4 Push:** the app must work without notification permission; no promotional pushes
  without explicit opt-in in the app and a way to opt out.
- **2.5.18 Advertising** (from the first build with §2.6): ads stay in the main app, never in
  widgets or notifications; they must suit the age rating; no targeting from sensitive data,
  which includes school data. Our contextual-only rule satisfies this.
- **3.1 Payments:** the app sells nothing. Promo codes are for food and drink bought in person.
  Never unlock an app feature with a code or payment without revisiting this guideline.
- **5.1.1 Data collection:** privacy policy in the listing and in the app, consent, data
  minimisation, no forced sign-in, and a way to delete data in-app.
- **5.1.2 Data use and sharing:** name every third party that receives data (push, crash
  reporter, later maps and geocoding) and send them only what the feature needs.
- **5.1.5 Location:** only for the stated purpose. "Always" access must be justified by a
  feature the reviewer can see (automatic boarding detection); explain it in the review notes.
- **5.2 Intellectual property:** no third-party marks without permission → §11.
- **1.5 / support:** working support contact.

Guidelines: https://developer.apple.com/app-store/review/guidelines/
Requirements log: https://developer.apple.com/news/upcoming-requirements/

### 12.3 Google Play

Accounts and tooling
- Play Console: US$25 once.
- **Personal accounts created after 2023-11-13 must run a closed test with at least 12 testers
  opted in for 14 continuous days before they can even apply for production access.**
  Organisation accounts are exempt but need a D-U-N-S number. If we are on a new personal
  account: recruit 20 testers (so drop-outs don't reset the clock) and upload a skeleton build
  to the closed track in the first 2–3 days of the project.
- New apps must target Android 16 (API level 36) or higher (in force since 2026-08-31).
- Upload an Android App Bundle; use Play App Signing.
- Apps targeting Android 15 or later must support 16 KB memory pages (in force since
  2025-11-01). This bites through native libraries: before adopting any native module (text
  recognition, maps, crash reporter), confirm it is 16 KB compatible and run the bundle check.

Play Console checklist
- [ ] Store listing + §11 disclaimer and LTC source link in the description
- [ ] **Data safety** form matching §9 (collected: app activity/user content, device or other
      IDs, diagnostics; encrypted in transit; user can request deletion; not shared)
- [ ] Privacy policy URL in the listing and reachable inside the app
- [ ] A public web page explaining how to delete data (in addition to the in-app button)
- [ ] Content rating questionnaire (unrated apps are not allowed)
- [ ] Target audience: adults/older teens only, so the Families policy does not apply
- [ ] Ads declaration: no ads at launch. Change to "contains ads" in the same release that
      first ships anything from §2.6
- [ ] App access: no login needed; reviewer instructions for demo mode
- [ ] **Government apps declaration:** we relay public-agency transit information. Declare
      non-affiliation, and keep the official source link easy to see in the listing and app.
- [ ] Permissions: `POST_NOTIFICATIONS` requested at runtime with rationale; approximate/precise
      location foreground only at launch, with no foreground service. Phase 3 Ride mode: a
      location-type foreground service that stops when the trip ends, with its Play Console
      declaration. The "Always" level adds `ACCESS_BACKGROUND_LOCATION`, which needs Play's
      background-location declaration, an in-app prominent disclosure and a demo video, and is
      approved only for core features. Plan for that review taking extra time and possibly
      being refused; the "While using" level must work without it. No exact-alarm permission.
      **VERIFY** the current location and foreground-service policies before building Phase 3.
- [ ] Notification channels created before first use; "Leave alerts" high importance

- **Ads policy** (from the first build with §2.6): ads must be clearly distinguishable from
  content, must not be deceptive or block the app, and must suit the content rating.

Policies: https://support.google.com/googleplay/android-developer/answer/14151465 (testing),
https://support.google.com/googleplay/android-developer/answer/11926878 (target API),
https://support.google.com/googleplay/android-developer/answer/9514050 (government information)

### 12.4 What changes in store answers at each phase

| | Launch (Phase 1) | Phase 2: map, planner | With partners, deals, ads (§2.6) | Phase 3: Ride mode |
|---|---|---|---|---|
| Location permission | Optional, while-in-use, stays on device | While-in-use; position sent for map and planner requests | No change; never used for ads | While-in-use; then optional "Always" as a later release |
| Apple App Privacy | User content, identifiers, diagnostics | Add precise location; consider search history | Add advertising data only if anything per-user is collected (it should not be) | Location linked to the device for app functionality |
| Google Data safety | Same three categories | Add location (collected, not shared for ads); name providers | Declare ads | Add background location if the "Always" level ships |
| Google declarations | Government information | No new ones | "Contains ads" | Foreground-service (location) declaration; background-location form, in-app disclosure and demo video for "Always" |
| Apple review notes | Demo mode | How to try the planner and map | Where paid items appear and how they are labelled | Why location is needed, how to see boarding detection in demo mode |
| Ratings questionnaires | Complete | No change | Redo both (advertising) | No change |
| Privacy policy | Published | Add location use and providers | Add partners and ads | Add trip-window location and retention |

Ship the "While using" level of Ride mode as its own release before requesting "Always", so a
refusal of background location cannot block the rest.

---

## 13. Build plan

**The working plan is `docs/BUILD_PLAN.md`**: ordered milestones, each with tasks, the design
screens it covers and the checks that mean it is done. This section is the summary.

The founders' goal is a working product in under two weeks. The code can be. A public
listing on both stores cannot be guaranteed in that window: Play's closed-test clock (if it
applies) is 14 days by itself, App Review can take several days and often one rejection round,
and reliability stats need weeks of logged data. So three things start on **day 0** and run
in the background: store accounts, the Play closed test, and the feed logger.

| Days | Engineering | Store / ops track |
|---|---|---|
| 0 | Repo scaffold, CI, Postgres, deploy "hello" server | Apple + Google enrolment; domain; recruit 20 Android testers; draft privacy policy |
| 1–2 | Feed inspection (§4.1 VERIFY list), GTFS loader, poller, **feed logger live in production** | Skeleton build with push registration → TestFlight internal + Play closed track (starts the 14-day clock) |
| 3–5 | Planner: direct + one-transfer, campus blocks; campus data; device auth; schedule CRUD; onboarding + manual entry | Founders verify `buildings.json`; collect real timetable PDFs |
| 6–8 | Live monitor, state machine, notifier, replay harness with full §5.6 cases; PDF import | Privacy policy + deletion page published |
| 9–10 | Today screen, departures, alerts, skip/pause, return trip, walk hint, demo mode | Screenshots, listing text, review notes |
| 11–12 | Delete/export, retention job, security review, accessibility pass, error states | Store privacy forms filled from §9 |
| 13–14 | Founders ride real buses with it for two mornings; fix; freeze | Submit to App Review; apply for Play production when the closed test qualifies |
| Weeks 3–8 | Phase 2 features (§2.4): stats, full-bus reports, exam mode, weather, live map, planner, insights, share link, coffee and food stops | Private beta → wider release for the January term |
| After that | Phase 3 Ride mode with automatic boarding detection ("While using" level first, "Always" level second) | Updated privacy policy and store forms; Play background-location declaration |

Cut order if time runs short (cut from the top): walk hint, PDF import polish
(manual entry must still work), return trip. Never cut: one-transfer trips, idempotent notifications,
degraded-mode labelling, delete my data, demo mode.

---

## 14. Known risks

- **Feed quality is the product's ceiling.** If LTC's predictions are wrong, our alerts are
  wrong. Mitigate with honest labelling, the backup bus, the feedback tap and reliability stats.
- **Full buses.** A bus that passes a stop without boarding looks "on time" in the data. Until
  occupancy data or crowd reports exist, we cannot see this. Say so in onboarding.
- **Single point of failure.** If our server is down at 8 am, nobody is alerted. Uptime
  monitoring and auto-restart are launch requirements, not polish.
- **Schedule import friction.** If import is painful, nobody finishes onboarding. Reading a PDF
  will sometimes be wrong, so the preview and manual entry must be excellent.
- **Scope.** Fifteen features plus a planner, a live map, Ride mode and ads is a lot for a
  small team. Phase 1 must ship and be reliable
  before Phase 2 work starts; never let a later-phase feature slip into the launch build.
- **Feed changes without notice.** No SLA. Validate every load; alert on schema drift.
- **Term boundaries.** Schedules and LTC service both change in September, January and May.
  Prompt users to re-import; re-plan on every static feed version.
- **Platform delivery.** Push is best-effort; battery savers can delay it. Keep TTLs short and
  show the same information on the Today screen.
- **Competition.** If Transit adds automatic calendar-driven alerts, zero-touch stops being
  unique. The durable assets are the campus data, reliability history and crowd reports. The
  address planner and live map put us in direct comparison with general maps apps, where we
  will not win on breadth; keep them simple and keep the class alerts best-in-class.
- **Background location.** The "Always" level of Ride mode may be refused by store review and
  many users will not grant it. Everything must work at the "While using" level.
- **Provider costs.** Geocoding, walking directions and map tiles are usually paid or
  rate-limited. Price them before building §2.7 and the live map.

---

## 15. Glossary

- **GTFS / GTFS-realtime:** the standard formats for transit schedules and live updates.
- **Service day:** a transit operating day, which can run past midnight.
- **Campus block:** a run of classes close enough together that the student stays on campus.
- **Primary / backup / safe:** the recommended bus, the next one after it, the one before it.
- **Heads-up / leave now / update:** the three alert kinds.
- **Home stop:** the bus stop the user boards at; we never store a home address.
- **Slack:** spare minutes between the planned arrival and the latest acceptable arrival.
- **Dwell:** time spent queuing and ordering at a coffee or food stop.
- **Ride mode:** the on-trip mode that follows the student from door to class (Phase 3).
- **Trip window:** the only period in which location may be collected: from 20 minutes before
  the leave time until arrival.

---

## 16. Design reference

- `design/screens/` holds 26 reference screens as plain HTML with inline styles
  (`design/screens/index.html` lists them); `design/screenshots/` holds the same as PNG.
  `docs/DESIGN.md` gives the tokens, components, navigation and a screen-by-screen table.
- The screens are a visual and wording reference, not code to port. Rebuild them as React
  Native components on theme tokens. They are fixed 390×844 mock-ups: the real app must
  respect safe areas, scroll when content is long, and survive large text sizes.
- **The screens show all three phases at once.** `docs/DESIGN.md` marks, for each screen and
  for parts of screens, the phase it belongs to. At launch: four tabs (Today, Schedule, Stops,
  Settings; Map joins in Phase 2), and Today has no "Where to?" bar, coffee card or ad banner.
- Everything in square brackets, every time, name and statistic in the screens is sample
  content. None of it may ship (§12.0).
- Several launch screens are not designed (manual class entry, building picker, pause and skip
  sheets, the "was this alert right?" prompt, empty, error, offline and permission-denied
  states, About, demo mode). `docs/DESIGN.md` lists them. Build them from the existing
  components and show the founders before moving on.

