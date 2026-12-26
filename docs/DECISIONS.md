# Decisions

Dated, one entry each, newest last. Add to this file whenever a founder decides something or a
**VERIFY** item in `docs/SPEC.md` is resolved. "Founder decision" means a founder chose it;
"Default" means it was proposed during planning and nobody has objected yet (these are also
listed in `OPEN_QUESTIONS.md` for confirmation).

## 2026-11-13

- **Product shape (founder decision).** A phone app for Western students that takes a class
  schedule and tells the student when to leave for the bus, using London Transit open data.
  The centre of the product is alerts that arrive without opening the app.
- **No accounts (default).** A device gets a random ID and secret. No name, email or Western
  login. Reason: less personal data, simpler store review.
- **Stack (default).** Expo and React Native in TypeScript; Node and Fastify; Postgres;
  Expo push. Reason: one codebase for both stores, fast for a small team. Founders may change it.
- **Server does the watching (default).** One always-on server polls LTC and schedules pushes,
  because phones cannot poll reliably in the background.
- **Log the live feed from day one (default).** Reliability statistics need history that cannot
  be backfilled.

## 2026-11-14

- **Name: "Bustle" (founder decision, provisional).** Bustle is also an established online
  media brand; a trademark and store-name check is outstanding.
- **Schedule import (founder decision).** Students save a PDF or screenshot of their Draft My
  Schedule timetable and upload it in onboarding. Manual entry stays as the fallback. No use of
  Western's login and no scraping. (Western has no schedule API.)
- **Fifteen features, three phases (founder decision on scope; phasing is a default).** All of
  the co-founder's 14 features plus coffee and food stops are in scope. Launch covers the alert
  loop; Phase 2 adds map, planner, insights, reports, food; Phase 3 adds location-based features.
- **Coffee and food stops (founder decision).** "Want to grab a coffee?" / "a bite?" prompts
  with nearby places ranked by added time. Shown in the app by default; a push only on opt-in.
  Time estimates include the wait to order (default rule).
- **Revenue (founder decision).** Partner cafés and restaurants with paid placement, partner
  deals with promo codes, and paid banner ads. Banners only, never pop-ups.
- **Ad guardrails (default).** Everything paid is labelled; a paid place is never shown if it
  is closed or would make the student late; ads are sold directly with no ad network; ads match
  the screen and time, not the person; no alcohol, cannabis, vaping or gambling ads.
- **Visual style (founder decision).** "Grape (original)", chosen from ten styles and ten
  variations. See `docs/DESIGN.md`.

## 2026-11-16

- **Live map is a main tab (founder decision).**
- **Trip planner takes any address (founder decision).** With leave now, leave at or arrive
  by, reached from a "Where to?" bar on the home screen. Limited to LTC buses and walking (default).
- **Ride mode is automatic (founder decision).** The app asks for location for the map and
  planner; Ride mode starts by itself when it detects the student has boarded, with manual
  start and end buttons kept.
- **Two location levels (default).** Everything works at "While using". "Always" is an optional
  upgrade, shipped as a later release, because store approval for background location is not
  certain. Location is collected only inside a window around a trip, and never used for ads.
- **Deferred for now (founder decision).** Exam mode and friends features are not being
  designed yet. Exam mode stays in Phase 2 scope; friends needs its own privacy design first.

## 2026-11-18

- **Launch tab bar has four tabs (default).** Today, Schedule, Stops, Settings. Map joins in
  Phase 2 with the map itself.
- **Light theme only at launch (default).** Only a light design exists. Build on tokens so a
  dark theme can follow.
- **Security baseline (default).** OWASP MASVS for the app and the OWASP API Security Top 10 for
  the server, applied in `CLAUDE.md` §10, with a release gate in §12.0.

## 2026-11-20

- **Git host: GitHub, private repo (founder decision).** `RodeanAzari/bustle`.
- **Toolchain versions (default).** Node 26.13 LTS, pnpm 12.17, TypeScript 6.0. TypeScript 7
  (the Go-native compiler) was skipped because typescript-eslint supports only `<6.1`. Every
  dependency and CI action is pinned to a release at least two weeks old, and Dependabot waits
  14 days before proposing an update, so a compromised release has time to be caught (§10.6).
- **No build step on the server (default).** Node 26 runs TypeScript directly (type stripping),
  so the server and packages ship as `.ts` with no bundler or `tsx`. The cost: TypeScript-only
  runtime syntax (enums, namespaces) is not allowed; `erasableSyntaxOnly` enforces this.
- **esbuild install script denied (default).** pnpm blocks dependency install scripts by
  default; esbuild (pulled in by drizzle-kit and Vitest) works without its script, so it stays
  denied in `pnpm-workspace.yaml`.
- **API paths are under `/v1` including health and status (default).** `/v1/health` is the
  liveness check for the uptime monitor; `/v1/status` returns 503 when the database is
  unreachable so monitors can also watch it.

## 2026-11-21

- **LTC feed inspection (§4.1 VERIFY list, answered).** One snapshot of all four feeds on a
  Saturday at 16:11 Toronto time, plus a 2.5-minute poll of Trip Updates every 5 s (15 samples). Findings:
  1. **Real-time is HTTP only.** `https://gtfs.ltconline.ca` resets the connection; `http://`
     works. Only the server fetches it. The payload is public, but a network attacker could
     alter predictions in transit; there is no alternative, so we accept it and validate every
     message with sanity bounds. The static zip is served over HTTPS.
  2. **Cadence: the header timestamp advances in exact 30 s steps.** The file is served 2–28 s
     after its timestamp. Poll every 30 s (the §4.1 starting value) with conditional GETs.
     All three feeds share one header timestamp. `If-Modified-Since` and `If-None-Match`
     both return 304 (also on the static zip), so the poller uses conditional GETs.
  3. **`trip_id` match: 0 of 776.** The only published zip (feed_version
     `2026 November_20261111`, Last-Modified 2026-11-12) covers 2026-11-29 to 2027-02-06. The
     schedule running today is no longer downloadable. Route IDs all match; 389 of 36,012 stop
     updates use stop IDs absent from the new zip. Re-check the trip_id match on or after
     2026-11-29.
  4. **Stop time updates carry arrival and departure, always with absolute `time`**; `delay`
     on about 22% of events. Every event also carries `scheduled_time` (the experimental
     GTFS-RT field), so a scheduled time is known without the static feed.
  5. **`SKIPPED` stops appear** (2,396 in one snapshot). Trips marked `ADDED` (6) and
     `DUPLICATED` (6) appear. **No `CANCELED` trips seen yet**; keep capturing, especially
     weekday mornings and bad weather.
  6. **Vehicle Positions include `occupancy_status` and `occupancy_percentage`** on every
     vehicle (mostly `MANY_SEATS_AVAILABLE`/`EMPTY` on a Saturday). This changes P2-2: full-bus
     warnings can start from LTC data, with crowd reports as a supplement. Accuracy unknown.
  7. **Alerts carry `informed_entity` with `route_id` (195 of 196), `stop_id` (181) and some
     `trip`**, so route and stop filtering works. Open-ended alerts use an end of
     `32503698000` (year 3000) as "no end". Text contains `\r\n`.
  8. **Past midnight:** static times run to `26:03:00`; RT `start_time` runs to `25:15:00`
     with the service day as `start_date`. Static times are space-padded (`" 6:04:00"`), so
     the parser trims before reading.
  9. **The static zip is replaced about 2–3 weeks before it takes effect, and `trip_id`s are
     completely renumbered.** Only one URL exists, so once replaced the old schedule is gone.
- **Consequences for the build (default).**
  - The loader keeps every feed version it has fetched, archives each zip (by hash) before
    loading, and chooses the active version per service date from `feed_start_date` /
    `feed_end_date`. "Keep the previous version until the new one validates" becomes "keep
    the version that covers today, even after a newer one is downloaded".
  - Until 2026-11-29 we have no static feed that matches live trips. The §4.4 logger does not
    need one: it keys on route, `stop_id` (each stop ID is already one direction) and the RT
    `scheduled_time`. `direction_id` is filled from the static feed when one matches (only 272
    of 776 RT trips carry it).
  - Fixtures captured now are still useful for parser tests and as a "feed does not match"
    case. Capture a matching static + RT pair on 2026-11-29 for the join tests.

## 2026-11-24

- **Fixture storage: trim before commit (founder choice).** Raw captures from `pnpm rt:capture`
  go to `data/captures/` (gitignored): static zips archived as `static/<sha256>.zip`, real-time
  snapshots as `rt/<UTC stamp>/{tripUpdates,vehiclePositions,alerts}.pb` with a manifest of
  hashes. One static zip is about 4.7 MB and one Trip Updates snapshot about 1.1 MB, so
  committing them would grow every clone permanently; Git LFS was rejected for its quota. Only
  trimmed fixtures (a few routes and stops, cut from real captures by a script, never
  hand-edited) are committed to `data/fixtures/`. Consequence: the raw archive exists only on
  the machine that captured it until the production poller archives zips itself, so back it
  up.
- **Fixture trimming (`pnpm fixtures:trim`).** Kept CSV lines and protobuf entities are copied
  byte for byte (CSV records keep their source text; RT feeds are cut at the protobuf wire
  level), so committed fixtures are exactly what LTC sent, only fewer of them. First set:
  routes 02 and 13, chosen because both serve campus and this capture includes their
  past-midnight trips and `SKIPPED` stops; 1.3 MB for the static zip plus three snapshots.
  Replay sequences (many snapshots) may need trimming to single trips to stay small.
- **Dependencies added to `packages/gtfs` (server only, not in the app):**
  `gtfs-realtime-bindings` 3.0.0 (already in the §3 stack; decodes the experimental
  `scheduled_time`; note it pulls `protobufjs-cli` in as a runtime dependency, which is dead
  weight but only on the server) and `fflate` 0.8.3 (zip read/write for the static feed; pure
  JS, no dependencies, no network). Neither has native code or phones home. `pnpm audit` is
  unchanged (2 moderate, dev-only).

## 2026-11-25

- **Time library: the built-in `Temporal` API (default).** Node 26 ships Temporal and
  TypeScript 6 has its types (`esnext.temporal` added to `lib`), so the server needs no time
  dependency. It is wrapped in `packages/shared/src/time.ts` (service-day origin "noon minus
  12 h", GTFS time to instant, transit-zone date, injectable `Clock`). Tests cover both 2026–27
  DST change days. Open point: the mobile app's JavaScript engine (Hermes) may not have
  Temporal; if not, the app will need a Temporal polyfill, which counts as a dependency to
  approve at M6.
- **Static feed validation (default).** `parseStaticZip` rejects a feed as a whole, listing
  every problem, when: it is not a zip; a required file or column is missing; a value is
  malformed (times, dates, coordinates, enums); `agency_timezone` is not America/Toronto;
  `feed_info.txt` is missing (version selection needs its dates); a reference is dangling
  (route, service, stop, trip, parent station); IDs repeat; or a trip has fewer than two
  stops, repeats a `stop_sequence`, departs before it arrives, or goes back in time. Empty
  arrival/departure times (allowed by GTFS for non-timepoints) are rejected because LTC never
  sends them; if that changes, the feed is held back and we add interpolation. The real
  2026-11-29 feed passes. Not loaded yet: shapes (Phase 2 map) and transfers (§5.2 uses its
  own 150 m / 4 min rule).
- **Streaming CSV (measured).** Parsing the full feed (619,098 stop times) by building all
  records first peaked at about 1.1 GB RSS. Validating row by row brought it to about 550 MB
  RSS and 2.3 s, and it completes under a 256 MB heap cap (370 MB RSS). Retained data is about
  85 MB. A 512 MB container is enough for the loader.
- **Feed logger logs every stop (founder decision).** §4.4 asks for watched stops plus stops
  within 1.5 km of campus. There are no users yet and campus locations wait on H5, and
  history cannot be backfilled, so the logger records every stop LTC reports. Measured on a
  weekday evening: about 45 observations per 30 s poll (~130k rows/day; more at rush hour),
  tens of MB a day. Revisit once buildings are confirmed if storage cost matters.
- **When a bus "passed" a stop (measured).** Across 10 consecutive snapshots (2026-11-25
  evening, all routes): LTC drops a stop from its trip once passed (376 drops; the last
  prediction was usually 0–60 s before the drop, at most ~3 min ahead, sometimes up to 10 min
  stale) and drops the trip when it ends; no dropped stop came back. So an observation is the
  last prediction seen when the stop leaves the feed. Discarded, and counted in the logs:
  stops not seen within 120 s before vanishing (we were not watching, e.g. an outage), stops
  whose prediction was still over 10 min ahead (trip pulled, not run), and stops never given a
  time. Skipped stops and cancelled trips are logged with no time. Known imprecision: a stale
  prediction is logged as is; the true departure is somewhere between it and the poll where
  the stop vanished.
- **`rt_observations` columns beyond §4.4.** `trip_id` and `stop_sequence` form the primary
  key with `service_date`, so a restart or a second poller can never log a stop twice
  (`on conflict do nothing`); stats still key on route, stop and time, not trip_id.
  `was_skipped` is separate from `was_canceled`: about 1,000 stops are `SKIPPED` in every
  snapshot, which is not the same as a cancelled trip. `scheduled_departure_secs` is nullable
  because some skipped stops never carry a time. No user data.
- **LTC real-time quirks (seen 2026-11-25).** (1) The first `CANCELED` trip: route 17, every
  stop `SKIPPED`. (2) `direction_id` 11 on 15 route 10 trips; the spec allows only 0/1, so the
  decoder keeps the trip and records the direction as unknown. (3) Every added trip is sent
  twice in the same snapshot, once `ADDED` and once `DUPLICATED`, same trip_id, identical
  stops; the tracker keeps the first copy. Fixture set `ltc/2026-11-25` (routes 02, 04, 10, 17)
  contains all three.
- **Poller is off unless `POLLER_ENABLED=true` (default).** §4.1 allows one poller for the
  whole system, so dev servers and test runs never poll LTC. Turning it on requires
  `POLLER_CONTACT` (the User-Agent contact), which is still waiting on founders. It polls
  Trip Updates only; Vehicle Positions and Alerts are added with the routes that use them (M3).
- **Integration tests get one database per vitest worker** (`bustle_test_<worker id>`,
  recreated per test file). With two database test files, a shared `bustle_test` was wiped by
  one file while the other was using it.

## 2026-11-25 (M3)

- **Device secret format (default).** `POST /v1/devices` returns `secret` =
  `<device uuid>.<32 random bytes, base64url>`, sent as `Authorization: Bearer <secret>`. The
  id finds the row; the SHA-256 (hex) of the whole secret is compared with `timingSafeEqual`.
  Only the hash is stored. `last_seen_at` (for the 180-day purge, §9) is written at most hourly
  so a request is not also a write. `platform` and `app_version` are taken at creation (§7.3
  columns); the settings row is created in the same statement, so it always exists.
- **Every route except `/v1/health`, `/v1/status` and `POST /v1/devices` needs a device**,
  including `GET /v1/stops` (no user data, but it stops anonymous scraping of a large list).
  `device_id` comes only from the secret, never from a body or path.
- **Which stops count (default).** `GET /v1/stops` and the home-stop check in
  `PUT /v1/places` use the same feed version: the one in force today (Toronto), else the next
  one to start (today LTC's only zip is the one starting 2026-11-29). With neither, both
  answer 503 `no_static_feed`. Only boarding stops (`location_type` 0) are listed or accepted.
  `/v1/stops` carries an ETag per feed version and `Cache-Control: private, max-age=3600`.
- **Settings (default).** Bounds: `arrive_buffer_min` 0–60, `heads_up_min` 1–60,
  `home_gap_min` 30–720. Quiet hours are a start/end pair of local seconds-of-day (may wrap
  midnight) or null. The only toggle stored now is `show_class_names` (§5.4); other toggles
  are added with their features. `PUT` replaces all editable fields; the pause is separate.
- **Pause (default).** `POST /v1/pause {until}` stores `paused_until`; alerts resume on that
  date. It must be after today (Toronto) and at most 400 days ahead; `null` resumes now.
- **Places (default).** `PUT /v1/places` replaces the whole list (0–3 stops, no repeats,
  `walk_minutes` 0–60 default 4, optional label ≤ 40), kept in the order sent (`position`).
- **Schedule items (default).** Label ≤ 40 (trimmed, non-blank), room ≤ 20, building code
  checked for format only (≤ 8 of `A–Z a–z 0–9 &`) until the checked list lands (M2/H5),
  ISO weekdays, start 0–86 399 and end after start up to 86 400, last date ≥ first,
  `interval_weeks` 1–4, ≤ 60 distinct exception dates, `kind` default `class`. IDs are random
  UUIDs; a malformed or another device's id is 404. The 61st item is 409 `limit_reached`; the
  count runs under a row lock on the device, so concurrent creates cannot pass it.
- **Feedback (default).** `plan_id` is a UUID with no foreign key until `commute_plans` exists
  (M4). One answer per plan per device (a second tap replaces it). `device_id` is nullable so
  the retention job can unlink it after 30 days (§9). Until M4 adds an ownership check, a
  device can post feedback for any plan id; it is stored under that device and cannot read
  or change anyone else's rows.
- **Rate limits in-house, no dependency (default).** Fixed windows in memory (one server
  process, §7.1): 600/min per IP on every request (loose because campus Wi-Fi puts many
  students behind one address), 120/min per device, 20 device creations per IP per 10 min,
  20 feedback posts per device per hour. 429 `rate_limited` with `Retry-After`. Behind a
  hosting proxy, Fastify's `trustProxy` must be set for `request.ip` to be the client; that
  is a deploy-time setting (H1).
- **Error codes.** 400 `invalid_request` (message names fields, never values), 401
  `unauthorized`, 404 `not_found`, 409 `limit_reached`, 422 `unknown_stop`, 429
  `rate_limited`, 503 `no_static_feed`; others unchanged.
- **Authorisation matrix.** All routes are registered inside one plugin, so the test collects
  them with an `onRoute` hook and fails if any lacks a row (HEAD routes count as their GET).

## 2026-11-25 (M4)

Commute planner pure functions in `packages/gtfs` (`timetable`, `search`, `choose`, `day`,
`plan`, `geo`). Every item below is a **default** chosen while building; founders may change
any of them.

- **"Latest departure" is the latest time to leave home** (bus departure − that home stop's
  walk minutes), so several home stops compare fairly. Ties go to the earlier arrival. The
  §5.3 one-minute margin is not included; the live monitor (M5) adds it.
- **Never recommend arriving more than 90 min before the target.** Without a limit, a 6:30
  class before the first bus would be "planned" on the previous night's last bus. Nothing in
  the window gives `NO_ROUTE`.
- **Backup:** if the primary's bus is missed, the earliest door arrival among options leaving
  later and starting on a different bus (ties: direct, then later departure). "Minutes late"
  is measured against the class start (not the buffered target) and rounded up; 0 means it
  still arrives before class.
- **Safe:** the latest earlier option that shares no bus with the primary (so it is really
  safer), with the same direct-over-transfer rule as the primary.
- **Transfers:** per first bus, the connection arriving earliest; ties go to the shorter walk
  between the two stops, then the longer connection. No transfer between two trips of the same
  route (ride the second bus from home instead). The 150 m walk has no time of its own beyond
  the 4-minute minimum connection.
- **Timetable for a date includes the previous service day's trips**, placed by real
  service-day origins (23 h or 25 h earlier on DST days), so after-midnight buses count for
  early-morning items and late-night returns. Times are seconds after the plan date's origin.
- **Trip home:** may end at the home stop or any stop within 150 m of it (usually the
  other-direction stop across the street; §4.2 forbids merging them), with the home stop's walk
  minutes. Lists the next 3 buses (one per bus, by arrival home) and "tonight's last bus": the
  latest departure before 04:00 local the next morning. A class ending after that has a
  `NO_ROUTE` return.
- **Skips and pause:** a skip is a date plus an item, or a whole date. `pausedUntil` is the
  first day alerts resume. Repeating every N weeks counts from the Monday of the first date's
  week.
- **A date outside every term gets no commutes.** `AcademicCalendar` is a type only; its data
  is M2 (waiting on H6). The server must pass a calendar; until then it needs a stand-in term
  (for example the schedule items' own first and last dates).
- **Walk hint** compares the home stop's walk minutes plus the straight-line estimate from the
  home stop to the building (§4.5) with the primary's leave-to-door time; shown when within 5
  min. It needs building coordinates, which arrive with M2, so no hint is shown until then.
- **`@bustle/gtfs` now depends on `@bustle/shared`** (workspace package, not a new external
  dependency) for `serviceDayOrigin` and `serviceTimeToInstant`.
- **Speed (measured, full LTC feed, 5,225 trips on a weekday):** `indexFeed` 60 ms once per
  feed version, `timetableOn` 32 ms per date, `planDay` about 220 ms per student-day (3 home
  stops × 3 campus stops, two blocks). `planDay` takes a prebuilt timetable so the nightly job
  shares one per date. Fine for launch; the next win if needed is reusing second-leg indexes
  across home stops.

## 2026-11-26

- **Service alerts (`GET /v1/alerts?routes=`).** The poller runs a second loop for LTC's
  Alerts feed (own backoff; same 30 s cadence). The route returns alerts active now that name
  any requested route, with the period active now and `as_of` (the feed's timestamp). Before
  any alerts feed has arrived it answers 503 `alerts_unavailable`, because "unknown" must not
  look like "no alerts" (§5.5). Behind device auth like `/v1/stops`. At most 20 route IDs per
  request; alert text is CRLF-normalised and capped at 4,000 characters. An alert naming no
  route or stop is dropped (it cannot be filtered to anyone); none seen in real data.
- **Job scheduling: an in-process daily timer, not pg-boss (founder decision).** Enough while
  the server is one process (§7.1). `runDaily` computes the next Toronto wall-clock time
  (tested on both DST change days; a skipped time runs just after the gap, a repeated time
  runs once). A failed job is logged and retried at the next run. Revisit pg-boss when jobs
  need retries, many runs per day, or more than one process. The static refresh runs in the
  polling process (`POLLER_ENABLED`) at startup and daily at 03:30, archiving to Postgres.
- **Stand-in campus data until H5/H6 (founder decision).** `data/campus/stand-in-stops.json`
  lists the 13 real boarding stops within 500 m of Western's main campus centre with §4.5
  walk minutes; every building uses the same list, and `/v1/today` says
  `campus_data: "stand_in"`. The term is each student's own earliest first date to latest
  last date, with no closures, so reading week and holidays are not skipped yet (the student
  can pause). No walk-instead hint until buildings have coordinates. Replace both with M2 data.
- **Commute plans (`commute_plans`, migration 0004).** One row per device, service date, kind
  and schedule item; re-planning updates the row so its id stays stable (feedback refers to
  it), and only rows still `PLANNED` or `NO_ROUTE` are replaced or deleted, so a commute being
  monitored (M5) is never overwritten. The planner's full result is stored as `jsonb`;
  `state`, `target_at` and `leave_at` are columns for M5's queries. `feedback.plan_id` now
  references it with ON DELETE SET NULL (plans live 30 days, feedback 12 months), and feedback
  for a plan the device does not own answers 404, like a plan that does not exist.
- **When planning runs.** Every process re-plans a device after a successful write to its
  settings, pause, places or schedule items (one hook on the authenticated routes; runs per
  device are serialised). The polling process plans everyone at 03:00 Toronto and again when
  the static version in force changes. Timetables are built from the archived zip of the
  version in force (same bytes and validation as the loader), so `pnpm gtfs:load` now
  archives what it loads.
- **Planner fix: no transfer at an origin or destination stop.** Found by the integration
  test and by a run on the full feed: with the 90-minute "not too early" rule, the planner
  could replace a direct bus that arrives too early with riding on from one campus stop to
  another (13 to Delaware Hall, then 02 one stop from Talbot College to Natural Science), and
  the trip home could start with a ride between two campus stops. A transfer whose connection
  is at one of the origin or destination stops is now dropped; the direct option covers it.
- **Measured on the full LTC feed (2026-12-01, one student, 13 stand-in campus stops).** First
  plan after start-up 2.5 s (parse and index the feed once) with RSS about 720 MB; each further
  student about 0.2 s. The container needs about 1 GB, or the feed parse needs trimming,
  before launch (H1 sizing).
- **Departures at a stop (`GET /v1/departures?stop_id=`).** Built on the planner's per-date
  timetable for the version in force (`Timetables.forDate`, shared with the planner, so it
  includes the previous service day's after-midnight trips), merged with the poller's latest
  Trip Updates by a pure `departuresAt` in `packages/gtfs`. Shows departures from now to 90
  minutes ahead, at most 10, sorted by the time shown; visits with `pickup_type` 1 and a
  trip's last stop are left out. Live data matches on `trip_id` + `start_date` (the visit's
  service date) and then `stop_sequence` + `stop_id` (live stop IDs do not always exist in the
  static zip). Only `SCHEDULED` and `CANCELED` entities match a timetabled trip; `ADDED` and
  `DUPLICATED` are extra service with no static row and are not listed yet. If the trip is in
  the feed but every update has a higher sequence than this stop, the bus has passed (LTC
  drops passed stops) and the departure is omitted. A trip in the feed with no update for this
  stop keeps its timetabled time, labelled scheduled. **Statuses:** `scheduled` (no live data
  for the trip), `on_time`, `late` (≥ 3 min after the timetable, the same threshold as alert
  hysteresis, §5.4), `early` (≥ 1 min before: a bus leaving early is the risky case),
  `cancelled` (trip `CANCELED`) and `skipped` (stop `SKIPPED`); cancelled and skipped keep the
  timetabled time and stay in the list so the student sees them. `delay_minutes` is live only.
  The response's `realtime` says `live`, `stale` (latest feed older than 120 s, the poller's
  rule; every time is then scheduled, §5.5) or `unavailable`. No version in force today
  answers 503 `no_static_feed` (unlike `/v1/stops`, an upcoming version is no use here); a
  stop not in that version answers 404 `stop_not_found`. Behind device auth and the device
  rate limit like `/v1/stops`.

## 2026-11-25 (working method)

- **Two or three sessions build in parallel (founder decision).** The lead session hands
  independent parts to agents in separate git worktrees, each on its own branch, and reviews
  and merges their work. A single session only when there is a reason (one change everything
  depends on, or nothing independent to hand out), noted in `docs/PROGRESS.md`. Recorded in
  CLAUDE.md §1. Also decided: pushes go through Expo's HTTP API with plain `fetch`, not
  `expo-server-sdk` (no dependency for ~40 lines; changes the CLAUDE.md §3 stack entry), and a
  push token registered by one device is cleared from every other device (resolves Q16).

## 2026-11-25 (M5 monitor)

- **The monitor is a pure step function** (`packages/gtfs/src/monitor.ts`): stored state, the
  plan, the live feed and the time in; next state and at most one message out. The server
  persists state and sends; `(kind, sequence)` from the message completes the §5.4 key.
- **Live lookup** (`live.ts`): matched on trip_id + start_date + stop_sequence. A trip in the
  feed whose first listed stop is past ours means the bus has gone (same rule as the logger).
  With no prediction for the alighting stop, the boarding stop's delay is carried forward.
- **Defaults chosen (founders may change):**
  - Leave-now goes out on the first tick at or after leave_at. If the server first sees a
    commute more than 1 min after leave_at (down, or the bus came early) it switches to the
    next bus instead of sending a late "leave now".
  - A broken bus before anything was sent is swapped silently; alerts then name the new bus.
    After any alert, a swap is one `update`.
  - A late bus is swapped only for the stored backup, and only if the backup arrives earlier
    and the late bus would miss the class start.
  - With no bus left that gets there: one `no_route` message (unless the class has started),
    then the commute is EXPIRED.
  - DONE when the bus leaves the home stop (live), or 5 min after its departure otherwise.
  - Caps: one of the four pushes per commute is kept for "leave now" until it has gone out.
    Messages held by caps or quiet hours are logged as held and count as "told", so they are
    not retried every 30 s.
  - Phase 1 stops watching once the bus has left the home stop, so a transfer that breaks
    while the student is on the first bus is not alerted (on-trip alerts are Phase 3 Ride mode).
  - A feed going stale switches forecasts to the schedule; if that moves leave_at by 3 min or
    more, the student gets an update labelled as scheduled. Honest, at the cost of a push.
- **Verified:** 44 unit tests on the real route 2 / route 4+2 plans and real RT snapshots;
  9 injected bugs (hysteresis, margin sign, transfer gap, skipped alighting stop, quiet-hours
  exception, leave-now reserve, sequence numbering, "passed" comparison) each caught.

## 2026-11-25 (M5 notifier)

- **Expo push over plain `fetch`, no `expo-server-sdk` (founder decision).** No new dependency.
  `apps/server/src/notify/expo-push.ts` posts to `https://exp.host/--/api/v2/push/send` (at
  most 100 messages per request) and `/push/getReceipts` (at most 1,000 ids), with a 10 s
  timeout, `Authorization: Bearer $EXPO_ACCESS_TOKEN` when set (§10.4; optional so local runs
  work, must be set in production), and zod on every response. Checked against Expo's
  "Sending notifications" page on 2026-11-25: `ttl` (seconds; default four weeks), `priority`,
  `sound` (iOS), `channelId` (Android; **a channel the phone has not created means the
  notification is not shown**, so the app must create `leave-alerts` and `digests` before the
  first push), `interruptionLevel` (iOS: `time-sensitive`), `collapseId` (both platforms; on
  iOS it also replaces a displayed notification) and `tag` (Android: replaces a displayed
  notification). Receipts are ready about 15 minutes after sending and kept 24 hours. Expo's
  error `message` text can contain the push token, so only the error code (`details.error`)
  is kept, logged or stored. A failed send request becomes an error ticket per message with
  our code (`http_500`, `timeout`, `network`, `bad_response`); it is not retried, because a
  retry after a timeout could deliver twice and the idempotency row already exists.
- **Notification log (`notification_log`, migration 0005).** Primary key
  `(plan_id, kind, sequence)`; the row is inserted before sending with `on conflict do
  nothing`, and no inserted row means do not send (§5.4), which also holds under concurrent
  sends (tested). The insert selects from `commute_plans` where the plan belongs to the given
  device, so an alert can never go to a device that does not own the plan (§10.3). Statuses:
  `pending` → `sent` (Expo ticket) → `ok`/`error` (receipt); `suppressed` (quiet hours or cap,
  logged, never sent); `failed` (no token, Expo refused it, or the request failed). `error`
  holds a code only. `device_id` cascades from devices and is indexed with `sent_at` for the
  12-per-day cap, counted on the Toronto date over `sent`, `ok` and `error` (pushes that
  reached Expo). `commute_plans.monitor jsonb` was added in the same migration for the
  monitor's state.
- **Delivery settings.** Leave-now (`timeSensitive`): TTL 120 s (§5.4), Android channel
  `leave-alerts`, iOS `time-sensitive`. Everything else: channel `digests`, iOS `active`, TTL
  15 minutes unless the caller passes one (Expo's four-week default would deliver a stale
  commute alert). All alerts use `priority: high` and the default sound, since every one is
  something the student must see in time. Collapse key `plan-<plan id>` (`collapseId` and
  `tag`) so each commute holds one notification slot (§5.4 replace, don't stack). The caller
  formats title, body and data; the notifier adds nothing to them (§5.4 lock-screen rule).
- **Receipts.** `checkReceipts()` runs every 5 minutes in the polling process, asks for
  receipts of up to 1,000 `sent` tickets at least 15 minutes old, and records `ok`/`error`.
  A receipt `DeviceNotRegistered` clears that device's push token (§5.4). A ticket still
  without a receipt after 24 hours is marked `error`/`no_receipt`. Known limit: the log does
  not store the token, so if the app registered a new token between the send and the receipt,
  that new token is cleared too; the app re-registers it on its next launch. A ticket-level
  `DeviceNotRegistered` clears the token only if it is still the one sent to.
- **A push token belongs to one device (founder decision, Q16).** `PUT
  /v1/devices/me/push-token` clears the same token from every other device in the same
  statement, so a reinstalled phone is not alerted twice by its old device record. The old
  device then expires after 180 days inactive (§9).

## 2026-11-25 (M5 monitor loop)

- **Send, then save.** Each tick steps every due commute, sends its message through the
  notifier, then saves the state. A crash between the two repeats the same (kind, sequence),
  which the notifier's log refuses; saving first would lose the alert instead. Saves are
  optimistic (`updated_at` must be unchanged), so a planner write or a concurrent request is
  never overwritten; the next tick retries. One lock per plan serialises the loop and
  "I missed it" inside the process.
- **The loop runs every 30 s on its own timer**, not on each new feed, so schedule-based alerts
  continue when LTC's feed is down (§5.5). It runs only in the polling process (one per system).
  Live data is `NO_LIVE` whenever the poller says the feed is stale (> 120 s).
- **Due commutes:** outbound, in an active state, planned to leave within 75 min (monitoring
  starts at 60 min), service date today or yesterday. Class start comes from the item's start
  time on the service date, not from target − buffer, so a later buffer change cannot move it.
- **Names in alerts:** route short names without leading zeros ("2"), stop names without LTC's
  " - #538" suffix.
- **`POST /v1/plans/:id/missed`:** 404 unless the plan is this device's (checked in the route
  and again in the monitor), 409 `plan_changed` on a save conflict, 503 when the process has no
  monitor. Response `{id, state, leave_at}`.
- **Not exercised live yet:** the timer wiring in `main.ts` runs only with `POLLER_ENABLED` and
  `POLLER_CONTACT`, and the contact email waits on the founders. The tick itself is tested end
  to end against Postgres (normal morning, restart, crash between send and save, live
  cancellation, "I missed it", other device), and 7 injected bugs were each caught.
## 2026-11-25 (M5 return alert)

- **The trip-home digest is a pure step function** (`packages/gtfs/src/return-alert.ts`,
  `stepReturn`), like the outbound monitor: stored state, the planned return, the live feed and
  the time in; next state and at most one message out. States `PLANNED` → `DONE` (sent or
  held) or `EXPIRED` (first seen too late). One message per return commute: kind `return`,
  sequence 0, never time-sensitive. Text in `apps/server/src/engine/return-text.ts`.
- **Defaults chosen (founders may change):**
  - Sent at the first poll 10 minutes before the block's last class ends
    (`RETURN_LEAD_SECS`). If the server first sees it more than 5 minutes after the class
    ended (`RETURN_GRACE_SECS`), nothing is sent: no late digest.
  - Lists up to 3 buses home (as the planner does), from live predictions where there are
    any, ordered by arrival home (ties: later departure). A bus that is cancelled, skipped at
    either end, already gone, or leaves before the student can walk to it from class (its
    leave time more than 1 min before the later of now and the class end) is dropped. The
    remaining planned buses move up; when the server passes a finder (same shape as the
    monitor's `findAlternative`) the list is topped up from the schedule, skipping buses
    that also turn out broken.
  - Tonight's last bus is always shown. When it leaves within 60 minutes of the class end
    (`LAST_BUS_WARN_SECS`) the text adds "leave by" its leave time. If it is cancelled or
    gone, the text says so.
  - If no bus home is left at all, the digest still goes out once, saying so ("No bus home
    after 11:20 · Last bus already left. Open the app for options.").
  - Every time without live data is marked "(scheduled)" (§5.5), including the last bus,
    which is usually hours away and so usually scheduled.
  - Quiet hours hold the digest unless the class itself ends inside them (same rule as
    `isQuiet`); the 12-per-day cap also holds it. A held digest is logged and counts as done.
- **For the server wiring:** a finder for returns needs the planner's return stops (home stops
  plus stops within 150 m), which `plan.ts` keeps private (`returnStops`); export it, or pass
  no finder and rely on the planned list.
- **Verified:** 23 tests on the real route 2 return (Monday class ending 11:20, and one ending
  0:20 after midnight) with hand-made live stops, 10 text tests; 8 injected bugs (catchability
  measured from now instead of the class end, lead-time boundary, grace boundary, quiet-hours
  exception, cap boundary, sort by departure instead of arrival, last-bus flag without the
  ok check, missing scheduled label) each caught.
- **Wired (lead):** the monitor tick also steps planned return commutes due within 15 min and
  marks them DONE or EXPIRED. It passes no finder, so a dropped bus is not replaced from the
  schedule: the digest lists the remaining planned buses (up to 3) and the last bus. Exporting
  the planner's private `returnStops` would allow top-ups later if founders want them.
## 2026-11-25 (M5 skips)

- **Skips table (`skips`, migration 0006). New data field: needs founder approval and a row in
  the CLAUDE.md §9 table and the privacy policy.** `(device_id, date, item_id, created_at)`;
  `item_id` null skips the whole date. Unique on `(device_id, date, item_id)` with `NULLS NOT
  DISTINCT` (Postgres 15+; we run 18), so a date has at most one whole-day skip. Both
  `device_id` and `item_id` cascade on delete, so deleting a device or a class deletes its
  skips. Proposed §9 row: "Skips (date, schedule item) · Compute commutes · Same as schedule
  items; skips dated in the past purged" (they do nothing once the date is over; for the M9
  retention job). There is no export route yet; when `GET /v1/devices/me/export` is built it
  must include skips.
- **Routes (defaults).** `POST /v1/skips {date, item_id?}` skips a whole date or one class on
  one date ("skip this class this week": the app sends the date of the next occurrence). The
  date must be today or later and at most one year after today, both on the Toronto date
  (400 otherwise); another device's class or a missing one is 404. 201 when added, 200 when it
  already existed. Whether the class actually occurs on that date is not checked (a skip on a
  day without the class is harmless). `GET /v1/skips` lists skips from today on.
  `DELETE /v1/skips {date, item_id?}` undoes one (204, or 404); the skip goes in the body
  rather than the URL so no schedule data sits in a URL (§7.2). Device rate limit only, like
  the other plan-input writes. Every successful write triggers the existing re-plan hook.
- **`POST /v1/plans/:id/skip` (default).** Allowed while the commute is `PLANNED`,
  `MONITORING`, `HEADS_UP_SENT`, `NO_ROUTE` or `REPLANNED` (and again when already `SKIPPED`:
  a second tap is a no-op). After "leave now" (`LEAVE_SENT`, `DONE`, `EXPIRED`), or for a past
  service date, it answers 409 `too_late`. Another device's plan is 404. **Skipping an
  outbound commute means not going in for that campus block:** every class in the block gets a
  skip row for that date, which also removes the trip home. **Skipping a return** only marks
  that return `SKIPPED`; the classes and the outbound stay, and no skip row is written (a skip
  row would drop the last class and move the return to an earlier one). The response lists the
  skip rows added.
- **Skipped commutes and re-planning.** A skip immediately marks every live commute it covers
  (`PLANNED` through `REPLANNED`, not after "leave now") `SKIPPED`, so the monitor stops before
  the re-plan runs. Re-planning never updates a `SKIPPED` row; it deletes it once the planner
  no longer produces that (kind, item) slot, which is the case whenever its classes are
  skipped. So a block skipped from the outbound disappears from `/today` after the re-plan
  (the app shows it from `GET /v1/skips`), and a skipped return stays visible as `SKIPPED`.
  Undoing a skip deletes the `SKIPPED` rows it covers so the re-plan plans them afresh, even if
  the re-plan after the skip had not run yet. Known limits: a skipped return has no undo yet,
  and it is lost (planned again) if its block changes or a whole-day skip on that date is
  added and undone. The live monitor must only write state for rows still in the state it
  read, or a tick racing a skip could overwrite `SKIPPED`.
- **Verified:** 24 route tests (validation, Toronto date boundaries both ways, ownership, plan
  states) and 6 planning tests on the real route 13 schedule (block skip, return skip kept
  through re-plans, whole-day skip and undo, undo before the re-plan, skipping a monitored
  commute's class plans the next class, other dates untouched), plus authorisation-matrix rows
  and the delete-device test. Six injected bugs (plan and item lookups not device-scoped, UTC
  instead of Toronto date, `SKIPPED` replaceable by re-planning, undo leaving `SKIPPED` rows,
  outbound skipping only its own class) were each caught, then reverted.

## 2026-11-25 (M6 start)

- **Mobile app starts before the final name and bundle ID (founder decision).** H3 is still
  open, so `apps/mobile` is scaffolded with the working name "Bustle" and a temporary bundle
  ID, `dev.bustle.placeholder`, held in one config file. It must be replaced before the first
  EAS build that goes to TestFlight or the Play closed track; nothing store-facing uses it.

## 2026-11-25 (M6 mobile scaffold)

- **Expo in the pnpm workspace.** Expo SDK 58.0.26 (React Native 0.88.1, React 19.3.0). The
  Expo monorepo guide says SDK 54+ supports pnpm's isolated installs and configures Metro for
  monorepos itself, so there is no `metro.config.js` and no `nodeLinker: hoisted`. If a native
  build fails to resolve a module, hoisting is the documented fallback. `react-dom` arrives as
  an optional peer of Expo's web runtime; `pnpm-workspace.yaml` overrides it to the 19.3.0 that
  SDK 58 bundles so it matches `react`. `platforms` is iOS and Android only.
- **Fonts load from the bundle at startup, not embedded natively.** Inter 400/500/600 and Sora
  700 come from the official `@expo-google-fonts` packages (OFL) and are registered with
  `useFonts` under their export names, while the splash screen stays up. The Expo docs prefer
  the `expo-font` config plugin (embedding), but embedded fonts are named differently per
  platform (file name on Android, PostScript family on iOS) and that cannot be checked here
  without a device build. With `useFonts` the names are identical on both and are tested.
  The files are still in the app bundle, so nothing loads from the network. Revisit once
  development builds run on a phone.
- **How mobile tests run.** Root Vitest runs `apps/mobile/src/**/*.test.ts`: pure modules only
  (tokens against DESIGN.md, contrast, fonts, strings, tab list, app config). React Native
  components are not rendered in tests: that needs jest-expo or a testing library, which are
  outside the §3 list. Maestro covers screens later (§8). Typed routes are off so `tsc` gives
  the same result in CI as locally (they rely on files generated by `expo start`).
- **Android cleartext off through `expo-build-properties`** (Expo first-party, build-time
  only). `usesCleartextTraffic` is not an app config key. Debug builds still allow cleartext
  for Metro through Expo's debug-only manifest; release builds do not.
- **API base URL** is set at build time from `BUSTLE_API_URL`, HTTPS only, and left out of
  `extra` when unset (Expo turns a `null` there into `{}`).

## 2026-11-25 (M5 resume after a crash between send and save)

- **Problem (found by the replay harness).** The loop sent, then saved. A crash between the two
  left the old state in the database, and the next tick judged the bus again from it. The log's
  unique (plan, kind, sequence) stops only an exact repeat. On real trip 2386523
  (`data/fixtures/ltc/2026-11-25`) the prediction jumped 2:50 earlier on the next poll; still in
  `HEADS_UP_SENT`, the monitor found the leave time over a minute past and sent "No bus gets you
  there on time" just after "Leave now" had gone out. A bus-switch update had the same weakness
  (the new bus lived only in the lost save).
- **Fix: record the intent, send, then save.** Before sending, the monitor writes the state and
  plan the commute moves to once the message is out into `commute_plans.monitor.pending`, with
  the message's (kind, sequence), leaving the state in force (and the `state` column) as it was.
  On load the pending state is used only if `notification_log` holds that key, i.e. the notifier
  got as far as recording the send; otherwise it is ignored and the commute steps again from the
  state in force. A resumed commute is saved on its next tick even with nothing to send, so the
  `state` column catches up. Every send writes a fresh intent first, so a stale pending entry can
  never match a later log row. No migration and no new data: `pending` is a key inside the
  existing JSON column.
- **Why not the other options.** Rebuilding the state from `notification_log` on load (fold the
  logged kinds into the counts and phase) works for heads-up and leave now but not for an
  update: the log holds neither the new bus nor what the student was told, so a re-step would
  switch again and send a second update. Storing those in the log needs a migration. Saving the
  new state before sending (in the same transaction as the log insert) is simpler still, but it
  is the ordering awaiting founder sign-off, so it was not taken.
- **What did not change.** A send is still never lost by the ordering: a crash before the log
  insert discards the intent and the alert goes on the next tick. The one existing loss window
  remains: a crash after the log row is inserted and before Expo is called counts as sent (as
  it did before). Behaviour change: if the row changed between load and the intent write (a
  skip, the planner), nothing is sent that tick; before, the message went out and only the save
  failed. "I missed it" answers 409 `plan_changed` in that case, as for a save conflict.
- **Verified.** Replay: the 2386523 crash case (failed before the fix), every poll of four real
  commutes crashing after send in turn (alerts and final state identical to no crash), and a
  crash before send (alert goes on the next poll). Postgres (`monitor-loop.test.ts`): crash after
  leave now then a 2:50-earlier prediction (no update, ends `DONE`); crash after a cancellation
  update (resumes on the backup, one update, leave now at 13:58); crash before send (alert on
  the next tick); resumed state saved with nothing to send; skip between load and send (nothing
  sent). Six injected bugs (log match ignoring kind, pending never adopted, lock on the adopted
  phase instead of the row's, replay adopting without the log, resumed commute not saved,
  intent conflict ignored) were each caught, then reverted.

## 2026-11-25 (M6 API client)

- **Client on plain `fetch`, schemas from `@bustle/shared`.** `apps/mobile/src/api/client.ts`
  covers what onboarding needs (devices, push token, places, schedule items, settings, stops).
  Request bodies are parsed with the shared zod schemas before sending (so defaults such as
  `walk_minutes: 4` are applied and a bug fails with field names, never values) and every
  answer is parsed too. Every failure is one `ApiClientError` with a `kind` (`http`, `network`,
  `timeout`, `aborted`, `bad_response`, `invalid_request`, `not_configured`), the HTTP status
  and the server's error `code`. Timeout 15 s per request, 30 s for the stop list. The mobile
  tsconfig gains `allowImportingTsExtensions` to type-check the shared package's `.ts` imports;
  Metro bundles them without a config change.
- **Device secret in the keystore only, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`.** "This device
  only" keeps a backup or phone migration from copying the secret, so two phones never share a
  device; "after first unlock" lets a future notification action ("I missed it") call the API
  on a locked phone. The `expo-secure-store` config plugin is not added: by default it declares
  a Face ID usage string (we use no biometrics, and §12.0 forbids declaring unused permissions)
  and Android backup rules (backup is already off).
- **A rejected secret (401) is replaced once.** The client clears it, registers a new device,
  and resends the request once; a second 401 is thrown. Concurrent first calls share one
  registration, and calls that see the same secret rejected share one replacement. The old
  device's places and schedule are gone, so the app invalidates every query and the screens
  see an empty setup. `DELETE /v1/devices/me` never registers a device: no stored secret sends
  nothing, and a 401 counts as already deleted.
- **Delete my data** cancels queries in flight, deletes on the server, then forgets the secret,
  clears the query cache and resets local state. If the server call fails nothing local is
  wiped, so the student can retry.
- **Open: iOS keeps Keychain items after the app is deleted.** A reinstall on iOS therefore
  reuses the old device (and its server data) instead of starting fresh as §10.3 says. The
  usual fix is a marker in ordinary app storage (wiped on uninstall) checked at startup; that
  needs `expo-file-system` or AsyncStorage, a dependency to approve. Not done.
- **Query defaults.** Reads retry at most twice and only when there was no answer or a 5xx;
  never on a 4xx (a 429 retried would deepen the rate limit). Writes never retry by themselves.
  The stop list is cached in memory for the session (fresh for an hour); persisting it across
  launches waits for the offline-cache work and its storage dependency.
- **Stop search** (`stop-search.ts`, on the device): a stop code (with or without "#") or the
  words of the name in any order, each as a word prefix, accents and punctuation ignored, "&"
  read as "and". Exact code, then code prefix, then names starting with the first word typed,
  then other name matches; ties by name, then stop ID.
- **Zustand holds only the setup draft** (the home stop picked before it is saved), in memory.

## 2026-11-25 (M6 class entry)

- **Manual class entry and edit (§6 item 2), not designed.** Routes `src/app/class/new.tsx` and
  `src/app/class/[id].tsx`; logic and form pieces in `src/class-entry/`. One scrolling screen in
  timetable order: course code, building code, room (optional), days (Mon–Sun chips), start,
  end, then a dates card. Built from the shared `Button`, `Card`, `ListRow` and
  `PlaceholderScreen` on tokens. `src/components` has no text input or chip, so two local
  pieces were added (`TextField`: card fill, `control` border, accent 2 px when focused, `warn`
  2 px plus words for an error; `Chip`: selected = accent fill, as DESIGN.md "chips"). Move
  them to `src/components` when a second screen needs them. Founders to review the screen.
- **Typed times, no picker.** The student types "930", "9:30", "9.30pm" or "14:30"; am/pm chips
  sit beside the field and the time as understood shows under it ("9:30 am", or "(guessed, tap
  am or pm to change)"). With no am/pm, a start of 8–11 is morning and 12–7 afternoon; an end
  is the first matching time strictly after the start ("1020" after 9:30 am is 10:20 am, "120"
  after 11:30 am is 1:20 pm). A leading zero, 0 or 13–23 reads as 24-hour. Midnight as an end
  is 86 400. No new dependency. Times are local seconds-of-day as the schedule item stores them.
- **Same rules as the server.** Each field is checked with the field schema from
  `@bustle/shared` `ScheduleItem` (label ≤ 40 after trim, building code letters, digits and &
  up to 8, room ≤ 20); limits shown in messages are read from the schema. The built request is
  then parsed with `ScheduleItemInput`; a mismatch throws, as it is a bug. Building codes are
  upper-cased with spaces removed. Errors appear only after the first save tap, all at once,
  each in words under its field. Editing keeps fields the form does not show (week interval,
  exception dates, kind).
- **Building is a code field until H5.** No building list is invented. `BuildingField` takes and
  gives only a code, so M2 can replace its inside with a searchable list without changing the
  form.
- **Default date range: today (Toronto) for 16 weeks, shown and editable.** There is no
  academic calendar yet (H6) and no term dates were taken from memory. 16 weeks covers a full
  term from any start; the card says "We do not know your term dates yet. Change the last day
  if you know it." and "Change dates" opens two YYYY-MM-DD fields. Risk: a class added late in
  a term keeps alerting into the break unless the student shortens it or pauses. One constant
  (`DEFAULT_RANGE_WEEKS` in `class-entry/dates.ts`); M2 replaces it with the current term.
  "Today" uses `Intl` with `America/Toronto` (no Temporal on the phone).
- **Fast entry.** Return moves to the next field; "Save and add another" saves, keeps the
  dates, clears the rest and shows "Saved <label>. Add the next class." Estimated at about 20
  seconds a class (about 30 key presses and 5 taps), so five classes fit in two minutes; not
  timed on a phone yet.
- **Errors and delete.** A failed save or delete shows a pink card above the buttons (offline,
  60-class limit, already deleted, rate limited, or "not saved, try again") and the form stays
  as typed. Delete is a destructive row on the edit screen behind a system confirmation.
- **Verified:** 82 unit tests (`clock`, `dates`, `form`, `save-error`), derived from §5.1, §6
  and the shared schema. Five injected bugs were each caught, then reverted: start guess
  widened to 7 am, midnight end not mapped to 86 400, end allowed to equal start, a one-day
  range rejected, weekdays left unsorted. Not run on a device (none here).

## 2026-11-25 (M6 onboarding)

- **"Onboarded" is derived from the server, not stored.** A local flag needs AsyncStorage or
  `expo-file-system` (not approved, Q24). At launch `app/index.tsx` checks the keystore: no
  device secret is a fresh install (Welcome, no network call, no device registered just by
  opening). With a secret it fetches places and schedule items: no home stop → Welcome; a stop
  but no classes → "Add your classes"; both → Today. If the server cannot be reached, an install
  with a device goes to Today (it must work offline), not back through setup. Consequences:
  leaving at step 4 (alerts) counts as set up, and the iOS reinstall issue (Q24) also skips setup.
- **No upload step yet; 03 becomes "Add your classes".** Recognition (M8) waits on founder
  samples (H4), so the upload button is left out (§12.0), not stubbed. The step sends the student
  to manual entry (`/class/new`, another branch) and shows Continue once a class exists, so it
  works whether entry returns with `router.back()` or not. Route renamed `add-classes`.
- **Sample content removed from the explainers.** The designs show "Route 2 at 8:40", "Richmond at
  Cheapside" and clock times; DESIGN.md says no sample content may ship. Welcome keeps the hero
  ("Leave in 12 min", tagged "What an alert looks like") with a generic headline; 05 describes
  each alert kind in words, all three as plain cards (the design's purple "leave now" card has no
  shared component). "No tracking" is dropped (Q8). Founders to check the wording.
- **Times on Check your classes carry a.m./p.m.** ("9:30 to 10:30 a.m.") although the design
  shows none: the student is checking what they typed, and evening classes exist.
- **"Arrive early by" steps by 5 minutes** (0–60, the server's range); saved with PUT
  /v1/settings only if changed, sending the other settings back unchanged.
- **Notifications.** `expo-notifications` 58.1.9 (§3-approved). Its config plugin adds only the
  iOS `aps-environment` entitlement (`development` by default; check it is `production` in the
  first store build). The library manifest adds `POST_NOTIFICATIONS` and
  `RECEIVE_BOOT_COMPLETED` (an install-time permission it uses to restore scheduled local
  notifications; we schedule none, but blocking it is untested). No exact-alarm permission, no
  background modes. Channels `leave-alerts` (high, "Leave alerts") and `digests` (default) are
  created at every launch and again before the prompt; a test checks the IDs against the
  server's notifier. iOS asks for alert and sound, not badge. A denial is final in the UI (Android
  would allow a second prompt; we never ask twice). Alerts are shown while the app is open.
- **Push token without an EAS project.** No project ID exists until H3, so token registration is
  skipped (a development-only warning, no token logged) and the server cannot push to this
  install. With a project ID, a failed registration shows one line and "Try again". The token is
  sent only from step 4; refreshing it at launch (needed after a 401 replaces the device) is
  left for M7.
- **"Stops near me" not built.** It needs `expo-location`, a location-denied state and an
  explainer screen that are not designed, and its config plugin's iOS purpose strings need
  checking so no "Always" string ships (§12.2). Search by name or stop number covers the step.
- **Local building blocks, not shared components.** The step header and screen frame
  (`src/onboarding/OnboardingScreen.tsx`) and the search box (`SearchField.tsx`) are not in
  `src/components` (out of scope for this branch). Move them there when a second screen needs
  them; the class entry branch likely needs a text input too.

## 2026-11-26 (Live data in /v1/today)

- **Problem.** `/v1/today` carried timetabled times only, so the Today screen (PR #7) matched
  `/v1/departures` by trip to show live times and could disagree with the push.
- **What the monitor stores.** Not its forecast: `commute_plans.monitor` holds the phase, the
  counts and `told` (the leave time and bus of the last alert); `leave_at` is the timetabled
  leave of the bus being watched; the plan column holds the bus being watched (rewritten after a
  switch). The prediction is recomputed from the feed on every tick and never saved.
- **So `/today` adds `monitor` per commute** (optional and nullable; existing fields unchanged,
  `times` still "scheduled" because it describes them). It is null for returns, PLANNED,
  SKIPPED and NO_ROUTE. Otherwise: `phase` (MONITORING … DONE, EXPIRED), `told`, the `primary`
  and `backup` being watched (differ from the plan's after a switch), and `forecast` for both,
  made when the response is made with the monitor's own `forecast()` on the same in-memory feed
  and the poller's staleness rule (> 120 s): the answer the monitor's next tick would get. Each
  forecast has `departs_at` (boarding stop), `leave_at` (departure − walk − 1 min, what the next
  alert uses), `door_arrival_at`, `problem` (canceled / skipped / transfer / passed), and
  `time_source`: "live" only for a prediction from a fresh feed; otherwise "scheduled" with a
  required `scheduled_reason` (`no_live_data`, `feed_stale`, `feed_unavailable`), enforced in
  the schema. `realtime_as_of` is the feed's header time, null when none was used. Saving the
  forecast instead would change the monitor's save logic, and its saves skip unchanged ticks, so
  a saved view would be as old as the last change; computing it costs one feed index per feed.
- **Pending intent.** Resolved by the loader's own function (`inForce`, moved out of
  `toCommute` in `monitor-store.ts` unchanged, with the log-key SQL as `PENDING_SENT_SQL`): the
  intent's state and bus count only if `notification_log` holds its key. So `monitor` reports
  what the student was last told; the `state` column may lag by one tick after a crash (known).
- **No new data.** Existing server state, read only in the device-scoped query. Tests seed
  real plans (route 13 fixture) driven by the real monitor through each phase: live, stale (121
  s vs 120 s), no feed, trip absent, cancelled then switched, skipped stop, pending sent and
  unsent, two devices, a skipped row. Three injected bugs were caught and reverted: staleness
  check ignored, pending intent adopted without its log row, device filter dropped (also caught
  by the authorisation matrix).
- **Strict response schemas are not additive for the app.** The app parses responses with the
  shared `strictObject` schemas, so a build made before a field was added rejects any answer that
  carries it. No build has shipped, so nothing breaks now; before the first store build, decide
  whether the app should parse responses with non-strict copies (founders/lead; not changed here).

## 2026-11-26 (M7 Today)

Today (06), trip detail (07) and the re-plan after "I missed it" (09), Phase 1 parts only, on
`feat/m7-today`. No server changes.

- **Live state comes from `/v1/departures`, not `/v1/today`.** `/today` carries timetabled
  times only (`times: "scheduled"`; the monitor's live prediction stays in `commute_plans.monitor`
  and is not exposed). The app asks `/departures` for the boarding stop of the bus to take and
  matches trip_id + service_date (§4.2). Only a fresh live row for that exact trip counts as live;
  no answer, a stale or missing feed, or a trip outside the departures list (90 min, 10 rows) is
  "Scheduled · no live data" (§5.5). When live, the leave and boarding times move by the delay
  (the server's rule: leave = predicted departure − walk − margin, so the shift is the same);
  later times stay timetabled and the trip timeline says "timetable time" on them rather than
  guessing that the delay carries through. Proposed server follow-up: put the monitor's
  prediction (and the leave time it alerts on) into `/today`, so the screen and the push can never
  disagree and stops with more than 10 departures in 90 min still show live.
- **Which commute is "next".** In list order, the first not skipped and not finished. An outbound
  commute stays up until its door-to-door arrival time even after the monitor marks it DONE (the
  bus has left), so "I missed it" is still there for someone who missed it. A return shows the
  first bus home not yet gone, then later ones and the last bus. NO_ROUTE and EXPIRED show a card
  until the target time; NO_ROUTE advises adding another home stop (in-app only, §5.2 step 7).
- **Skip asks first.** An outbound skip also skips the rest of the campus block and the trip home
  (server rule), so one stray tap could silence a morning; a confirmation says so. The button
  reads "Skip this trip" on both screens (06 says "Skip today", which is only true for a one-block
  day). It is offered in the states the server accepts.
- **"Use this plan" on 09 is "Back to today".** The server has already switched to the new bus
  and sent an update when the screen opens; there is nothing to accept.
- **Class start for "N min before class"** is `target_at` plus the gap to the schedule item's
  start on the Toronto clock (0–60 min, the arrive buffer); null (wording left out) if the class
  changed since planning. Same ceiling rule as the server's minutes late.
- **Route names** drop LTC's zero padding ("02" → "Route 2"); `/today` has route ids only. The
  building shows as its code until the checked building list exists (H5).
- **Refresh.** `/today`, departures and alerts refetch every 30 s only while the screen is focused
  and the app is in the foreground, and once when it becomes active again; pull to refresh on
  Today. Offline or on a failed refresh the last answer stays on screen with "as of h:mm"; a
  cached plan for another date is never shown as today's. The cache is in memory only (Q24).
- **Times** use `Intl` with `timeZone: America/Toronto`, as class entry does (Q27); no Temporal
  on the phone.
- **Left out of Today:** classes in the middle of a campus block (06 lists them as "on campus");
  that needs the schedule expanded on the phone with skips, pauses and term dates, which the
  server already does. "Holiday" and "reading week" are not told apart in the empty state until
  the academic calendar exists (H6).
- **Client methods** for `/today`, `/departures`, `/alerts`, missed and skip were added to the
  `ApiClient` in `client.ts` (the secret handling is private to it); the hooks are in the new
  `src/api/today.ts`. Shared pieces for the three screens are screen-local in `src/today/`.

## 2026-11-26 (M6 shared inputs)

- **One shared text input; chip moved; onboarding frame stays put.** `class-entry/TextField.tsx`
  and `onboarding/SearchField.tsx` are now `components/TextField.tsx` with a `search` variant.
  Each variant keeps the look it had (the search box keeps its 2 px `control` border, radius 16
  and 50 pt height, with no focus change; class entry keeps 1 px with an accent 2 px focus); the
  choice is a tested pure function (`components/text-field.ts`). `Chip` moved as it was to
  `components/Chip.tsx`: it is a pressable choice, while `Pill` is a read-only tag, so they do
  not merge. `onboarding/OnboardingScreen.tsx` stays in `src/onboarding`: its step header is
  built from the onboarding steps ("Step n of 4") and no other screen uses the frame, so moving
  it would mean a new abstraction for one caller. Unifying the search box's focus ring with
  class entry's is a design change left for the founders.
- **Push token sent again at launch and after a device replacement.** `notifications/push-token.ts`
  (wired in `api/instance.ts`). At every launch, and whenever a 401 replaces the device, it sends
  the token only if: the keystore holds a device secret (checked first, so opening the app never
  registers a device and makes no call), notification permission is already granted (read, never
  prompted), and the build has an EAS project ID (H3; without one it warns once per session in
  development and does nothing). It then skips the PUT if this session already sent the same
  token for the same device (the secret, kept in memory only, as the API client does). Runs are
  serialised, so an overlapping launch and replacement send once. Failures warn with the error
  name only and never throw; the next launch retries. Onboarding step 4 uses the same path, so
  a launch after onboarding does not send again. When the PUT itself is what replaced the
  device, the token is sent to the new device a second time (harmless; avoiding it would risk
  skipping a send after a concurrent replacement). Nothing runs when the app returns from the
  background; a token change mid-session waits for the next launch.

## 2026-11-26 (M7 schedule, stops, settings)

- **One generic authenticated call on the API client.** `ApiClient.request` exposes the client's
  authenticated send (same device secret and one re-register on 401). Typed wrappers for the
  M7 endpoints live in their own modules (`api/schedule.ts`, `api/stops.ts`,
  `api/settings-api.ts`) with hooks in `api/daily-hooks.ts`, so the Today screen, built in
  parallel, does not edit the same lines. A skip or pause refetches every cached query except
  the stop list, since the Today query's key is defined elsewhere.
- **Schedule tab (16-schedule).** Weekly view: Monday to Friday always, the weekend only when a
  class meets then; classes whose last date has passed are hidden. Classes are grouped into
  campus blocks with the student's `home_gap_min`, using the planner's rule (a test compares
  with `packages/gtfs/src/day.ts` on every date of a term), labelled "Bus to campus" and "Bus
  home · after <end>". "Leave about" is not shown (only today is planned; it is on Today).
  "Skip or pause" opens a sheet: skip the whole day shown (its next date), skip one class on its
  next meeting (respecting every-other-week and excluded dates), or pause until a date (quick
  choices: tomorrow, 1 week, 2 weeks, or a typed YYYY-MM-DD; after today and within 400 days,
  as the server checks). Undo appears on the screen for each skip; a pause shows "Resume
  alerts now". Left out: "Fall term" (H6), "New timetable" (M8), the food card (Phase 2).
- **Stops tab (10-stops).** One chip per home stop (up to three) and "+" to add one (on-device
  search, default 4 min walk). The last stop cannot be removed: with none, nothing can be
  planned. Walk minutes are saved with a button rather than on every stepper press. Six next
  departures, refreshed every 30 s, each with words for live/scheduled/late/early, "Cancelled"
  or "Will not stop here"; a line explains when live data is stale or missing. The live label
  shows the actual delay (e.g. "2 min late") even when the server's status is on time (under
  3 min), as on the design. Service alerts are for the routes serving the stop; "unavailable"
  (503) is said as such, never as "no alerts". Left out: "Campus stop" (needs M2 data),
  reliability and "often full" notes, "Where's my bus?", "Report a full bus" (Phase 2).
- **Settings tab (11-settings).** Timing (arrive buffer 0–60 in 5s, heads-up 1–60 in 1s), class
  names on the lock screen (server default off), quiet hours (toggle and two typed times; turning
  them on with none saved offers 11 pm to 7 am, a new default for founders to confirm), all saved
  with one "Save changes" button. "Leave alerts" is absent: the server has no such switch, and
  the phone's notification setting already does it. Export shares the JSON through the system
  share sheet (React Native `Share`, no dependency); the student picks where it goes. Delete my
  data confirms, deletes, and returns to Welcome. About has the §11 disclaimer word for word,
  "Data may be wrong; times are estimates." and the LTC open data link (system browser).
  Privacy policy and support links are absent until their URLs exist (H7). Left out: food and
  coffee, night-before summary, insights (Phase 2), Ride mode (Phase 3), upload timetable (M8).
- **New shared components.** `components/TabScreen.tsx` (tab frame and section label) and
  `components/Sheet.tsx` (bottom sheet on a `Modal`, fades rather than slides, backdrop is
  `ink` at 40 %). Undesigned; founders review with the skip/pause sheets.

## 2026-11-26 (repo move)

- **Development moved to `RodeanAzari/bustle-v2` (founder decision).** A new private repo;
  its `main` starts at the tip of the old `feat/m1-rt-capture` (M0–M6, full history). The old
  `RodeanAzari/bustle` repo, its stacked branches and PR #1 are frozen and not touched again.
  The local checkout's `origin` points at bustle-v2. Branch protection on `main` (§10.4) still
  needs a founder to set it up on the new repo.

## 2026-11-26 (Planning memory)

- **Planning memory: the 720 MB peak is mostly garbage-collector slack; trimmed the parse
  (measured).** Measured on the real LTC zip archived 2026-11-24 (feed from 2026-11-29, 619,098
  stop times), planning date 2026-12-01: read zip → `parseStaticZip` → `indexFeed` →
  `timetableOn`, with fastify, pg and pino imported, in a throwaway script (not committed).
  Run two ways: unconstrained on the WSL host (`/usr/bin/time` max RSS, 3 runs), and inside
  Docker with a hard memory limit (`--memory` = `--memory-swap`), where Node sizes its heap from
  the container limit, to find the smallest container that finishes. "Two versions" keeps two
  feed indexes alive, as `Timetables` does around a feed switch (`MAX_VERSIONS = 2`).
  Before → after: retained heap 132 → 104 MB (one version), 250 → 195 MB (two); smallest
  container that completes 288 → 208 MB (one version; 256 and 192 MB fail), 576 → 352 MB (two
  versions; 512 and 320 MB fail); unconstrained peak RSS about 580 → 505 MB (one), 828 → 755 MB
  (two). Unconstrained V8 lets the heap grow far past the live data (the earlier 720 MB was the
  whole server on the host), so container size is the number that matters. Before the change a
  512 MB container ran out of heap while holding two versions, so it would have crashed at a
  feed switch. Two changes in `packages/gtfs/src/static.ts`, both value-for-value identical: each
  stop time shares its trip's and stop's ID string instead of its own copy (most of the retained
  cut), and stop_times rows are mapped as they are parsed so the ~620k parsed rows and their
  copies never coexist (most of the peak cut; interning alone did not fit 256 MB). A SHA-256 of
  the parsed feed and the 2026-12-01 timetable is identical before and after. Not done:
  dropping zod for stop_times (the remaining churn), `--max-old-space-size`/`--optimize-for-size`
  (`--optimize-for-size` cut the host peak to about 257 MB but affects the whole server; an ops
  choice for H1). Sizing for H1: 512 MB now fits two versions with about 160 MB to spare for
  the rest of the server (live feed state, requests); not measured on a running server, so
  confirm on the deployed container.

## 2026-11-26 (Today uses the monitor)

- **Problem.** The Today, trip and "I missed it" screens matched the planned bus in
  `/v1/departures` to show live times, so they could disagree with the push (different
  staleness rule, no knowledge of a switched bus, own leave-time arithmetic).
- **Now.** For an outbound commute with `monitor`, the screens show the monitor's `primary`
  and `backup` (the buses being watched, which differ from the plan's first pick after a
  re-plan) and the forecast's `leave_at`, `departs_at` and `door_arrival_at`. The bus is "live"
  only when `time_source` is "live" (delay = forecast departure − that bus's timetabled
  departure); a `problem` wins over the times (cancelled, not stopping, transfer won't connect,
  already left). A forecast whose `trip_id` is not the watched bus is ignored. `monitor.phase`
  EXPIRED shows "no bus left" even if the row's `state` lags. The backup is hidden when its
  forecast has a problem (as the push drops it), and its "min late" is recomputed from its
  forecast arrival against class start, the push's rule; without the class time, the server's
  `minutes_late`. The header "Live data" pill comes from the forecast's `realtime_as_of` and is
  not shown before the monitor starts. Without `monitor` (not started, returns, skipped,
  no-route, older servers) the plan's timetabled times are shown, labelled scheduled. "Later
  today" rows keep the timetabled leave time with "scheduled" in the words.
- **Removed.** The departures matching (`liveInfoFor`), the Today/trip `/v1/departures` query,
  the now-unused `ApiClient.getDepartures` (Stops uses `api/stops.ts`), `shiftInstant`, and
  the "Arrive … by the timetable" string (arrival is the forecast now). The intermediate
  get-off rows of a trip are still the timetable's and say so when the first bus is live.
- **Tests** (pure, from the schema's semantics): no monitor, live late and early, scheduled for
  each reason, the four problems, a switched primary after REPLANNED, a forecast for another
  trip, backup forecast and cost, broken backup, EXPIRED phase, finish time on the forecast
  arrival, the trip timeline. Five injected bugs were caught and reverted: time_source ignored,
  plan's primary used over the monitor's, delay sign swapped, broken backup kept, monitor's
  EXPIRED ignored.

## 2026-11-26 (Bundle ID)

- **Name stays "Bustle"; interim bundle ID `dev.rodeanazari.bustle` (founder decision, H3).**
  The display name and store listing names can change in any later release, so the
  trademark check no longer blocks building. The bundle ID is fixed once an app is registered
  in App Store Connect or Play Console, so the founder asked to be told before any such
  registration or upload so they can switch to a better ID first. `rodeanazari.dev` is the
  founder's own domain; the ID puts nothing on that website (only Universal Links / App Links
  would, and none are planned). The founder first proposed `ca.rodeanazari.dev.bustle`; the
  reverse-domain form of the domain they own was chosen instead. Replaces
  `dev.bustle.placeholder` (2026-11-25 "M6 start").

## 2026-11-27 (EAS project)

- **EAS project `@bustle/bustle`, owned by the Expo organisation `bustle` (founder decision).**
  An organisation rather than the founder's personal account, so co-founders can be members
  and the project need not move if a company takes over. Created with `eas init --account
  bustle`; the project ID (not a secret) and `owner` are set in `apps/mobile/app.config.ts`,
  which is dynamic, so EAS cannot write them itself. A test checks the app's push-token reader
  (`projectIdFrom`) finds the ID where the config puts it. Creating the project registers
  nothing with Apple or Google.

## 2026-11-30 (Live trip IDs match; layover departures)

- **VERIFY resolved: live `trip_id`s match the schedule in force (CLAUDE.md §4.1 item 3).**
  Ten snapshots taken Monday 2026-11-30 18:47 Toronto against the 2026-11-29 zip (sha256
  `22d69ea7…`, `feed_version` "2026 November_20261111"): all 479 trips matched by `trip_id`,
  all `start_date`s were 20261130, every route matched, and 19,909 of 19,910 stop updates
  matched `stop_sequence` + `stop_id` (trip 2320649 lists a sixth stop, EXEWONDE, that the
  zip's five-stop trip does not have). The ADDED and DUPLICATED trips matched too. Committed as
  fixture `ltc/2026-11-30` (routes 02, 13), the first set usable for joins and replays.
- **Live departures at timed waits are read as "not before the timetable" (engineering
  default, evidence-based).** `scheduled_time` matched the static time everywhere except 83
  stop updates per snapshot, all at stops where the static departure is later than the
  arrival (timed waits: mall terminals, downtown, and campus stops NATSCI, ALUMHAL1, UNIVHOS2
  on routes 27 and 34). There, on trips LTC is not yet tracking, both the departure's `time`
  and `scheduled_time` equal the static *arrival*; the next stop's prediction shows the bus
  leaving at the static departure (e.g. 2314264 at ARGYMAL2: 20:07 arrive, 20:17 depart; live
  departure 20:07; next stop predicted 20:17:53). Over all ten snapshots, 600 layover
  predictions were before the static departure, all on such trips; 518 on tracked trips never
  were. Taken as given, a student boarding there would be told to leave up to 12 minutes early,
  and Stops would show the bus leaving before it does. Rule (`expectedDeparture` in
  `packages/gtfs/src/live.ts`, used by the monitor and `/departures`): when a live departure's
  `scheduled_time` is before the timetabled departure, the expected departure is the later of
  the live time and the timetabled departure. Ordinary stops are untouched, so genuinely early
  buses (85 predictions ≥ 1 min early in one snapshot) still move the leave time earlier
  (§5.3). Six injected bugs (no rule, rule everywhere, rule hiding late buses, scheduled time
  dropped, monitor or departures bypassing it) each failed a test.

## 2026-11-30 (One live matcher)

- **The monitor, `/today` and `GET /v1/departures` read live data through one matcher,
  `indexLive` (engineering default, evidence-based).** `departures.ts` had its own copy that
  disagreed on two points; its copy is deleted. (1) **stop_id is checked:** a live update
  counts for a static stop only if trip_id + start_date, `stop_sequence` and `stop_id` all
  match. LTC's live stop list can differ from the zip's (2026-11-30: trip 2320649 listed a
  sixth stop, EXEWONDE, absent from the five-stop static trip), so a sequence-only match could
  lend a time to the wrong stop. A mismatch is "no live data" for that stop: the schedule,
  labelled as such; it is not "passed". `LiveIndex.at` now takes the static stop_id. (2)
  **ADDED and DUPLICATED trips are read**, first copy wins. This supersedes the 2026-11-26
  departures note that ignored them: on the matched 2026-11-30 full feed the one ADDED trip
  (2316438, route 10, sent once ADDED and once DUPLICATED) is a timetabled trip in the zip,
  with the same stops and sequences and `scheduled_time` equal to the static time
  (seq 42 SOUTJAL1, 18:43:44), predicted 18:47:29; ignoring it showed that bus
  at its timetabled 18:43. In all 43 captured snapshots, the only trip keys sent twice are such
  ADDED+DUPLICATED pairs with identical stops, so which copy wins makes no difference today.
  "Passed" is unchanged: a stop below the lowest listed sequence of a trip in the feed.

## 2026-12-01 (Demo data generated from a real capture)

- **Demo data is recorded, not written (engineering default).** `pnpm demo:generate` runs the
  real API, planner, monitor and notifier in-process over fixture `ltc/2026-11-30` with a fake
  clock and a push client that records instead of sending, and writes
  `apps/mobile/src/demo/demo-data.json` (`DemoData`). The demo student is demo-only data in
  `apps/server/src/demo/generate.ts`: home DUNDADE2 (walk 10), "Demo class" at NS, Monday 19:40
  Toronto, campus stops from the stand-in list as in production (the planner picks ALUMHAL1).
  Result: heads-up at 18:47:14 and leave now at 18:52:14 for route 02 trip 2314261, with a
  backup. The server's random UUIDs are replaced by fixed ones in order of first appearance, so
  two runs differ only in `generated_at`; a test regenerates and compares with the committed
  file, so a server change that alters the demo fails CI until the file is regenerated. The
  file is excluded from Prettier (generated). It holds no secret, push token or real device ID
  (tested). The tool uses a scratch database `<TEST_DATABASE_URL>_0`, dropped each run.

## 2026-12-01 (Demo mode in the app)

- **Demo mode runs on the phone only (founder decision 2026-12-01; design is an engineering
  default).** Entered from "See a demo" on Welcome or "Demo mode" in Settings, left with "Leave
  demo" (Today's demo card or Settings); a "Demo" text marker shows on every screen while in it.
  `src/api/instance.ts` is the one switch: screens hold a client that sends each call to the demo
  client (`src/demo/client.ts`, answered from the bundled recording) or the server client.
  Entering and leaving cancel queries and clear the whole query cache. The demo flag lives in
  memory only, so reopening the app starts outside it; leaving goes back through `app/index.tsx`.
  No device is registered, no push token is sent (the token sync sees no device in the demo),
  and nothing reaches a server. Writes (home stops, classes, settings, pause, skips) are kept in
  memory for the demo only; skip and "I missed it" also change Today (the backup is promoted).
  Export is refused in the demo and the "Your data" section is hidden; "delete" leaves the demo.
  A bundle that fails `DemoData` or has no leave-now/heads-up message hides both entries.
- **Demo clock and dates (engineering default).** Every instant moves by `shift = demo start −
  anchor`, rounded down to a whole minute; the frame shown is the latest whose shifted time has
  passed (the last one stays after the recording ends). Dates move by Toronto calendar days, never
  the phone's zone: Today's `date` is the viewer's Toronto date now (so a demo started near
  midnight keeps its commute), `service_date` and `paused_until` move by the days between the
  anchor's and the shifted anchor's Toronto dates, and each class moves with its own class start
  (time of day, weekdays and dates), so Schedule shows it on the day Today's commute serves.
  Rules and tests in `src/demo/shift.ts`.
- **Test alert text (engineering default).** "Send test alert now" first moves the demo clock so
  the recorded leave-now push is sent now, then fires a local notification on the "leave-alerts"
  channel with that push's own title and body, only its clock times moved by the same shift. The
  relative parts ("in 11 min", "17 min late") are then already true, and no copy of the server's
  wording exists in the app, so the two cannot drift (with no shift the text is the recording,
  tested). Permission is asked for only at that tap, after an in-app explanation; whatever the
  answer, the alert text is also shown in the app.

## 2026-12-01 (About screen and "alerts are off")

- **About is its own screen (engineering default; founders review, undesigned).** Settings had the
  §11 disclaimer inline; it moves to `app/about.tsx`, reached from an "About Bustle" row. The
  screen shows the §11 disclaimer word for word (a test reads it from CLAUDE.md), the "data may be
  wrong; times are estimates" notice, the version from `app.config.ts`, and link rows that open in
  the system browser or mail app, never a WebView (§10.2). The privacy policy and support rows are
  set in `src/about/about.ts` (`aboutLinksConfig`) and are not shown until configured (H7): no
  invented URL, address or placeholder (§12.0). A configured value must be HTTPS (support may
  also be an email address, opened as `mailto:`), or the tests fail. Welcome already carried the
  estimates notice, so it is unchanged.
- **Notifications denied (engineering default; founders review, undesigned).** §5.5 "one gentle
  prompt, never nag": Today shows one prompt card, "Alerts are off", with "Open phone settings"
  (`Linking.openSettings`) and "Don't show this again". Once dismissed it never returns on that
  phone; Settings keeps a quiet, non-dismissible row with the same button, since that is where a
  student looks. Both hide when alerts are allowed or not yet asked, and in the demo (its panel
  handles notifications for the test alert, and the demo sends no leave alerts). The permission is
  checked again each time the screen becomes active, so the card goes once alerts are turned on.
  The dismissal is one flag in `expo-secure-store` (the app has no other on-device store, and
  adding one is a new dependency); it holds nothing personal and is not cleared by "Delete my
  data". On iOS the keychain can outlive a reinstall (Q24), so the dismissal may too. A failed read counts as dismissed, so a storage fault cannot bring the card back on every
  launch. Location and photo denied states arrive with those features (neither is in this build).

## 2026-12-01 (feed logger scheduled times)

- **The logger's scheduled time comes from the timetable (engineering default).**
  `rt_observations.scheduled_departure_secs` is now the static `departure_secs` for the row's
  trip and stop sequence in the version in force on the service date, not LTC's
  `scheduled_time`. At a timed wait LTC sends an untracked trip's timetabled *arrival* as its
  departure (2314264 seq 17 ARGYMAL2: timetable 20:07/20:17, live 20:07), and statistics key on
  scheduled time (§4.4), so one stop's history could have split between two keys. `delay_secs` is
  measured from the same timetabled departure, and the logged departure is read with
  `expectedDeparture` (a bus does not leave a timed wait before its timetabled departure). On the
  full 2026-11-30 capture (600 observations in five minutes, all routes) every timed-wait stop
  was logged after LTC had started tracking the trip, so the arrival-as-departure value was never
  the one logged; the path still exists (a trip that leaves the feed while untracked and within
  10 minutes of the stop) and costs one comparison to close. Skipped stops, for which LTC often
  sends no times (15 of those 600), now get a scheduled time too.
- **No timetable match: keep the row, leave the key empty (engineering default).** When the
  version in force has no stop at that trip and sequence, the stop there is a different
  `stop_id` (one such update on 2026-11-30), or no version covers the service date, the row is
  still written with its observed time and cancel/skip flags, but `scheduled_departure_secs` and
  `delay_secs` are null. Keeping LTC's `scheduled_time` would reintroduce the split for exactly
  these rows, since we cannot tell a departure from a timed wait's arrival without the
  timetable; dropping the row would lose history that cannot be backfilled. Trip, sequence and
  service date stay on the row, so it can be keyed later from the archived zip. On the matched
  2026-11-30 feed this was 1 row in 600. No schema change: the column was already nullable.

## 2026-12-02 (Passed stops behind stale updates)

- **A stop missing from a trip's update is "passed" when a stop is listed above it and every
  stop listed below it is past: not SKIPPED, and every time it carries (arrival and departure)
  before the feed header (engineering default, evidence-based).** Until now a missing stop was
  passed only below the lowest listed stop. On some trips LTC keeps stale updates for the first
  stops after the bus has moved on: trip 2314270 (route 02, fixture `ltc/2026-12-01-late`) kept
  seqs 1–8, timed 23:30–23:36, for the whole half hour it was in the feed, so DUNDADE2 (seq 37)
  read as "no live data" after the bus had gone and the monitor fell back to the timetable.
  Measured on the full captures (throwaway scripts): 5 of 490 live trips on 2026-11-30, 5 of 149
  on 2026-12-01 late, 9 of 908 on 2026-11-24/25 have such a prefix, followed by a gap in the listed
  sequences; the stale stops' latest times were 1.7 to 43 min before the header. Every stop the new rule
  calls passed (105, 169 and 293 distinct stops) was checked against all later snapshots: none
  was ever listed again. Vehicle positions were not used: their `current_stop_sequence` runs one
  or two ahead of the zip's and the feed interleaves stale positions for the same trip (2314270
  alternated between FLORHIG2 and its real stop), though in every snapshot with a stale prefix
  the vehicle was beyond it. The header, not the clock, is the reference, because the times are
  LTC's as of that header; `indexLive` already receives the feed, so no API changed.
- **Conservative on purpose.** Calling a stop passed when the bus has not reached it would drop
  a real departure, which is worse than showing the timetable. So: a stop listed with a time at
  or after the header, a skipped stop, or a stop with no times stops the rule; nothing is
  concluded above the highest listed stop; a stop missing between stops timed ahead (seen once:
  2314950 listed 2 and 4 but not 3) stays "no data". Listed past-timed stops are not themselves
  called passed: the 2314270 capture shows such stops turning future again while the bus waited
  (seqs 49–51 at 00:03–00:14), so they stay `predicted` with LTC's time. In these captures the
  change never hid a bus whose timetabled time was still ahead (every affected bus was late), so
  /departures output is unchanged on them; the monitor now finishes such a commute as soon as
  the stop drops instead of 5 minutes after the timetabled time, and /today reports "Already
  left your stop" instead of a scheduled time. Demo data is unchanged.

## 2026-12-02 (Trips with no bus named are the timetable)

- **A stop on a trip LTC has named no bus for (`trip_update.vehicle` absent) whose every time
  equals its `scheduled_time` is "no live data": the timetable, labelled scheduled
  (engineering default, evidence-based; §5.5).** Until now any listed time counted as live.
  Measured with throwaway scripts on the full captures (schedule in force, sha256 `22d69ea7…`):
  2026-11-30 18:47 Toronto (10 snapshots), 2026-12-01/02 23:45–01:15 (180) and 2026-12-02
  13:22–13:43 (42 of the 6-hour capture then recording). LTC's Trip Updates hold three kinds of
  trip: **tracked** (the trip a bus reports in VehiclePositions), **bus named**
  (trip_update.vehicle set, but the bus is still on the previous trip of its block) and **no
  bus** (no vehicle). No-bus trips were 229 of 478 in the first Monday snapshot (the "223 with
  no vehicle" in the old known issue were these) and 833 of 1,127 at Wednesday midday.
  In 37,028 no-bus trip-snapshots every time equalled `scheduled_time` and none changed between
  snapshots (35,952 consecutive pairs); none was ever within 11 minutes of its first stop and none
  passed a stop or left the feed without first getting a bus (named 16–80 minutes before the
  trip's start). They are also the only source of the timed-wait anomaly: 12,895 timed-wait
  departures on no-bus trips carried the timetabled arrival, 0 of 6,371 on the others, so
  `expectedDeparture` now only guards. The rule is per stop and narrow: a skipped stop on a no-bus
  trip is still reported (detours), a no-bus time that differs from `scheduled_time` stays a
  prediction, and a trip with a bus named is never treated as a copy, even when on time.
- **Trips with a bus named stay live (measured).** Their times vary along the trip and over time
  (2,336 of 5,985 consecutive pairs changed at midday, against 4,309 of 6,003 for tracked trips)
  and are not the block's previous delay copied (equal in 191 of 6,076). Error against the last
  tracked prediction before the bus left (2,249 stops at midday): bus named, 5–10 min ahead, median
  54 s, p90 141 s (n 1,196); tracked 62 s / 170 s (n 11,500); timetable 158–182 s / 761 s. At
  10–20 min: 75 / 186 s, tracked 79 / 200 s, timetable 136 / 707 s. When the bus starts the trip,
  its first tracked prediction is a median 2 s (p90 49 s) from the last bus-named one (2,323
  stops, 64 trips). Late at night (low delays) both tracked and bus-named predictions more than
  10 minutes ahead were slightly worse than the timetable (medians 87–112 s against 65–75 s), so
  this is about LTC's model in general, not the bus-named kind; recheck on the whole 6-hour
  capture.
- **Effect.** /departures and /today show such buses as scheduled at the timetabled time, and a
  commute boarding one gets "scheduled time, no live data" until a bus is named. Demo data: nine
  Stops departures changed from "on time, live" to "scheduled"; the recorded alerts are
  unchanged. Also seen, not acted on: after midnight VehiclePositions gives the calendar date as
  `start_date` (3,592 of 7,746 positions on 2026-12-02 00:00–01:15) where Trip Updates give the
  service date; nothing reads VehiclePositions yet.

## 2026-12-02 (A re-plan needs two polls in a row)

Founder approved (session 2026-12-02). LTC's feed sometimes jumps for a single 30 s snapshot
and comes back (2026-12-02 15:03:52: a route 104 trip moved 10 min for one snapshot; on
2026-11-30 a route 13 backup jumped 40 s early in the last snapshot). A switch to another bus is
never undone, so the monitor (`packages/gtfs/src/monitor.ts`) now acts on a re-plan trigger
(cancelled, skipped, transfer broken, overtaken by the backup, too late) only when it fires on
two polls in a row for the same bus. The first sighting is stored in the monitor state
(`confirming`, absent in older rows and read as null) and nothing is sent meanwhile. "I missed
it" stays immediate. Cost: real re-plans reach the student 30 s later; the Today screen still
shows the problem at once (the API reads the feed directly). A restart between the two polls
delays the switch one more poll, never doubles a message. The replay harness's crash options
now apply only to polls that send, as their docs say.

Found while doing it: a re-plan searched only buses whose *timetabled* leave time was still
ahead, so a late bus the student could still catch was skipped (2026-12-02 route 02 at Dundas
at Adelaide: one poll later the student would have been told "19 min late" instead of "5 min
late" on the 3:10). The search now also considers buses timetabled up to 30 min ago and checks
each against live data, trying up to 12 (was 3). Test fixtures: `ltc/2026-12-02-cancel` re-cut
with the two snapshots after each switch (16:09:32 and 16:45:13); the others are unchanged.

## 2026-12-03 (Founder answers: alerts, app approvals, defaults, PDF-only import)

Founder answers in session 2026-12-03, moved here from OPEN_QUESTIONS.md.
**Alerts (recommended answers approved):**
- Q37: a switch away from a cancelled, skipped or missed bus is always sent, outside the §5.4 caps.
- Q38: on a cancellation or skip, search again with live times.
- Q32: "Leave now" is sent when `leave_at` passed during the last poll and the bus is still catchable.
- Q33: alerts arriving after class start say "(N min late)".
- Q35: updates after "Leave now" drop the past leave time.
- Q36: a dropped bus is named by the time last told to the student.
- Q39: a backup with no live data is labelled "scheduled".
- Q20: a delivered alert (push receipt ok) counts as activity for the 180-day purge, through
  `last_seen_at`; no new field.

**Mobile approvals:**
- Q24: a first-run marker in app storage so an iOS reinstall creates a new device.
- Q25: `react-native-svg` for tab icons.
- Q27: a Temporal polyfill so the phone uses the shared time wrapper.
- Q30: the app parses responses with non-strict schemas.

**Defaults confirmed (Q15, Q17–Q19, Q21–Q23, Q26, Q29),** except Q28:
- Q15: rate limits as built.
- Q17: `trustProxy` behind the host's proxy.
- Q18: planner defaults.
- Q19: exams and custom items follow the same term and closure rules as classes, as built.
- Q21: skips purged 30 days after their date.
- Q22: feedback rows keep no route, stop or time after unlinking; no new field.
- Q23: calendar days on the Toronto clock.
- Q26: accent bar on the active tab.
- Q29: am/pm guessing for typed times.

**Q28 changed:** a class typed by hand runs until the end of the current term, not 16 weeks.
Western has two terms: Fall (start of September to end of December) and Winter (start of
January to end of April). Exact dates come from `data/campus/academic-calendar.json`.

**Import is PDF only:** students upload the Draft My Schedule PDF; screenshots and on-device
text recognition are dropped (Q5 is moot). CLAUDE.md §6 and BUILD_PLAN M8 are updated.

**First real sample (a founder's own, 2026-12-03):** iText 2.1.0, standard Times fonts, plain
positioned text.
- Page 1 lists each section: subject, course number with term suffix (A/F = Fall, B = Winter
  here), section, component, description, class number, instructor.
- Page 2 is a weekly grid with Fall on the left and Winter on the right. Times appear as
  "01:30-03:30" with no am/pm, so am/pm must come from the block's position against the time
  axis. A Tuesday "08:30-09:30 TUT" is 8:30 pm.
- A section missing from the grid (WRITING 2130F section 650) is treated as online and skipped.
- The sample has no building or room, so a building has to come from the student in the
  preview unless another export shows locations.

## 2026-12-03 (Firebase and the development client)

A founder created the Firebase project `bustle-e4223` with Analytics off, registered the Android
app under the interim ID `dev.rodeanazari.bustle` (Firebase does not reserve the Play package
name; a new ID would only need a second Firebase Android app), and uploaded the FCM V1 service
account key to EAS credentials. `google-services.json` names no secret but stays out of git; EAS
builds get it from the file variable `GOOGLE_SERVICES_JSON`, which `app.config.ts` reads before
falling back to the local git-ignored copy. The founder approved `expo-dev-client` 58.0.22
(Expo's own module, with native code; it adds the development launcher used to load the app
from the bundler during testing). `apps/mobile/eas.json` has one `development` profile: internal
distribution, Android APK.

## 2026-12-04 (Hosting: Fly.io in Toronto, H1)

A founder chose Fly.io and created the account. One always-on `shared-cpu-1x` 1 GB machine in
Toronto (`yyz`, about US$7.50/month) runs the API, poller and engine (§7.1); auto-stop is off so
the 30 s poll never pauses. Managed Postgres runs in `yyz` with backups in AWS `ca-central-1`
(Canada). It starts on the Developer plan (US$4/month: 5 GB cap, daily backup without
point-in-time restore) for testing and moves to Basic (US$38/month plus US$0.28/GB storage,
point-in-time restore) before public launch, for the tested-restore rule (§10.4). Render was ruled
out (no Canadian region); DigitalOcean Toronto was the alternative. Prices from
fly.io/pricing on 2026-12-04, USD before tax. The image runs the TypeScript sources with Node as
in development, as a non-root user; migrations run as the Fly release command.


## 2026-12-04 (Today shows only alerts at the student's stops)

On the first phone test a founder found the Today screen filled with service alerts. LTC was
publishing 76 alerts, 74 of them tied to single stops (closures, detours). Showing every alert on
any route the student might ride meant pages of stop closures they would never pass through on
foot. Today now shows an alert only when it names one of the student's routes and either names no
stops (a whole-route detour or notice) or names a stop where the student gets on or off that
route (home, transfer or campus stop). Stops the bus merely passes do not count.

## 2026-12-04 (Alerts as one swipeable card; leave time on one line)

After the stop filter, a founder still found several alert cards too many and asked for one card
at the top that swipes sideways to the others. Today shows a single alert card with "1 of N" in
its label and under it (text, so the count does not rely on the gesture); a lone alert shows
as a plain card. The hero leave time ("4:45") broke across two lines in the 128-wide block; the
numeral now stays on one line and shrinks to fit, here and on the trip screen.

## 2026-12-04 (Academic calendar in daily planning)

- **Term rules in planning (default; founders confirm).** Daily planning now reads
  `data/campus/academic-calendar.json` (CLAUDE.md §5.2 step 1, checklist item 9) through
  `calendarDay` and `keptOn` in `packages/campus/src/class-days.ts`. For each service date, the
  first rule that applies wins: a listed no-class day (statutory holidays, Thanksgiving weekend,
  study days) drops every item; a reading week drops every item; a day inside a term's class
  dates keeps every item; a day in an exam period drops `class` items and keeps `exam` and
  `custom` items (classes do not run in exams, exams do); any other day inside the calendar's
  span (for example Dec 23 to Jan 3, May 1 to 2) is between terms and drops every item. The
  class-dates check comes before exam periods because summer exam days (Intersession, Summer
  Evening) fall while other summer sessions still hold classes. Christmas and New Year's Day are
  not listed by the Registrar and fall between terms anyway.
- **A date the calendar does not cover is planned normally (default).** Before its first listed
  date (2026-09-07) or after its last (2027-08-17), items are planned on their own dates and the
  nightly run logs `academic calendar does not cover this date` once at error level. Reason: if
  nobody updates the file for a new year, silently sending no alerts at all is worse than sending
  some on a holiday. The file needs the 2027-28 dates before September 2027.
- **Why the gtfs calendar was not used.** `AcademicCalendar` in `packages/gtfs/src/day.ts`
  (terms and closures, whole days) cannot keep exams while dropping classes, so the server
  filters items by kind before planning and passes the gtfs planner only the items' own span
  (`standInCalendar`). Its closures are now unused on the server; the mobile week view still
  uses that type. Clean it up (or make it kind-aware) when either is next changed.
- **Today screen reason not added.** `GET /v1/today` has no field for why there is no commute;
  adding one changes the API, so it is a follow-up. The app already bundles the calendar and can
  compute the same answer with `calendarDay` on the phone.

## 2026-12-04 (Timetable import reads the saved Draft My Schedule page first)

A founder saved the "My Current Schedule" page from Draft My Schedule and confirmed students can
save it the same way. Unlike the PDF, its class list gives each meeting's days, times with am/pm,
and location as `CODE-ROOM` (`WSC-55`, `BGSB-0165`), plus the delivery type. So the saved page
becomes the main import and the PDF the fallback. Both files are committed as fixtures with the
founder's permission. The page copy has the student's name and draft ID removed; the PDF is
unchanged and holds neither. The reader (`apps/mobile/src/timetable`) runs on the phone with no
new dependency. It does no DOM work: a small table reader that skips scripts, styles and comments
and executes nothing (§10.5). It finds the class list by its column headers. The Fall and Winter
grids are read only to tell which session each section meets in. Online sections, and in-person
sections with no meeting, are listed as skipped with a reason. A meeting whose days or times
cannot be read is skipped and reported, never guessed. A missing location stays empty for the
student to fill in in the preview. In the sample, two labs have no room, and every building code
matches `buildings.json` (BGSB as an alias of B&GS). Typed times already have am/pm chips and a
"guessed" marker (Q29), so the founder's request for an am/pm switch needed no change.

## 2026-12-04 (Campus stops per building, and GET /v1/campus/:id)

The planner and monitor now take each class's campus stops from its building (§4.5) instead of
one stand-in list for every code. For each row of `data/campus/buildings.json`, the candidates
are the boarding stops (location_type 0) of the static feed version in force within 600 m of
the building's coordinates, walk = ceil(straight-line m × 1.3 ÷ 80), each direction's stop ID
kept separate. They are computed from that version's stops when the planner first needs them
and cached per version, so a new zip re-derives them; no table is stored. Hand corrections go in
`data/campus/building-stop-overrides.json` (walk minutes replace the estimate or add a stop past
600 m; null removes a stop; each row needs a reason and who checked it); it is empty, since
nobody has walked any of these yet. On the full 2026-11-29 feed every one of the 41 buildings has
at least one stop (7 to 19 each; the farthest nearest stop is Ursuline Hall's, 480 m). **Unknown codes:**
a class whose code (or alias, any case) is not in the buildings file falls back to the stand-in
campus stops, as every code did before. The app's building field is free text until the M2
picker, so existing classes such as "NS" (the file says NSC) keep working rather than turning
into NO_ROUTE. **A known building with no stop in range** (none today; possible after a feed
change or an override) gets no stops, so NO_ROUTE and the in-app "no route" message: the
stand-in stops are on the main campus and could be over a kilometre from, say, King's, which
would make the alert wrong. The server logs a warning naming such buildings and any override
whose stop or building no longer exists. `campus_id` is "western" in every campus file (the
stand-in said "western-main"; nothing stored used it). `GET /v1/campus/:id` serves the buildings
(code, name, lat, lon, aliases) and the academic calendar; like `/v1/stops` it is shared data
behind device auth, with an ETag and `max-age` one day, and 404 for any other id. `/today` keeps
`campus_data: "stand_in"` because the buildings are still unverified (H5). Not done here: the
walk-instead hint (§5.2 step 6) can now get building positions but is still not passed them.

## 2026-12-04 (Timetable import screens, M8)

Setup step 2 ("Add your timetable", 03) now leads with "Upload your timetable": the student picks
the saved My Current Schedule page with the system picker from the already-installed
`expo-file-system` (`File.pickFileAsync`, web pages only), so no new dependency or rebuild. The
file is size-checked (15 MB, §10.5) before it is read as text, parsed on the phone, and dropped;
on iOS the picker's temporary copy is deleted, on Android the student's own file is left alone.
The preview (`/import/preview`, after 04) lists every class grouped by term, each with an include
switch, and nothing reaches the server before Save; Schedule has "Import timetable" for the same
flow. Choices made where the brief was silent (default; founders confirm):
- **Labels** are "SUBJECT NUMBER COMPONENT" ("ECE 2240A LAB"), cut to 40 characters; a section
  meeting at two different times becomes two classes with the same label.
- **Dates** are the term's first to last day of classes from the bundled calendar (the year
  whose fall term starts in the page's "Fall/Winter" year), even if the term has started; a
  class in both grids runs fall start to winter end. A class whose term cannot be found is
  flagged, shown with the dates a typed class would get, and left out unless the student turns
  it on. A class whose term has ended is shown, marked, and left out by default.
- **Buildings** resolve by code or alias without case (BGSB → B&GS). A missing or unknown code
  blocks Save until the student picks a building or turns the class off; the planner's stand-in
  for unknown codes is not used for imported classes.
- **Already saved** classes (same label, days, times and building, without case; a class with
  no building on the page matches on the rest) are left out and counted, so re-importing does
  not double them.
- **Saving** is one request per class, in order, stopping at the first failure; the screen says
  how many were saved and why the rest were not, and Save retries only the rest. Save is also
  disabled when the classes would pass the 60-class limit (§10.3).
`packages/campus` now has a pure `./buildings` export (the file reader moved to
`load-buildings.ts`, as the calendar's did), and the app bundles `data/campus/buildings.json`
for the import and the new building picker. The manual class form still takes a typed code;
moving it onto the picker is left for a separate change.

## 2026-12-04 (Timetable import also reads My Current Schedule saved as a PDF)

A founder found that a phone can only keep the My Current Schedule page as a PDF (the browser's
Print → Save as PDF), so the import now takes that PDF as well as the saved web page. The picker
offers PDFs and web pages, and what the file holds decides the reader (`%PDF-` in the first
kilobyte), not its name. The founder approved **fflate 0.8.3** today: pure JavaScript, no native
code; the app imports only its streaming `Inflate`, which turns the PDF's compressed (FlateDecode)
streams back into bytes on the phone and sends nothing anywhere. The rest is our own code in
`apps/mobile/src/timetable/pdf/`: objects are found by scanning the file (a damaged xref does
not matter), object streams are read, encrypted files are refused, and only text is interpreted
(ToUnicode CMaps, simple and Type3 fonts, form XObjects). Limits (§10.5): 15 MB file, 10 pages,
50 MB decompressed in all (fed to the inflater in 16 kB pieces so a bomb stops at the limit),
100 000 objects, 400 000 operators and 100 000 glyphs per page, 5 000 words per page, forms six
deep. A file it cannot read says "Couldn't open this file"; nothing from it is kept. The class
list is rebuilt from glyph positions: columns from the header cells (an edge that cuts through
body words moves left to where they start, because Firefox indents "Component" past its
column), text printed at the same place on every page dropped (address, page numbers, Western's
chat link), rows started by a subject code beside a course number and carried across page
breaks, and each meeting rebuilt from the wrapped time in Days/Times/Location with the days and
room beside it. The weekly grids in the PDF are real text, so the session comes from them as it
does for the web page; the term suffix is not used. On the Firefox for Android sample the result
is identical to the web page's (32 classes, two online sections skipped, two labs with no room).
**The site's Printer Friendly PDF is refused** with a message to save My Current Schedule itself
as a PDF: it has no rooms and its times have no am/pm, so reading it would mean taking am/pm from
each block's position on the grid, a second reader for a worse file the student can replace in
one step. The fixture copy has the name replaced with "First Last" (`data/fixtures/README.md`).
The upload steps now say to print or share the page as a PDF on a phone, or save the page on a
computer; founders review the wording. Not yet checked: PDFs from Chrome or Safari (a Chrome
sample is coming), the iOS picker with PDFs, and speed on a phone (about 60 ms a file in Node).

**2026-12-05: Chrome for Android's saved page is accepted.** A founder saved My Current Schedule
in Chrome for Android two ways: a screenshot (not supported, per the 2026-12-03 decision) and a
saved web page, an MHTML archive (`.mhtml`/`.mht`). Its first part is the page's HTML unencoded,
followed by stylesheets and images, and the existing HTML reader already reads it to exactly the
classes the `.htm` gives, so no new reader was written. The file picker now also offers the
types Android uses for that file (`multipart/related`, `application/x-mimearchive`,
`message/rfc822`). Fixture: `draft-my-schedule-chrome-android-2026.mht`, name replaced. Not
handled: an MHTML whose HTML part is quoted-printable encoded (desktop Chrome can write these);
no real sample yet, and desktop users can save `.htm` instead. Not yet checked on a phone: that
the Android picker shows the `.mhtml` file.

**2026-12-05: Preview build profile and blocked Android permissions.** The phone has so far run
a development build that loads its JavaScript from Metro on this PC over a tunnel, which dropped
once on 2026-12-05 and came back at a new address. A `preview` EAS profile builds a standalone
APK with the JavaScript bundled in and the deployed API (`https://bustle-api.fly.dev`, a public
URL) set in the profile, for founders and other testers away from this PC. It has the same
package as the development build, so a phone has one or the other. Android permissions
`SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE` and `WRITE_EXTERNAL_STORAGE` (from Expo's template
and `expo-file-system`) are now blocked (`tools:node="remove"`, checked in the generated
manifest): the timetable picker is the system picker and needs none of them (§12.0). `VIBRATE`
stays until a device build shows leave alerts still vibrate without it.

**2026-12-06: Manual class form uses the building picker.** The free-text building code field is
replaced by a row that opens the building picker from the import preview (search by code or
name). The form accepts only a code or alias in `data/campus/buildings.json`, the same rule the
import preview applies (2026-12-04). The server would still plan an unknown code with the
stand-in campus stops, but those can be far from the real building, so the form asks the student
to pick instead of saving silently. An older class with an unknown typed code is shown as saved,
marked "Not in our building list", and must be re-picked before it can be saved again; until
then the planner keeps using the stand-in stops for it. The test that the form and server accept
the same codes is now one-way (anything the form accepts, the server accepts) (#70).

**2026-12-06: Today names the calendar reason for no commute.** When nothing is planned and the
calendar dropped a class that would otherwise meet that day, Today's empty card says "No classes
today:" with the calendar's own day name (e.g. "Thanksgiving Weekend"), "reading week", the exam
period's name, or "between terms". It is computed on the device from the bundled calendar with
the planner's own `calendarDay`/`keptOn` and the service date from `/today`, so no new API field
or data. The calendar's name is shown rather than a "statutory holiday" label because the file
lists study days and non-instructional days the same way. Founders review the wording; the state
is not in the designs (#71).

**2026-12-06: Walk-instead hint gets building positions.** The planner had been given an empty
building map, so the §5.2 step 6 hint never appeared. Positions now come from the same buildings
the campus stops use, through one shared code-or-alias lookup, so a class's stops and its walk
distance always name the same building. An unknown code still routes by the stand-in stops but
gets no hint. Walk times stay the Phase 1 straight-line estimate (× 1.3 ÷ 80 m/min) (#72;
deployed 2026-12-06).

**2026-12-06: "I missed it" on the leave-now notification.** Leave-now pushes carry Expo's
`categoryId: "leave_now"`; no other kind does. The app registers that category with one action,
"I missed it", which opens the app: expo-notifications documents that a background-only action
never reaches the app's code when the app was killed, and opening it shows the new plan on the
existing missed screen. The response is untrusted (§10.2): only the `missed` action with a UUID
`plan_id` is acted on, once per notification. A failed report opens the trip screen, whose own
button can retry. Categories are registered at run time, so no native rebuild. Gaps: an update
that replaces the leave-now notification has no button; demo mode's local alerts carry no
category (#74; server deployed 2026-12-06). Both closed 2026-12-07 (below).

**2026-12-06: "Was this alert right?" in the app.** A dismissible card on Today asks about
today's trips to class that sent at least one alert and are over (arrival passed, or the class
target for a cancelled one), latest first, with the four server verdicts plus "Not now". Return
trips, skipped and no-route commutes are never asked about. Answered or dismissed plan IDs (at
most 20, nothing else) are kept in the keystore so the card does not ask twice; "Delete my data"
clears them, and now reports success only after the local wipe finishes. The screen was not
designed; founders review the wording and look (#75).

**2026-12-07: Size caps on feed data (security review F3).** The real-time feeds are plain
HTTP, so anyone on the network path could answer instead of LTC, and the one process that
sends every alert read each body whole. Real-time bodies are now capped at 16 MiB: refused
when `content-length` says more, and counted while reading so a missing or lying header is
still caught; an oversized body is a failed poll (usual backoff, last good feed kept). The
largest of 3,484 captured snapshots (2026-11-24 to 2026-12-07) was a 2.77 MB Trip Updates,
so this leaves about 6x room. The static download keeps its 100 MB cap but now enforces it
while reading too (it used to buffer first when the header was absent). The static loader
refuses a zip whose entries declare more than 128 MiB uncompressed in total; the full LTC zip
of 2026-11-11 unpacks to 31.0 MB (4.8 MB compressed), about 4x room within the 1 GB machine.
A refused zip is a validation failure: archived, not loaded, previous version kept (§5.5).
fflate 0.8.3 allocates each entry at the size its header declares and never writes past it
(checked in its source and pinned by a test), so a header that understates a size truncates
that file rather than using more memory; no streaming guard was added. fflate does not check
CRCs, so such a truncated file relies on the existing row validation.

**2026-12-07: Client address behind Fly, and error fields in logs (security review F1, F2).**
On Fly every request reaches the app from fly-proxy, so the per-IP rate limits keyed on one
address for everyone. With `TRUST_FLY_CLIENT_IP=true` (set in `fly.toml`, off by default) they
now key on the `Fly-Client-IP` header; anything but a single valid IP falls back to the peer
address. We chose this over Fastify `trustProxy`: that reads `X-Forwarded-For`, and a request to
debug.fly.dev on 2026-12-07 showed Fly keeps client-supplied `X-Forwarded-For` entries but
overwrites `Fly-Client-IP` with the real address (Fly's docs do not state the overwrite; checked
by experiment). The flag must never be set on a server not behind Fly's proxy. Separately, the
logger's error serializer now keeps only type, message, stack, code, status code and Postgres's
severity, routine, schema, table, column, constraint and data type, because pino copied every
field, including Postgres's `detail` ("Failing row contains (…)"), `where` and `internalQuery`,
which can hold a label or room (§10.4). The API and every worker share that logger. Postgres
constraint messages name columns and constraints, not values; "invalid input syntax" messages do
quote the input, which zod validation should keep from happening with user data. Needs a Fly
deploy.

**2026-12-07: "I missed it" on updates after leave-now, and in demo mode.** Closes the two gaps in
the 2026-12-06 entry. The monitor now decides which pushes carry the button
(`offersMissed` in `apps/server/src/engine/alert-text.ts`) and the notifier adds the category only
when asked. The button goes on a leave-now, and on an update that leaves the commute at the
leave-now stage: the bus the student is walking to moved ("Route 13 now at 4:19"), or a switch to a
bus they must leave for at once. Those updates take the leave-now's slot on the lock screen (same
collapse key), so without the button it vanished exactly when the bus changed. No button on
heads-ups, on updates before leave-now, on a re-plan to a bus still to come (REPLANNED, including
the update after "I missed it" itself: that bus gets its own leave-now with the button), on
no-route, or on the trip-home digest (the missed route takes outbound plans only). Checked on
real snapshots (replays of 2026-12-02) and end to end through `POST /plans/:id/missed`. Demo mode:
each recorded message now keeps its `plan_id` and whether the push had the button (bundle version
2); "Send test alert now" sends the local alert with the same category and plan id, so "I missed
it" goes through the app's one handler to the demo client, which promotes the backup on Today and
opens the missed screen. Not yet tried on a phone (server deploy needed for the update part).

**2026-12-07: Live re-planning from the student's position (founder decision).** The founder
asked for location so the app re-plans the bus and the leave time from where the student
actually is, "like Google Maps". Of three options offered, the founder chose live re-planning
on trips: around each trip the phone sends its position to our server, which re-plans from it.
This brings the first slice of Phase 3 Ride mode forward, at the "While using" level only: the
app sends while it is open, with no background location and no boarding detection. It is for
the development build. **Before any store submission the privacy policy and both store privacy
forms must be updated and signed off by a founder (CLAUDE.md §2.4, §9).** How it works:
`POST /v1/plans/:id/position` takes `{lat, lon, accuracy_m, recorded_at}` for an outbound
commute the device owns, only inside its trip window (20 min before the plan's leave time until
its planned arrival, while the commute is still being monitored), with `recorded_at` at most
2 min old (30 s of clock skew ahead allowed), at most 6 a minute per device. Only the latest
position per commute is kept (`trip_positions`, one row per plan); the monitor deletes it when
the commute ends (done, expired, skipped, no route) or its planned arrival passes, and the
nightly retention job deletes any received more than 24 h ago. It is in the data export and
goes with the device on delete. Coordinates are never logged and never put in a push. Engine
(`packages/gtfs/src/position.ts`): while a position is fresh (≤ 2 min, accuracy ≤ 100 m) and the
bus has not left, the walk to the boarding stop is the §4.5 estimate from it (straight line ×
1.3 ÷ 80 m/min, rounded up) instead of the set walk minutes; the stored plan keeps the set walk.
Three rules added while building it, because a moving phone otherwise misleads the monitor:
(1) for the bus the student was last told about, a position can lengthen the walk but not
shorten it, and the walk stays as told when positions stop; otherwise walking to the stop would
move the leave time later every poll and send an update every 3 min, and closing the app would
snap it back to the set walk; (2) positions are ignored once the bus has left the boarding stop,
because a student on the bus moves away from the stop and would look as if they missed it;
(3) "can't make it" (leave_at by the position walk more than a minute before the fix was taken)
switches to the backup with one uncapped "Too late for …" update, as "I missed it" does, but only
on two different fixes on two polls in a row, judged at the fix's time so a student who keeps
walking after the app closes is not switched. Known limits: GPS jitter wider than about ±60 m
around one place can make a "moved" update (a 3 min walk difference after rounding up; the
§5.4 caps still hold); a student
who stays put after being told to leave is switched once per bus missed; "I missed it" itself
does not use the position. `GET /v1/today` gains `position_walk_min` per commute (optional in
the schema so older servers still parse) and its forecast uses the same walks as the monitor.
The monitor reads positions from the database on each tick (a join in the query it already
runs), not from an in-process message, so the API and the monitor need not share a process and
a restart loses nothing. Replaces, for this slice, the indicative Phase 3 `/rides` paths in
CLAUDE.md §7.2. Needs a Fly deploy and the migration `0007_trip_positions`.

**2026-12-07: Live re-planning on trips, the app side (founder decision).** The founder chose to
have the app use location so leave times and buses are re-planned from where the student is, as
the first slice of Ride mode at the "While using" level: no background location, no "Always", no
Android background-location or foreground-service permission, no boarding detection.
`expo-location` 58.0.24 is added (Expo first-party, native code; approved by that choice). Its
config plugin sets only the iOS when-in-use purpose string ("Bustle uses your location during a
trip, while the app is open, to work out how long your walk to the bus stop is and re-plan your
leave time."); every other prompt text is removed, motion activity is off, and
`ACCESS_BACKGROUND_LOCATION` and `FOREGROUND_SERVICE_LOCATION` are in `blockedPermissions` so no
library can add them (checked with `npx expo config --type introspect`: Android gets fine and
coarse location only, iOS no `location` background mode). What it sends to our server and when:
while the app is in the foreground and an outbound commute is in its trip window (20 min before
the leave time until arrival; the app uses the part the plan's and the live forecast's times
agree on, so it never sends where the server would answer 409), it watches the position (high
accuracy, about every 15 s, no OS distance filter so a still phone can still send once a minute)
and POSTs `/v1/plans/:id/position` at most once per 15 s, and only after moving 25 m or after
60 s. 404 or 409 ends sending for that plan; 429 waits 30 s, doubling to 5 min. Points over a
minute old are not sent. Coordinates are kept in memory only (never logged, stored, put in the
query cache or in a mutation); the request is sent directly, not through `useMutation`. The
explanation screen (`/trip-location`, built from 23-ride-permission without its Ride mode, map
and "Always" parts) comes before the system prompt: offered once by itself the first time a trip
window is open on Today, or from the Settings switch "Use my location on trips" (on by default
once the phone grants location, §2.4; off stops sending at once). "Not now" or a refusal is never
asked again; Settings opens the phone's settings if the phone will not ask. The choice ("on" or
"off", never a position) sits in the keystore like the alerts-off flag, and "Delete my data"
resets it. Demo mode never sends. Today and the trip screen show "You're about N min from your
stop" from `position_walk_min` (optional and nullable in `TodayResponse`, so either merge order
with the server works). The Welcome screen already said only "No account, no email" (Q8). Needs
a new development build; nothing on the phone has been tried yet.

**2026-12-07: "Stops near me" on the phone (CLAUDE.md §2.3 step 2).** Closes the "not built"
note in the M6 onboarding entry. The home-stop screen and the Stops tab's add-a-stop flow have a
"Stops near me" button. Tapping it is the moment of need (§8): if the phone can still ask, the
system prompt follows the tap, with one line beside the button ("Your location stays on your
phone. It is only used to find stops near you."). It does not touch the "Use my location on
trips" choice and never opens the trip explanation screen. It reads one position
(`getCurrentPositionAsync`, balanced accuracy, no Android settings dialog), raced against a 10 s
timeout, falling back to the last known position if under 10 minutes old and within 500 m. It
ranks the cached `GET /v1/stops` list on the phone with `distanceM`/`walkMinutes` from
`@bustle/gtfs/geo` (now a workspace dependency of the app, importing only that file): the 8
nearest within 1 km straight line, ties by name then stop_id, each stop_id its own row (§4.2).
Picking one pre-fills the walk with the §4.5 estimate (× 1.3 ÷ 80 m/min, rounded up), still
editable; without location the walk stays at 4. The position is used for that one calculation
and dropped: never sent, logged, stored or kept in state (only the ranked stops are). Refused,
or the phone will not ask again: a quiet line says search still works; no settings link, no
repeat prompt.

Fixed in the same change, to keep §9 principle 3 (every location level explained before it is
used): a location grant made for "Stops near me" (or in the phone's settings) no longer starts
trip sending. `sendingAllowed` now needs the stored choice "on", which only the trip explanation's
"Allow" (or the Settings switch after the explanation was answered) sets; "on by default once
granted" (§2.4, 2026-12-07 app-side entry) now means Allow needs no second step. With location
already granted but the explanation never answered, Today still offers the explanation once per
session in a trip window (never at launch); Allow there turns sending on without a system
prompt, and the screen drops its "your phone asks next" line. The Settings switch shows off until
then, and turning it on opens the explanation first. "Delete my data" still resets the choice to
never asked, so sending stops even if the phone still allows location. The app's duplicate
haversine in `location/throttle.ts` was replaced by `distanceM` from `@bustle/gtfs/geo` (radius
6,371,008.8 m instead of 6,371,000 m; no test value changed).

- **Maps stack: the open-source option (founder decision).** After reading
  `docs/MAPS_PROVIDERS.md`, a founder chose the OpenStreetMap-based stack over Google Maps
  Platform and Mapbox: MapLibre (`@maplibre/maplibre-react-native`) showing OpenStreetMap vector
  tiles we host ourselves, Valhalla for walking routes, an OSM-based geocoder for address search,
  and an OSM extract as the starting point for coffee and food places. Reasons given in the
  comparison: about US$90 a month, flat from 500 to 10,000 students (all-Google about $289 /
  $1,620 / $8,811); results may be stored (precomputed stop-to-building walks, cached geocodes),
  which Google and Mapbox forbid; routing stays on our server; no SDK that phones home; low
  lock-in. This answers decision 1 of the comparison and rules out Mapbox (decision 4). MapLibre
  is approved as the native map library. Still open: hosted or self-hosted (Stadia's US$80 a
  month for geocoding, a Fly machine for Valhalla about $7-10, Cloudflare R2 for tiles each need
  a founder yes before sign-up), the monthly budget and kill-switch quota, OSM attribution and
  each provider in the privacy policy and store answers, and the 30-address quality test. Until
  then, work uses only free, self-run pieces: tiles served by our own server and walking times
  computed offline.

**2026-12-07: Campus walking minutes along real paths (OpenStreetMap + Valhalla).** Follows
the founder's pick of the open-source maps stack today (entry above): OpenStreetMap data and Valhalla
for walking routes, with no paid services and no new third parties yet. First use: the walk from
each campus stop to each building (§4.5) now comes from paths, not the straight line. `pnpm
campus:walks` (`apps/server/src/tools/campus-walks.ts`) asks a Valhalla server running locally in
Docker (`ghcr.io/valhalla/valhalla-scripted`, 3.9.3) for the walk from each building in
`buildings.json` to every boarding stop within 600 m in the static feed, and writes
`data/campus/building-stop-walks.json` (563 pairs, all 41 buildings, every pair routed). Costing
is `pedestrian` at 4.8 km/h (the §4.5 80 m/min; Valhalla's default is 5.1), no elevation (hills
are not counted); minutes = Valhalla's time rounded up. OSM data: Geofabrik's Ontario extract
(replication timestamp 2026-12-06T21:21:20Z), clipped with osmium to
-81.36,42.96,-81.18,43.06; feed: the 2026-11-29 zip. Downloads and tiles stay outside the repo;
the commands are in the tool's header. Nothing runs at runtime: the server reads the committed
file (no new dependency, service or data flow; no user data involved). **Precedence:** hand
override > generated walk > straight-line estimate. Which stops are candidates is unchanged
(straight line ≤ 600 m). A generated walk is used only while its building and stop are within
10 m of the positions recorded in the file; otherwise the pair falls back to the estimate and the
server logs it as `staleWalks` (in the existing "campus stop data needs checking" warning).
Pairs missing from the file (a new stop) also get the estimate. **H5:** the building positions
are still unverified map markers, not entrances, so the file must be regenerated when a founder
verifies them (a test fails while any building in the file is more than 1 m from
buildings.json). **Licence (ODbL 1.0):** the file is a derivative database of OpenStreetMap. It
carries the attribution ("© OpenStreetMap contributors", link to
openstreetmap.org/copyright) and says it is licensed under the ODbL 1.0; the parser refuses a
file without them. Walking minutes shown in the app are a produced work, which needs the
attribution where users can see it: add "Walking times use OpenStreetMap data © OpenStreetMap
contributors" to About before a store build (not done here; About and store text is a founder
call). If the derived file itself is ever published (a public repo, an API that serves it), it
must be offered under the ODbL. Not legal advice. **Result on today's data:** the path walk is
longer than the estimate for 279 pairs, equal for 202, shorter for 82 (median path is 1.40 × the
straight line; the estimate assumes 1.3). For 12 of 41 buildings the quickest stop changes. The
biggest gaps: stops across the Thames (Richmond Street stops from NCB, VAC and MC: 8–10 min
estimated, 14–16 by path over the Thames Valley Parkway bridge), Dental Sciences to University
Hospital UNIVHOS2 (3 → 13 min), Brescia (SJB) to the Sarnia Road stops (6 → 11–13) and UCC to
Western Road at Elgin WESTELG2 (2 → 6). These need a person to walk them: some are real (river,
fences, no crossing), others may be the map marker sitting on the far side of a building or a
missing OSM footpath; fix with an override (or an OSM edit, then regenerate).

**2026-12-07: Map stack and the first Map tab slice (founder decision; P2-8, Q9).** The founders
chose the open-source option from `docs/MAPS_PROVIDERS.md`: MapLibre with OpenStreetMap vector
tiles for London that we host ourselves. No Google, no Mapbox. Paid services (Stadia, Cloudflare
R2, an extra Fly machine) are not approved; nothing was signed up for.

- **Library:** `@maplibre/maplibre-react-native` 11.5.2 (MIT; v11 runs only on the New
  Architecture; peer `expo >= 54`) with its Expo config plugin, options
  `{ android: { locationEngine: 'default' } }` (the platform's location, not Google Play
  services). Native versions are the library's defaults: MapLibre Native Android 13.6.1
  (`org.maplibre.gl:android-sdk-opengl`; 16 KB page-size support since 11.5.0, alignment fix in
  11.6.1, per its CHANGELOG) and iOS 6.31.0 (via Swift Package Manager from
  `maplibre-gl-native-distribution`). Android also pulls OkHttp 4.12.0 and the MapLibre
  annotation/scale-bar plugins. Its manifest declares INTERNET and coarse/fine location, which
  the app already has from expo-location. Added app size not measured (needs a device build).
- **What it sends:** only what the style names. MapLibre Native has no telemetry: the Android
  CHANGELOG records "Removed Telemetry" (9.4.0) and the iOS CHANGELOG states "MapLibre Native
  iOS has no built-in tracking" (6.5.1); the React Native wrapper's sources contain no analytics
  or event upload (searched 2026-12-07). Its one built-in URL (`demotiles.maplibre.org`) is a
  documentation default used only if no style is given; ours always is. Our style
  (`apps/mobile/src/map/style.ts`, tested) names only our server: the tiles as
  `pmtiles://<API>/v1/map/london.pmtiles` (MapLibre Native reads PMTiles since Android 11.8.0 /
  iOS 6.10.0) and the label fonts at `<API>/v1/map/fonts/...`; no sprite. The phone therefore
  sends our server its IP and the area being viewed, nothing else. The attribution button and
  logo are off; "© OpenStreetMap contributors" is drawn on the map instead (ODbL).
- **Tiles:** `pnpm map:tiles` (`scripts/map-tiles.sh`) downloads the pmtiles CLI 1.31.2
  (checked by SHA-256) into a cache outside the repo and extracts bbox
  `-81.45,42.85,-81.05,43.10`, zoom 0–15, from a Protomaps daily planet build
  (`build.protomaps.com/<YYYYMMDD>.pmtiles`, ODbL) by Range requests. Build 20261206 gave a
  12.7 MB file (1,619 tiles). It also downloads Noto Sans Regular and Medium glyphs (SIL OFL,
  from `protomaps.github.io/basemaps-assets`), ranges 0–8447 (Latin, Greek, Cyrillic,
  punctuation): 5.4 MB. Both land in `data/map/` (git-ignored). These downloads happen on a
  developer machine only; no user data goes anywhere.
- **Serving:** the API serves them (`apps/server/src/api/map.ts`): `GET/HEAD
  /v1/map/london.pmtiles` with single byte ranges (206, `Content-Range`; 416 past the end; an
  unreadable or multi-range header gets the whole file, as RFC 9110 allows; `If-Range`
  honoured) and `/v1/map/fonts/:stack/:range` limited to the two font names and 256-character
  blocks. Files come from `MAP_DATA_DIR`; unset, the routes answer 404 `map_unavailable`.
  **Public (no device secret):** the files hold no user data, and MapLibre fetches them natively,
  where adding our bearer to every PMTiles request is not confirmed. They count toward the
  per-IP limit (600/min) like every request; a map session may use 50–150 range requests, so
  watch this on campus Wi-Fi, where many students share an address (founders: confirm the
  public route, §10.3). Not deployed: nothing on Fly serves the map yet.
- **Map tab (dev only):** a fifth tab, "Map", between Schedule and Stops (DESIGN.md), shown only
  when `__DEV__` (`devOnlyTab(__DEV__)` gives `href: null` in release builds; the route then
  redirects home and its screen's JavaScript is dropped from the bundle like the component
  gallery). It shows the map around campus (fit to the student's stops when there are any),
  home stops and the campus stops of today's outbound buses (from `/v1/places`, `/v1/stops`,
  `/v1/today`), a legend in words, and the phone's own position only if location is already
  allowed (MapLibre's location layer would otherwise prompt on iOS). Map colours are copied from
  the `19-map` illustration (DESIGN.md "Map colours"). Not yet seen on a phone: it needs a new
  development build because MapLibre is native code.

**2026-12-08: The planned bus on the Map tab, and a per-IP limit for map files (P2-8, second
slice).** The Map tab now shows the student's bus during a commute's trip window.
- **Route:** `GET /v1/plans/:id/vehicle` (device auth, the general per-device limit). CLAUDE.md
  §7.2 had sketched `GET /vehicles?plan_id=`; the plan id goes in the path instead, like the other
  `/plans/:id` routes, so nothing about the device is in a query string (§7.2 rule). Another
  device's plan is 404, like one that does not exist (authorisation matrix row added). The answer
  (`PlanVehicleResponse` in packages/shared) gives the first bus of the plan in force (after "I
  missed it" or a re-plan, the new one; the first leg of a transfer), the stops it calls at from
  boarding to alighting, and LTC's live position with its age, or `vehicle: null` and a reason
  (`feed_unavailable`, `feed_stale`, `canceled`, `not_tracked`, `position_stale`; `no_trip` for
  returns and no-route commutes). A position is never made up from the timetable (§5.5).
- **Vehicle Positions are now polled** (every 30 s, like the other two feeds; in memory only,
  nothing stored) and decoded in `packages/gtfs/src/rt-vehicles.ts`. Matching is in
  `packages/gtfs/src/vehicle.ts`, on trip_id + service date. LTC's Vehicle Positions carry the
  calendar date as `start_date` after midnight while Trip Updates carry the service date
  (2026-12-02 05:06Z capture: trips 2314235 and 2314198, service day 2026-12-01, sent as 20261202
  in Vehicle Positions; every other vehicle in every committed fixture matched Trip Updates'
  date). So a vehicle's service date is the date Trip Updates list its trip under: its own if
  listed, else the day before if listed, else its own. Without a fresh Trip Updates feed an
  after-midnight bus shows as "not tracked" rather than risk the wrong day's bus. A trip
  cancelled in Trip Updates is `canceled` even if a bus still shows it. A feed header or a bus
  position more than 120 s old is no position (§4.1).
- **Route line from stop positions, not GTFS shapes.** The static loader keeps `shape_id` but
  not `shapes.txt` (the zip has it), so the line joins the stops' positions in order. It cuts
  corners between stops. Drawing the street path needs shapes kept: either a migration and
  table, or parsing `shapes.txt` in memory from the archived zip with the timetables (no
  migration, some memory). Not done; ask before adding a migration.
- **Not shown yet:** a bus still finishing its previous trip. LTC often names the bus for a trip
  (Trip Updates `vehicle.id`) while Vehicle Positions still show it on the trip before (fixture
  2026-11-30: bus 3347 on 2314261, named for 2314155). Matching by vehicle id would show it
  earlier; left for a later slice because it is not the planned trip yet.
- **App:** while the Map tab is focused and the app is in the foreground, and today has an
  outbound commute in its trip window (the same window as position sending,
  `location/trip-window.ts`), the app asks every 30 s and draws the route line (`accent`), a bus
  marker with its route number and "Your bus", and a card: "Your bus · Route 13" / "Live
  position, updated 40 s ago", or "No live position" (with "LTC has cancelled this bus" when so).
  The age keeps counting on the phone between answers; past 120 s the marker goes and the card
  says "No live position". Nothing is polled when the tab is blurred or the app backgrounded.
  Founders review the wording.
- **Map files have their own per-IP limit:** 3,000 requests a minute per address for
  `/v1/map/*`, instead of counting toward the general 600. A map session is 50–150 range
  requests and campus Wi-Fi puts many students behind one address, so this fits about 20–60
  sessions a minute from one address. The limit is chosen by the matched route, not the URL text,
  so an unknown path under `/v1/map/` still counts toward the general limit. The files are static
  and cached on the phone for a day; serving them costs little. Revisit with traffic data.

**2026-12-08: The bus on its previous trip, and "Where's my bus" (founder approval today; P2-8,
design 08).** Both are additions to `GET /v1/plans/:id/vehicle`; the Map tab and the new screen
stay development-only.
- **What the feed offers (measured on every committed fixture, 2026-11-24 to 2026-12-02, with a
  throwaway script):** every Trip Updates `trip_update.vehicle` carries an `id` (and a `label`),
  and every Vehicle Positions entity carries `vehicle.id`, the same ids. A bus is named on at
  most two trips at once (the one it is on and the next). In all 1,004 trip-snapshots from
  2026-11-30 on (where the zip matches the live trip ids) in which the named bus was on another
  trip in Vehicle Positions, that trip was earlier in the same static `block_id`. The loader
  keeps `block_id` (static.ts, `trips.block_id`), so both were available; the vehicle id is used
  and the block is the check.
- **Matching (packages/gtfs/src/vehicle.ts):** a bus on our trip (trip_id + service date) comes
  first. Otherwise the bus Trip Updates name for our trip (fresh feed, same service date) is
  shown only if Vehicle Positions put it on a trip earlier in our trip's block on the timetable;
  a bus that has moved on to a later trip, is in another block, or has no timetable to check is
  not shown. A cancelled trip stays `canceled`; stale feeds or positions are no position, as
  before. The answer's `vehicle.status` says `on_this_trip` or `finishing_previous_trip`
  (default `on_this_trip`, so an older server's answer still parses: it matched only that case).
  The app says "Finishing its previous trip, position updated 40 s ago" on the Map card and labels
  the marker "Your bus, on its previous trip".
- **Stop progress (packages/gtfs/src/progress.ts), `progress` in the answer:** `boarding`
  (`upcoming`, `passed`, `skipped`, `canceled`), `departure` (`at`, `scheduled_at`, `live`) and
  `stops_away` with `next_stop_id`. The departure is LTC's prediction through `expectedDeparture`
  when live.ts gives one, else the timetable with `live: false`, shown as "Scheduled · no live
  data" (§5.5). Stops away count the stops the bus still calls at up to and including the
  boarding stop (1 = yours is next), skipped stops not counted, and are given only while a fresh
  position puts the bus on our trip and Trip Updates name a bus for it; a bus on its previous trip
  gets no count. **They come from Trip Updates, not from Vehicle Positions' stop fields:** in the
  fixtures `current_stop_sequence` and `stop_id` named different stops in about half of all
  positions, and where Trip Updates' next stop and `current_stop_sequence` differed by two or
  more stops, the bus's own position lay on the segment leading to Trip Updates' stop 356 times
  and to Vehicle Positions' 24 times. The bus's next stop is the first stop of our trip that
  live.ts does not call passed or skipped and whose expected departure is not before the feed's
  header (LTC keeps some passed stops listed with past times). The boarding stop counts as passed
  by the same rule.
- **Screen:** `/bus/[id]` ("Where's my bus", 08), reached by a "Where's my bus?" button on the
  Map tab's bus card, development builds only like the Map tab (the route redirects home in
  release builds and its JavaScript is dropped). Hero "Your bus in N min" (until it leaves the
  student's stop), a tag ("Live position", "On its previous trip", "No live position"), "13
  stops away" or "Your stop is next", the departure line, and a stop list: where the bus is
  heading, "11 more stops", your stop with its time, where you get off. Every row has words; the
  dots only repeat them. Refreshed every 30 s only while on screen. The "Riders reported" card
  (crowd reports) is a later feature and not shown. Intermediate stop names and times are not
  listed (the answer does not carry them). Founders review the wording.

**2026-12-08: The planned bus's route line follows the streets (GTFS shapes; founder approval
2026-12-08).** The Map tab drew straight lines between stops; it now draws the street path from
the feed's `shapes.txt`.
- **What LTC publishes** (full 2026-11-11 zip): 214 shapes, 49,567 points (at most 876 in one
  shape), columns `shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence`. Every trip has a
  `shape_id` naming one of them. There is **no `shape_dist_traveled`**, in `shapes.txt` or
  `stop_times.txt`, so stops are placed on the shape by geometry only and the column is not read
  (no code path for data LTC does not send; add it if a future feed has it in both files).
- **Storage:** table `shapes` (migration 0008; static data, no user data, no `device_id`), one
  row per shape per feed version with two `double precision[]` arrays (`lats`, `lons`) in
  `shape_pt_sequence` order; primary key `(feed_version_id, shape_id)` serves the only lookup (one
  whole shape); `ON DELETE CASCADE` from `feed_versions` like the other static tables. Measured on
  the full feed: **0.97 MB** per version (968 kB total relation, TOASTed arrays) against **4.6
  MB** for one row per point with its primary key. `parseShapesZip` (packages/gtfs/src/static.ts)
  is separate from `parseStaticZip` so the planner's in-memory feeds never hold shapes; it
  inflates only `shapes.txt`, under its own 32 MB cap (`parseStaticZip` no longer inflates it).
- **Shapes are best-effort (lead decision 2026-12-08):** the map is Phase 2 and must never
  degrade alerts (CLAUDE.md §2.1, §2.4). A bad or oversized `shapes.txt` (bad coordinate,
  repeated sequence, a one-point shape, past the cap) loads the feed without shapes and logs a
  warning with the problem count only; a missing one gives no shapes. The app then draws the
  stop line.
- **Filling the version in force:** new versions get their shapes in the load transaction.
  Versions loaded before migration 0008 have none; at start the server (the process that runs
  the poller) fills every version without shapes from its archived zip (`backfillShapes`,
  logged as "shapes backfill"). A version whose archived `shapes.txt` is bad is listed as
  `rejected` (warning) and the others are still filled. No manual step after deploy.
- **Cutting** (`packages/gtfs/src/shape.ts`, pure): every stop of the trip is placed on the
  shape in stop order, never going back along it, choosing the placement for the whole trip at
  once (dynamic programming over segments, least total stop-to-shape distance). A shape that
  passes a stop twice (loops at malls and termini, out-and-backs) puts it on the pass that fits
  the stops around it, not the nearest pass. The line runs from the boarding stop's place to
  the alighting stop's. It is null, and the app draws the stop line as before, when any stop of
  the ride is more than **100 m** from the shape, the stops run against the shape, or the trip
  has no shape. Measured over every trip pattern of the full feed: median stop 6.6 m from its
  shape, 99th percentile 32 m, the worst mall and terminus stops 60–90 m (ARGYMAL2, SOWESUNN,
  VICZONC, COMMPOM4), and one outlier: route 13's shape 78192 starts 451 m and 214 m from that
  trip's first two stops (WELLDUN3, QUEECLAR), so rides from those two stops fall back. Every
  other ride between consecutive stops gets a shape. Worst cut 15 ms (95 stops × 876 points).
- **API (additive within /v1):** `trip.shape` in `PlanVehicleResponse`: `[{lat, lon}]` (at
  least two points) or null; absent from older servers. `trip.path` (the stops) is unchanged,
  so the app still has the stops when there is no shape.

**2026-12-08: Feed ops alerts through the uptime monitor (`GET /v1/health/feeds`; §5.5).**
There is no paging service and adding a paid one needs founder approval, so the server makes
itself checkable instead: a public, unauthenticated `GET /v1/health/feeds` answers 200, or 503
with `{status, realtime, static}` naming the failing check, and the founders' uptime monitor
alerts on non-200 (SERVICES "Uptime monitor": every 5 min, 2 in a row). The body says no more
than `/v1/status` already does, plus whether the last static refresh failed validation; it is
under the general per-IP limit like `/v1/health` and `/v1/status`. `/v1/health` (Fly's machine
check in `fly.toml`) is unchanged, so a stale LTC feed can never make Fly restart the machine.
- **Real-time** is `down` when the Trip Updates header is more than **15 min** old (§5.5 "feed
  down > 15 min"; exactly 15 min is still ok). Merely stale (> 120 s) does not page: the engine
  already falls back to labelled schedule times, and one failed poll plus backoff passes 120 s,
  so a 120 s page would be noise. This narrows §5.5's "stale → ops alert" to the down case;
  stale spells shorter than 15 min appear in the logs as `poll failed` warnings only. After a
  restart with no feed yet it is `starting` (healthy) for 15 min, then `down`. A process that
  does not poll answers `not_polling` (unhealthy): it cannot vouch for the feed.
- **Overnight is unknown.** The captures show the header advancing every 30 s until 01:15
  Toronto (2026-12-02 late capture), and nothing was captured between 01:15 and 13:22, so
  whether LTC keeps the header moving when no bus runs (last trip ends 02:03, first starts 05:26
  in the 2026-11-29 zip) is not known. Assumed it may stop: from **02:00 to 05:30 Toronto** a
  silent feed is `quiet` (healthy); a fresh feed is still `ok`. Configurable with
  `FEED_QUIET_HOURS` (`HH:MM-HH:MM`, may wrap midnight, or `off`; a bad value stops start-up).
  Every change of state is logged, so after a few nights the Fly logs (`worker: feed-health`,
  `ok → quiet` and back) show what LTC really does; narrow or drop the window then.
- **Static** is `not_covering_today` when no loaded version covers today's service date,
  `invalid` when the latest refresh since boot failed validation (until a later refresh loads
  or finds nothing new), and `unknown` when the lookup failed (null never means fine). Not
  covering today outranks invalid. A download that throws is logged at error level but does not
  fail the check by itself (a one-off LTC blip at 03:30 would otherwise page for a day); a long
  run of failures surfaces as `not_covering_today`.
- **Logging:** the polling process checks every 60 s as well as on each request. Each change
  of a check's state is logged once: `error` when it becomes unhealthy, `info` otherwise
  (recovery, `quiet`), with the check name, the old and new state and the feed age only.
- Pure decision in `apps/server/src/feeds/feed-health.ts` (`evaluateFeedHealth`, clock
  injected), 26 tests; six injected bugs (threshold `<=`→`<`, grace off by one, inverted
  status code, `invalid` ignored, quiet end inclusive, repeated logging) were each caught.

**2026-12-08: "Where's my bus" lists the stops (design 08; lead request, P2-8).** Additive
`progress.stops` in `GET /v1/plans/:id/vehicle` (default null, so an older server's answer still
parses), built in `packages/gtfs/src/progress.ts` from Trip Updates and the static stop times
only.
- **Which stops:** with a fresh live bus on the planned trip, the last stop it has passed, every
  stop from the one it reaches next (`next`, the same stop as `next_stop_id`) to the boarding
  stop, skipped ones included and marked, then the alighting stop. Without one (no bus named,
  stale feed, the bus finishing its previous trip), only the boarding and alighting stops: where
  the bus is along the trip is not known, so no stop is called passed or next. Stops between
  boarding and alighting are left out, as in 08.
- **Times:** each stop's expected departure through `expectedDeparture`, the alighting stop's
  arrival; `live: false` for a timetable time, which the app shows as "scheduled 6:58" (§5.5).
  **Passed stops carry no time.** 08 shows "Passed 8:31", but LTC drops a stop from Trip Updates
  once the bus has passed it, so we have no time we could stand behind; the row says "Passed".
- **08's "Bus is here · just left"** is shown as the passed stop plus "Bus is heading here" on
  the next stop: Trip Updates say which stop is next, not that the bus is at a stop. Every row
  has words (passed, skipped, heading here, your stop, you get off here); the dots only repeat
  them. A position gone stale on the phone falls back to the two stops, like the stop count.

**2026-12-08: Merging on local checks while GitHub Actions is blocked (founder decision).**
From 2026-12-08 GitHub Actions on the repo will not start jobs ("recent account payments have
failed or your spending limit needs to be increased"), so no PR can get green CI. Asked whether
to wait, fix billing or merge on local checks, the founder chose **merge on local checks**.
Until billing is fixed, before merging a PR the lead runs the same checks CI runs, on the PR
branch with main merged in: `pnpm typecheck`, `pnpm lint`, `pnpm test` (with the test Postgres),
and the gitleaks secret scan over the PR's commits (Docker, `--log-opts="origin/main..HEAD"`).
The results go in a PR comment, and the PR is merged with `gh pr merge --admin` because branch
protection still requires the CI check (CLAUDE.md §10.4). `pnpm audit` is not part of the local
run; it is run by hand when a PR changes dependencies. This is temporary: once a founder fixes
billing (GitHub → Settings → Billing and plans), PRs go back to needing green CI and this
entry is closed.

**2026-12-08: No night-before summary (founder decision).** Asked whether the Phase 2
night-before summary (F7: one evening push with tomorrow's first commute and anything unusual)
should be on or off by default, the founder chose not to build it. Dropped from CLAUDE.md §2.4
(F7), §2.5 (the earlier-bus coffee offer is made at the heads-up only), BUILD_PLAN P2-4 (now the
last-bus warning only) and DESIGN.md (the toggle on `11-settings` is not built). The morning
alerts are unchanged.

**2026-12-08: Feed ops alert thresholds (founder sign-off).** The founder accepted the
`GET /v1/health/feeds` thresholds from the entry above: the uptime monitor is alerted when the
real-time feed has not advanced for 15 minutes, not at §5.5's 120 s stale mark (the engine
already falls back to labelled timetable times at 120 s), and not between 02:00 and 05:30
Toronto. CLAUDE.md §5.5's "Raise an ops alert" on a stale feed now points here.

**2026-12-08: Last-bus warning (BUILD_PLAN P2-4, F7; founder approved building it, defaults
await sign-off).** On a late day the student gets one push before tonight's last bus home
leaves: title "Last bus home", body "Still on campus? Route 2 at 1:08 from Natural Science
(scheduled) — leave by 1:04" ("(on time)", "(4 min late)" when live, §5.5). Pure decision in
`packages/gtfs/src/last-bus.ts` (`stepLastBus`), text in `apps/server/src/engine/last-bus-text.ts`,
loading and sending in `apps/server/src/engine/last-bus-loop.ts`, called from the monitor tick.
No new setting, column or migration.
- **When it is a late day (defaults):** the last bus's scheduled leave-by (departure − walk to
  the stop − 1 min, as §5.3) is **30 to 120 minutes** after the block's last class ends. Judged on
  the timetable only, so live data cannot flip it. Under 30 min, the trip-home digest (10 min
  before the class ends) already says "last bus … leave by …" (`LAST_BUS_WARN_SECS`), so a second
  push would follow within minutes. Measured on the real 2026-11-29 zip (throwaway script, the
  planner's own last bus, direct or one transfer): 87 home stops (every 9th boarding stop
  0.8–5 km from campus) × NSC, SSC and Huron. Weekday last buses leave campus 22:00–01:30 (one
  peak-only pair at 18:xx), Saturday 21:00–01:30, Sunday 19:00–23:59. Share of pairs warned:
  weekday classes ending 14:00–20:00 0%, 21:00 1%, 22:00 22% (a 90-minute limit: 7%; 150: 37%);
  Saturday 21:00 13%, 22:00 30%; Sunday 19:00 10%, 21:00 67%, 22:00 56% (and 22% have no bus at
  all, 22% are covered by the digest). So an afternoon class never triggers it; a late evening
  class or exam does when the student's last bus is near.
- **When it fires:** at the first poll from 15 minutes before the leave-by time, live-adjusted
  (a bus predicted late moves it later, an early one earlier), never before the class has ended,
  and never after the leave-by time (server down, or the bus already went: no late warning).
- **A last bus that will not come is never pointed to:** at that moment a cancelled, skipped,
  gone-early or broken-transfer last bus is reported as such ("Route 2 at 1:08 from Natural
  Science is cancelled. Open the app for options.") with no leave-by. The judgement uses one poll,
  like the other alerts; a cancellation known earlier is not sent earlier.
- **§5.4:** the key is `(plan, 'return', 1)` in `notification_log` (the digest is sequence 0),
  inserted before sending and checked when loading, so a restart or a second process never sends
  it twice; nothing else is stored, every rule is re-read from Postgres each tick (§7.1). A
  failed send is not retried (as every alert). It shares the commute's collapse key, so it
  replaces the digest on the lock screen. A return commute has at most two pushes, under the
  four-per-commute cap; the 12-per-day cap holds it (logged `suppressed`/`cap`). Quiet hours hold
  it unless the class itself ended inside them (the digest's rule). TTL: until the leave-by
  time, at least 60 s and at most 15 min. No course name ever.
- **Who gets it:** return commutes in DONE (digest sent or held) or EXPIRED (digest missed); not
  SKIPPED ("not taking the bus home"), not when the day or the block's last class is skipped
  (skipping a block writes a skip per class), not while paused, and only the day's last return
  (only the last block can strand the student).
- **Channel:** Android "Leave alerts" (high importance): it is a leave alert about something
  that strands the student, not a digest or anything promotional, so it belongs with leave
  alerts and is not lost if a student mutes "Updates and service alerts". iOS interruption
  level `active`, not time-sensitive: §5.4 reserves time-sensitive for "leave now". New
  notifier flag `leaveChannel`.
- **Known limits:** a student who went home earlier still gets it (hence "Still on campus?");
  there is no way to turn it off except quiet hours, pause or skipping the trip home, because a
  toggle would be a new stored setting (founder approval). If the digest was held or missed and
  the last bus is under 30 min away, neither push names it.
- **Verified:** 23 pure tests on the real route 2 last bus (1:08 after midnight; boundaries,
  live late/early, broken, quiet hours, cap, both DST changeovers measured in real minutes),
  7 text tests, 3 channel tests, 14 Postgres tests through the monitor tick on real route 13
  (restart, failed send, server down, skip today, block skipped, return skipped, pause and its
  last day, quiet hours, cap, cancelled, two late blocks, class moved earlier), and 5 on the
  matched late-night capture `ltc/2026-12-01-late` (the 00:17 route 2 bus as if it were the last:
  sent 04:58:27Z on time; a real one-snapshot +18 min glitch delays it one poll and never
  misleads; first seen after the scheduled leave-by with the bus 2 min late, still sent). 21
  injected bugs (both window edges, lead sign, delay sign, live data in the late-day rule, cap
  skipped and its boundary, quiet hours ignored, no too-late guard, sent before the class ends,
  TTL, skips, pause and its boundary, later block, SKIPPED return, channel, iOS level, digest's
  key, notifier flag, scheduled label) were each caught.

## 2026-12-08 (Weather buffer, P2-5: ECCC open data)

- **Source (founder decision 2026-12-08):** Environment and Climate Change Canada's open
  weather data, free, no account or key. The server reads the city page for London (`on-137`)
  as JSON from MSC GeoMet's OGC API:
  `https://api.weather.gc.ca/collections/citypageweather-realtime/items/on-137?f=json&lang=en`
  (checked 2026-12-08: 34 kB, 24 hourly forecasts with a likelihood of precipitation, condition
  wording and icon code). The collection is labelled "[experimental]"; the same data exists as
  XML on the Datamart (`dd.weather.gc.ca/today/citypage_weather/ON/{HH}/`), which would need an
  XML parser (a new dependency), so JSON was chosen. The app never calls ECCC.
- **Licence:** "Environment and Climate Change Canada Data Services End-use Licence" (v2.1.1,
  August 2026; eccc-msc.github.io/open-data/licence/readme_en/): worldwide, royalty-free,
  commercial use allowed; attribution required ("Data Source: Environment and Climate Change
  Canada", with a link to the licence where possible); no ECCC names, logos or implied
  endorsement; "as is". Attribution goes in About before the next store build (SERVICES).
- **Polling (§4.1 etiquette):** every 30 min (ECCC says the city page is updated at least
  hourly); 48 requests a day, far under ECCC's usage policy threshold (about one per second).
  The endpoint sends no ETag or Last-Modified, so plain GETs; a forecast with the same issue time
  as the one held is ignored. The poller's User-Agent (with the contact from `POLLER_CONTACT`),
  15 s timeout, 16 MiB body cap; backoff after errors 1 h, then 2 h. Kept in memory only; a
  restart fetches again (weather is optional). Polled only in the polling process.
- **Rule (defaults; founders to sign off):** an hour counts when ECCC's likelihood is at least
  60 % (its "Medium" and "High"; "Low" runs to 40 %) and the wording names rain, snow or freezing
  rain (worst named wins: "rain showers or flurries" is snow, "Risk of freezing drizzle" is
  freezing). Each forecast hour covers [hour, hour + 1 h). The walk to the stop
  ([leave_at, departure]) and the campus walk (the last `to.walkMin` minutes before door
  arrival) each take the worst kind among the hours they overlap and get
  ceil(walk × 10 % rain / 25 % snow / 50 % freezing) extra minutes: a 4 min walk gets +1 in rain
  or snow, +2 in freezing rain; a 10 min walk +1, +3, +5. Assumptions, no user data yet:
  walking slows modestly in rain (and people wait to put on gear), more in snow and slush, and
  much more on ice; percentages scale with the walk so long walks get more. Tune from feedback
  taps.
- **Where it applies:** in the live monitor, not daily planning. From when monitoring starts
  (60 min before leave) until the first alert, the buffer follows the latest forecast; once an
  alert has gone out it is stored in the commute's monitor state (`told.weather`) and fixed for
  the rest of that commute, including after a bus switch, "I missed it" and a restart. A forecast
  that changes between polls therefore never moves a leave time the student was told (§5.4: no
  churn). A fresh trip position replaces the walk to the stop as before (position.ts), so the
  home part of the buffer then gives way to the measured walk (never shorter than the walk told).
  The stored plan never carries the buffer.
- **Degraded:** no forecast, one issued more than 18 h ago (the overnight gap between ECCC
  issues plus one missed issue), hours it does not cover, or a page that fails to parse mean no
  buffer. Never blocks or delays planning or alerts. Logged at warn (poll failures, and once
  when the forecast stops being usable), counts and ages only. `/v1/health/feeds` does not report
  weather: it pages a person, and weather is optional.
- **What the student sees:** the heads-up ends "· +2 min walking for snow" (lock-screen safe; the
  one alert that first gives the leave time); Today and the trip screen say "Leave time includes
  about 2 min more walking for snow" while the monitor is running. `GET /v1/today` gains an
  optional `weather: { precip, extra_min }` per outbound commute.
- **Not done:** "prefer less walking in bad weather" when choosing the bus. The bus is chosen at
  03:00 and the monitor only switches when one breaks; preferring a shorter walk needs the
  forecast in daily planning and a re-plan when it changes. Trips home and the last-bus warning
  get no buffer. No on/off setting (a new stored setting needs founder approval).

**2026-12-08: CLAUDE.md split; always-loaded docs kept lean (founder request).** CLAUDE.md
(1,208 lines) and docs/PROGRESS.md (282 lines) load into every request. The detailed spec moved
to `docs/SPEC.md` with the same section numbers (renamed with `git mv`, so its history follows),
which is not imported; references like "CLAUDE.md §5.5" across the code and docs now mean that
section of SPEC.md, as CLAUDE.md says, so the ~280 existing references were left as they are.
The founder's request named the file `docs/buildplan.md`; it is `docs/SPEC.md` instead because
`docs/BUILD_PLAN.md` (the milestones) already exists and two near-identical names would be
confused. CLAUDE.md keeps the working rules, environment, build targets, stack, layout and
commands, known failure modes, coding standards, a one-screen privacy/security summary and the
testing rules, plus a new rule: CLAUDE.md ≤ 250 lines and PROGRESS.md ≤ 150, trimmed at the end
of every session that edits them. Measurement detail moved from PROGRESS.md to
`docs/measurements.md`. Sizes: CLAUDE.md 1,208 → 225 lines, PROGRESS.md 282 → 99.

**2026-12-08: Next class from here (founder decisions).** The founder: "the app should know from
my location whether I am at class or whether I decided to skip and am at home or somewhere else,
and based on the time, tell me what bus to take to make it to the next class, instead of just
assuming I made it." Two founder decisions: (1) build the "while using" version first, plus a
button: no background location, no new push (there is no push for a later class of a block;
none was added); (2) location may be checked in a window before every class, not only around
the first commute of a block, on the promise that coordinates stay on the phone, the server gets
only nearby stop IDs with walking minutes worked out on the phone, and nothing is stored or
logged. How it works:
- **Server:** `POST /v1/schedule-items/:id/next-trip` takes `{from: 'home'}` or
  `{from: 'nearby', stops: [{stop_id, walk_minutes}]}` (1–10 stops, walks 0–20 whole minutes,
  strict: a `lat`/`lon` anywhere is a 400). 404 for another device's class, 409 `not_today`
  (calendar, skip or pause, as the planner applies them), 409 `outside_window`, 409
  `no_home_stop`, 503 `no_timetable`; its own per-device limit (6 a minute). It writes no row and
  logs no line of its own (even "asked from nearby stops" says where a student was not);
  Fastify's access log still records the path with the class id, as for every route. It is
  excluded from the "re-plan after a write" hook. Engine `packages/gtfs/src/next-trip.ts`: the
  §5.2 search from the origin stops to the class building's stops, keeping only buses the student
  can still catch (the monitor's `viable`, on the live forecast), then the §5.2 choice made on the
  forecast times: primary = latest arriving by class start − arrive buffer, backup = next other
  bus; when none arrives in time, the soonest arrival before the class ends with its minutes
  late; none: `no_route`. The walk hint is §5.2 step 6 from the boarding stop.
- **Window: from 90 min before the class starts until it starts** (`NEXT_TRIP_WINDOW_MIN`,
  shared by app and server). Long enough for the longest trips to campus (route 02 from Argyle
  Mall is about 45 min on the bus; with walks and the 10 min buffer the leave time is 60–75 min
  before class), and the same 90 min as the planner's MAX_EARLY limit; short enough that a
  9:30–10:20 class followed by 12:00 opens the 12:00 window only at 10:30.
- **App:** Today shows a "Next class" section only when the next class today (planner rules,
  with the student's skips, pause and home gap) is not the first of its block, has no commute of
  its own, and now is inside its window; never in demo mode. If location is already granted the
  phone reads one position (as "Stops near me": balanced accuracy, 10 s, last known fallback),
  never prompting. **"Already there": the §4.5 walk from the position to the class building is
  10 min or less** (the 600 m radius of a building's own stops, 600 × 1.3 ÷ 80 = 9.75): then
  nothing is shown. Otherwise the 8 nearest stops within 1 km are sent and the bus is shown
  (leave countdown, route and time, boarding stop, arrival, live or scheduled pill, backup or
  minutes late, "Or walk: N min" when the phone's own walk to the building is within 5 min of the
  bus door to door). Without location: "Not on campus? See which bus gets you to {class} at
  {time}." and the button "I'm not on campus", which plans from the home stops (or from the
  position if location is granted); after a home answer, "Plan from where I am" may ask for
  location, with the "Stops near me" privacy line. The app never says the student skipped
  anything. Refreshed every 60 s while shown. Position, stops and answers live in component state
  only (not the query cache), and nothing new is stored on the phone.
- **Privacy docs:** SPEC §2.4 "Only around trips", §9 principle 3 and "What we hold", and the
  glossary "Trip window" say this. Before any store submission the privacy policy and both store
  forms must mention it (PROGRESS "Waiting on founders").

**2026-12-09: Next class from here, all day between classes; the trip home when away (founder
decisions).** The founder, at home at 11:50 with classes later in the day: "the app says leave
at 4:37 to get home, thinking I am on campus and in my classes … it should tell me the next bus
to get to campus for my next class." The 2026-12-08 window (90 min before the class) left Today
showing only the trip home for most of the morning. Founder decisions, with the alternatives
offered: (1) **the window opens when the block's first class starts** and closes when the class
starts (not 90 min; `nextTripWindow(date, blockStartSecs, startSecs)`, shared by app and
server; the block's first class has an empty window, as it has its own commute); (2) **while
the phone finds the student away from campus** (farther than the 10 min "already there" walk
from every building in `data/campus/buildings.json`), **or after "I'm not on campus", Today
hides the trip home** (chosen over moving it under "Later today"); it comes back when the
student is on campus; (3) **the trip home is skipped only once every class of its block has
started**, when Today is open, location is already granted and a fresh position (no last-known
fallback: it may predate leaving) is away from campus. Chosen over holding it at any report
(a student who goes in later without opening the app would lose the alert) and over a button.
The skip is the existing `POST /v1/plans/:id/skip`, so the server stores nothing new and cannot
tell it from a tap on Skip; the position is not sent. Today then says "You're away from campus,
so Bustle won't send your trip home today." Like any skipped trip home it has no undo
(PROGRESS known issues). Earlier position checks (e.g. at 11:50) never affect pushes:
the 4:37 trip home is still sent if the student never goes in and never opens the app after
the last class starts. SPEC §2.4, §7.2, §9 principle 3 and "What we hold", and the glossary are
updated; the privacy policy and both store forms must say this before any store submission.

**2026-12-09: The Map tab shows the next trip, its route all day, and how far the bus is
(founder decisions).** The founder: "On the map mode, it should show you the route that you will
be taking on the bus. It should also show you where the bus is relative to you." The map showed
the route and bus only for a trip to campus, only from 20 min before leaving until arrival.
Decisions: (1) **one trip at a time, the one taken next**, as Today's top card: the "next class"
bus when Today offers one, else the next commute's bus (to campus or the next bus home; the trip
home stays hidden while the student is away, as on Today); (2) **the route shows whenever there
is such a trip; the live bus from 20 min before leaving until arrival** (polled every 30 s only
then); (3) **the map fits the student, the bus and the boarding stop** (without a live bus: the
route and the student), refitting only when a bus appears, the position arrives or the trip
changes, and **one line says how far the bus is**: "Bus is 1.4 km from you · 3 stops from your
stop" (straight line; stops only while the bus is on the student's trip). The phone's position
is used on the phone only. The trip home and the next-class bus have no single stored planned
bus, so the phone names its bus to the new `POST /v1/trips/vehicle` (public LTC ids in the body;
the server writes and logs nothing). Multi-leg trips show their first leg only, as before.

**2026-12-16: Apple and Google enrolment as an organisation (founder decision, H2, Q2).** The
company, not a founder personally, enrols in the Apple Developer Program and Google Play
Console. The stores show the company as seller, and Play's 14-day closed test for new personal
accounts does not apply. Needs a registered legal entity, a D-U-N-S number and a website on the
company's domain. The bundle ID (H3) is still open; the recommendation (company domain
reversed) is in `PROGRESS.md`. iOS builds wait on this enrolment.

**2026-12-23: Launch gaps (founder approval).** The founder approved closing the gaps found in a
review of the code: new-term prompt, app icon and splash, store build setup, feedback on the
leave-now notification, credits and store text, the mid-commute timetable change, a secret scan
before commits, and two additions, detour-aware planning (Q34) and Sentry crash reporting. The
founder also dropped the 2026-12-25 live capture: it falls in the winter break, when nobody has
class. The §5.6 holiday case therefore has no live-data replay; holidays stay covered by the
timetable tests.

**2026-12-23: Crash reporting (Sentry).** Release builds only, and only once `SENTRY_DSN` is set.
Reports are rebuilt from an allowlist (error, stack, app version, OS, phone model) with ids,
addresses, tokens and coordinates cut from messages; breadcrumbs, sessions, traces, logs,
screenshots and replays are off. Native crash reports bypass the JavaScript scrubber, so they rely
on the SDK options (no default personal data, no breadcrumbs), and they carry Sentry's own random
install id. Version 8.28.1 is the line Expo SDK 58 names. Founders open the account and pick the
data region, which is permanent (SERVICES "Being set up").

**2026-12-23: App icon (default, founders to confirm).** A white bus front whose windscreen is a
clock, on the brand purple, with SVG sources in `design/icon/`. It uses no LTC or Western mark. A
new design needs a new build.

**2026-12-23: New-term prompt.** Alerts stopped silently when a term's classes ended. From 14 days
before to 14 days after a term's first class day (Toronto dates), Today asks a student with no
class in that term to import the new timetable; exams and custom trips don't count. One local
notification says the same two days before at 11:00 Toronto, on the updates channel. It is set for
the first term the student lacks whose reminder time is ahead, so importing one term also arranges
the reminder for the next. It is kept under one identifier, never prompts for permission, is not
scheduled in the demo, and is cancelled by "Delete my data". The calendar comes from
`GET /v1/campus/:id`, or the bundled copy when offline or newer. The app stores nothing new. Open
for founders: wording, and whether summer should prompt.

**2026-12-23: Feedback buttons on the leave-now alert.** "Bus was full" and "Bus never came" join
"I missed it"; Android shows at most three buttons, and these are the answers known at the stop. A
tap opens the trip at once and sends the answer through `POST /v1/feedback`. The plan is marked
answered only when the server accepts, so after a failure Today's card still asks. Demo alerts are
marked, and their feedback buttons do nothing outside the demo; a real alert's do nothing in it.

**2026-12-23: Credits and full buses.** About credits OpenStreetMap, linking its copyright page,
and "Data Source: Environment and Climate Change Canada", linking the End-use Licence at its new
address (`https://eccc-msc.github.io/open-data/en/licence/`; the address recorded on 2026-12-08 is
gone). Onboarding's alerts step says Bustle can't tell when a bus is full and one may drive past
(SPEC §14). Founders review the wording.

**2026-12-23: Planning avoids stops LTC is skipping; Q34.** Planning, nightly
and on change, first uses the day's timetable without boarding or alighting
where a fresh Trip Updates feed (120 s rule) marks that trip's stop SKIPPED,
or the trip CANCELED, on that service date. If nothing is left the ordinary
plan stands, so the commute is still monitored; with no fresh feed planning
is unchanged. Service alerts are not used: in the committed fixtures the
stops named by NO_SERVICE alerts were skipped by 1222 trips and served by
106, by DETOUR alerts 603 and 358, and the DUNDWEL2 closure alert was still
active when buses served the stop again on 2026-12-02. A capture at 03:32 on
2026-12-23 showed the feed live, already listing the day's 893 changed trips
with 1547 skipped stops (docs/measurements.md; fixture
ltc/2026-12-23-night). 03:00 itself has not been observed.

**2026-12-23: Feed swap during a commute.** When a new static version comes
into force, commutes the monitor has started on are moved to its trip_ids
instead of falling back to the timetable: each stored leg must match exactly
one trip with the same route, service date, stops and scheduled departure
and arrival. The plan, the bus the student was told, the bus being confirmed
and a pending intent move together under the monitor's optimistic lock, and
feed_version_id follows, so the swap itself sends nothing. If any leg has no
match or several, the commute is left as it was and runs on the timetable,
labelled. Trips home already announced are moved too, for the last-bus
warning.

**2026-12-23: Full-bus reports and exam mode dropped; what comes next (founder decision).** The
founder said to forget P2-2 (full-bus reports and warnings, F11) and P2-3 (exam mode, F13): build
neither unless a founder asks again. Exams typed in by hand still work as they do today, and the
"Bus was full" answer to "Was this alert right?" stays. Next are the remaining small launch items
and reliability stats (P2-1), which may start before launch. The founder tried the combined app
on the phone and said it looks good; that is taken as approval of the icon and the new wording.

**2026-12-24: Reliability figures, the rule and the design (P2-1; founder approved the rule).** Show
how often a bus runs over 5 minutes late on weekdays only, by route, direction, stop and hour, from
at least 20 past trips on at least 10 days, in rough words. The rest below is Claude's design, tested
on real data (docs/measurements.md, "Bus observations" and "Wording and earlier-bus rule"); not built.
- **Table** `stop_reliability`, no user data, rebuilt nightly at 04:30 (and at startup when empty)
  from the last 42 days of `rt_observations`. Not per request: a full count took 8-21 s in production.
  Key: route, direction, stop, service-day hour (`scheduled_departure_secs / 3600`, may be 24 or
  more). Holds only groups that meet the minimum: `late_share`, `weekdays`, `p80_late_min`.
- **Direction** comes from the static `trips` row (`feed_version_id` + `trip_id`): LTC's live feed never
  sends it. 87 of 2,855 route-stop pairs are served in both directions.
- **Days left out,** when counting and when showing: Saturdays, Sundays, and dates where LTC's
  `calendar_dates` removes a service (`exception_type` 2: 2026-12-25, 12-26, 12-31, 2027-01-01). The
  academic calendar does not list those. Cancelled and skipped trips have no lateness and are not counted.
- **Smoothing:** `(late + 10 x overall share) / (n + 10)`; raw shares overstate the high end.
- **Words:** under 5 % "rarely", under 15 % "about 1 in 10", under 26 % "1 in 5", under 42 % "1 in 3",
  under 60 % "about half", else "more than half".
- **API:** nullable, optional fields on `GET /departures` and `GET /today` instead of SPEC §7.2's
  `GET /reliability`: no extra request, and Today keeps it offline. Edit §7.2 in the same PR.
- **Bus choice:** when, at the campus stop in that hour, at least 20 % of past buses were late enough to
  miss class start, the trip screen says so and offers the plan's existing `safe` option (SPEC §5.2
  step 5) while it can still be caught. Alerts and the primary bus do not change. Judged on the last
  bus of a transfer trip only; a missed connection is not covered.
- **Traps:** the pool's `query_timeout` is 5 s, so the nightly job must raise it for its own query and
  set `statement_timeout`; production `work_mem` is 4 MB, so avoid `count(distinct service_date)`
  (use `bit_count(bit_or(1 << day))`). Rerun `pnpm demo:generate` after changing the responses.

**2026-12-24: Reliability figures as built (P2-1).** Three details differ from the design above. The
table stores `p80_late_secs`, not minutes, taken from the late end so that exactly 20 % counts as
"at least 20 %". `often_late` on a `/today` commute carries the earlier-bus advice; it is left out
once the monitor moves the student to another bus, and the app stops offering the earlier bus when
its leave time (less any weather walking time) has passed. Cancelled and skipped buses show no past
lateness. Lateness at the campus stop is the bus's departure there, so at a timed wait it reads low.
The words in the app are Claude's and need a founder's review.

**2026-12-25: Map answers capped, IPv6 limited by /64 (security review F7, F8).** This changes
"Serving" in DECISIONS 2026-12-07 "Map": no map answer is larger than 256 kB. A request for more,
including one with no `Range`, an unreadable one or an old `If-Range`, gets 416 `range_too_large`
instead of the whole 12.7 MB file. MapLibre Native asks for one tile or directory at a time with a
closed range (its Android and iOS sources, read 2026-12-25); the largest tile in build 20261206 is
125 kB and the largest font block 138 kB. Check both again when the tiles are rebuilt. Per-IP limits
count an IPv6 /64 as one client, so people sharing a network share a limit, as they do on IPv4.

**2026-12-25: The dependency audit joins the local merge checks (security review F5).** This replaces
"`pnpm audit` is not part of the local run" in DECISIONS 2026-12-08 "Merging on local checks": every
PR now runs `pnpm audit --audit-level high`, as CI does, because two high advisories went unseen.
Those two (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr, `domutils` 3.2.2) are ignored by id in
`pnpm-workspace.yaml`. They reach us only through the CSS part of `react-native-svg`, which the app
does not import, and the fixed 4.x breaks the `css-select` 5 that uses it (tried: "adapter.isTag is
not a function"). Remove them when `react-native-svg` moves to a newer `css-select`, or before
importing `react-native-svg/css`.

**2026-12-25: Walking minutes from the phone are deleted when the trip ends (founder decision, F10).**
`told.positionWalkMin` is cleared from finished and skipped commutes every monitor tick, and nightly
from every plan still held. It is kept while the trip is on, because it stops a later poll from moving
the leave time. The leave time the student was told is kept: the feedback question on a finished trip
shows it. That time, or the log of when alerts were sent (30 days, SPEC §9), still gives a rough walk
when set against the bus time; removing that too would mean dropping alert times from the log.

**2026-12-25: The app is called Busward (founder decision).** "Bustle" is a well-known media brand. The
name changed in the app, server texts, packages (`@busward/*`), site, docs and the GitHub repo. Earlier
entries here keep the old name. Live identifiers keep it too (CLAUDE.md "The old name"): changing
them would disconnect installed apps or need a new server, Expo project or build. The label under
the phone's icon changes with the next build.

**2026-12-25: The repo is prepared to be public (founder decision).** Founder task lists, account and
service notes, the security review, store drafts and a real student's timetable (with the five tests
that spell it out) are no longer in the repo; the founders keep them privately. CI therefore no longer
tests the import against a real timetable: run those tests locally before merging changes to it.

**2026-12-25: The repo is public, and PRs need green CI again (founder decision).** GitHub Actions runs
free on public repos and passed on `main` that day, so DECISIONS 2026-12-08 "Merging on local checks" is
closed.

**2026-12-25: Campus buildings and term dates are checked (founder decision, H5 and H6).** A founder
checked all 41 rows of `buildings.json` and the 2026-27 dates; no position moved, so the generated
walks stand. `/today` now works out `campus_data` from the rows: "verified" when every class that day
is in a checked building, else "stand_in". The app's estimates note therefore appears only when a class
is in a building not on our list (possible for classes saved before the building picker), and its words
now say that. The demo class moved from "NS", a code that does not exist, to "NSC".

**2026-12-25: The live map ships at launch (founder decision).** This replaces the four-tab launch bar
(DECISIONS 2026-11-18) and the development-only gate (2026-12-07): the Map tab and "Where's my bus"
are now in release builds. Demo mode replays the bus too, because a store reviewer will open the tab:
`pnpm demo:generate` records the server's own answers from the bus positions in the same capture.
120 s after the last recorded frame the demo falls back to the answer with no live feed, so an old
position is never shown as live. The demo ignores the phone's position. Its map picture is downloaded
from our server without the device's id, so the demo text no longer says that nothing is sent.

**2026-12-25: No setting to keep course names on the phone (founder decision).** The spec's idea of
sending the server "Class" instead of the label is dropped. Lock-screen alerts still leave the course
name out unless the student turns it on.

**2026-12-25: The app is called Floki, replacing Busward the same day (founder decision).** The founders
chose it knowing that Floki is also a cryptocurrency and that three apps in the Canadian App Store use
the word, so the store name will need more words. Trademarks and Google Play are not checked. Changed:
the app, server texts, packages (`@floki/*`), site, docs and the GitHub repo. Entries above keep the
name of their day. The live identifiers that kept "bustle" still do (CLAUDE.md "The old names"). The
label under the phone's icon changes with the next build.

**2026-12-25: The website is "Pull the cord", live at floki.ca on Cloudflare (founder decision).** The
founder picked it from five designs; it replaces the map home page of #146. It uses its own fonts (Figtree,
Doto), not the app's. Hosting is Cloudflare's free static hosting, chosen because the domain's DNS is
already there. The privacy, support and data deletion pages are not published while they have a blank to
fill: `site/.assetsignore` holds them back and `public-pages.test.ts` enforces it.

**2026-12-25: The privacy policy, support and data deletion pages are finished (founder decision).** They
say Floki is run by its founders under that name (no company is registered yet), give `hello@floki.ca`,
name the founders as responsible for privacy, and leave out a mailing address. They say the app sends no
crash reports, which is true while no Sentry account exists. **Before a build ships with `SENTRY_DSN` set,
the policy and the deletion page must describe Sentry again** (region, how long reports are kept).

**2026-12-25: No crash reporter; Sentry is removed (founder decision).** This reverses 2026-12-23
"Crash reporting (Sentry)". It never ran: no account was opened and no build had a `SENTRY_DSN`. Alerts
are sent by the server, so an app crash does not stop them, and Google Play and Apple report crashes from
users who agreed to share them, without an SDK. The privacy policy's "the app does not send crash reports"
stays true, and the condition in the entry on the policy pages above no longer applies. The cost: errors
that break a screen without a crash are not reported, and store reports are harder to trace to our code.
Adding a crash reporter later needs a founder decision, a new build, and changes to SPEC §9, the policy
and both store forms.

**2026-12-25: The privacy policy was reviewed against the code (founder decision).** Claude compared every
statement with the server, the app and the live site, and with the Privacy Commissioner's guidance on
openness, consent and processing across borders, Google Play's policy rules and Apple's guideline 5.1.1.
This is not legal advice. Retention, logs, export, deletion and the location rules matched. Added:
Cloudflare and Gmail (website visits and support email), Fly.io being a United States company, what
withdrawing consent means, the walking time worked out from a position, the small notes kept on the phone,
what someone could learn from the data, and that we stay responsible for what these companies do. Change
the policy when a company is registered (its legal name and address) and when a company that handles data
is added.

**2026-12-25: The uptime monitor is our own small Cloudflare Worker (`apps/monitor`).** The founder asked
for the monitor to be set up. Outside services need a new account; Cloudflare already hosts the website, is
separate from Fly, and is free at this size. It follows the entry of 2026-12-08: `/v1/health` every minute,
`/v1/health/feeds` every 5 minutes, one email after two failures in a row and one on recovery. When the
server is down the feeds are not checked. The state is in a Durable Object, because Cloudflare's key-value
store can return an old value and would then email twice. It sees no user data. Its limit: if Cloudflare
itself is down, nobody is told.
