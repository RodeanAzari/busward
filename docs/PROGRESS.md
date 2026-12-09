# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-12-08_

## Current state

- **Milestone:** M8 (timetable import) built and confirmed on a founder's Android phone
  (2026-12-05). M7 code merged; its "Done when" still needs Maestro flows. M6 code complete; a
  founder's Android phone runs the development build against production (onboarding, typed
  classes, Today with alerts, and the test push all confirmed by the founder by 2026-12-06). M5 built; M1 done (the
  feed ops alert is `GET /v1/health/feeds` for the uptime monitor, 2026-12-08; H1); M3 done; M4 done; M9 export, retention, demo mode, About and the
  notifications-denied state built, accessibility pass done (on-device checks still to run).
- **M2 wired into the engine (2026-12-04):** each building in `data/campus/buildings.json` gets
  the feed's boarding stops within 600 m, per feed version (#64). Walk minutes come from
  `data/campus/building-stop-walks.json` (Valhalla on OpenStreetMap paths, generated offline by
  `pnpm campus:walks`, DECISIONS 2026-12-07), else ceil(m × 1.3 ÷ 80); hand corrections in
  `data/campus/building-stop-overrides.json` (empty) win over both. Regenerate the walks file
  when buildings.json changes (H5) or the server logs `staleWalks`. A code not in the
  file falls back to the stand-in stops; a known building with no stop in range is NO_ROUTE.
  `campus_id` is "western" everywhere. `GET /v1/campus/:id` (buildings + calendar, device auth,
  ETag) exists; the app still bundles both files. Daily planning drops items on no-class days, in
  reading weeks, between terms, and classes (not exams) in exam periods; a date the calendar does
  not cover is planned normally and logged at error level (#61). The file needs 2027-28 dates
  before September 2027. Both are deployed. `/today` still reports `campus_data: "stand_in"`
  until a founder verifies the buildings (H5). The walk-instead hint now gets building positions
  (#72, deployed 2026-12-06). The manual class form uses the building picker and refuses codes
  not in the buildings file (#70). Today's empty card names the calendar reason (holiday name,
  reading week, exam period, between terms) when that is why a class is not planned, computed on
  the device from the bundled calendar (#71); founders review the wording.
- **Phase 1 items 3 and 12 (2026-12-06):** leave-now notifications have an "I missed it" action
  (#74, deployed) and Today asks "Was this alert right?" after a trip (#75). Neither has been
  tried on the phone yet; founders review the card's wording. Since 2026-12-07 (#78, deployed)
  updates that replace a leave-now keep the button, and demo mode's test alert has it; once
  tried on a phone, add the button to the demo steps in `docs/REVIEW_NOTES.md`.
- **Live re-planning from position (founder decision 2026-12-07; #83 server, deployed with
  migration 0007; #82 app):** the first Ride mode slice, "While using" only: while the app is
  open in a trip window the phone sends its position (`POST /v1/plans/:id/position`); the server
  keeps only the latest per commute (`trip_positions`, deleted when the trip ends and after
  24 h), the monitor plans from the walk from it (`packages/gtfs/src/position.ts`), and `/today`
  returns `position_walk_min`. App: explainer then system prompt, Settings "Use my location on
  trips", sender in `apps/mobile/src/location/`. Installed on the founder's phone 2026-12-07; not
  yet tried on a real trip. Rules and limits: DECISIONS 2026-12-07.
- **Stops near me (#85, 2026-12-07):** the home-stop screen and the Stops tab's add flow read
  one position on the device and list the 8 nearest stops within 1 km with walking minutes; the
  position never leaves the phone. A location grant made here does not turn on trip sending
  (only the trip explanation's Allow does). Live on the phone through Metro; not yet tried.
- **Maps (founder decision 2026-12-07):** the open-source stack from `docs/MAPS_PROVIDERS.md`
  (#86): MapLibre, self-hosted OpenStreetMap tiles, Valhalla, an OSM geocoder. Paid pieces
  (Stadia, an extra Fly machine, Cloudflare R2) need a founder yes first. Campus walking times come from
  Valhalla (#88).
- **Map tab (2026-12-07, dev builds only):** `@maplibre/maplibre-react-native` 11.5.2, tiles
  and fonts from `pnpm map:tiles` (git-ignored `data/map/`, 12.7 MB + 5.4 MB) copied into the
  server image and served by `GET /v1/map/...` (public, Range requests). **Run `pnpm map:tiles`
  in the checkout you deploy from**, or the Docker build fails. Needs a development build with
  MapLibre (native module). Second slice (2026-12-08):
  during a commute's trip window the tab shows the planned bus (route line, live marker with
  its age, or "No live position") from `GET /v1/plans/:id/vehicle`; the server
  now polls Vehicle Positions; `/v1/map/*` has its own per-IP limit (3,000/min). Deployed
  2026-12-08; the founder installed the MapLibre build and confirmed the Map tab looks good; the
  planned bus not yet seen during a real trip. Rules: DECISIONS 2026-12-08. Third slice
  (2026-12-08): the bus LTC names for the trip is shown while it finishes its previous trip
  (matched by vehicle id, checked against the block), and "Where's my bus" (08, `/bus/[id]`, dev
  only) shows stops away, the departure from the student's stop and the stop list from the stop
  the bus last passed to where the student gets off (`progress.stops`, DECISIONS 2026-12-08;
  founders review the row wording). **Street path:** the route
  line follows GTFS shapes (table `shapes`, migration 0008; `trip.shape` in the vehicle answer,
  else the stop line); the server fills shapes for already-loaded versions from the archive at
  start; a bad shapes.txt only drops the shapes.
- **Last-bus warning (P2-4, 2026-12-08, not deployed):** one push "Last bus home · Still on
  campus? Route 2 at 1:08 from Natural Science (scheduled) — leave by 1:04", 15 min before the
  leave-by, when the last bus leaves 30–120 min after the day's last class; Android "Leave
  alerts" channel, iOS not time-sensitive; key `(plan, 'return', 1)`, no new setting or
  migration (`packages/gtfs/src/last-bus.ts`, `apps/server/src/engine/last-bus-*.ts`). Rules and
  the data behind them: DECISIONS 2026-12-08. Needs a deploy; the Leave alerts channel
  description in the app changed (it now names the last bus; heads-up has always gone to the
  digests channel).
- **Weather buffer (P2-5, 2026-12-08, not deployed):** ECCC open data (founder decision): the
  server polls London's city page JSON from MSC GeoMet every 30 min (`feeds/weather.ts`, memory
  only) and the monitor adds ceil(walk × 10 % rain / 25 % snow / 50 % freezing) to each walk
  whose hours have ≥ 60 % precipitation (`packages/gtfs/src/weather.ts`). Follows the forecast
  until the first alert, then fixed in `told.weather` (no churn). Heads-up ends "· +2 min walking
  for snow"; Today and the trip screen show a note; `/today` has optional `weather`. No forecast,
  older than 18 h, or unreadable: no buffer. Rules: DECISIONS 2026-12-08. The GeoMet collection
  is labelled experimental: watch for `weather poll failed` in the Fly logs after deploy.
- **Security review (2026-12-07):** first draft of `docs/SECURITY_REVIEW.md` (#77). Fixed and
  deployed the same day: per-IP rate limits now key on `Fly-Client-IP` behind Fly
  (`TRUST_FLY_CLIENT_IP` in `fly.toml`; never set it on a server not behind Fly's proxy) and
  logged errors drop row values (#79); live feed bodies capped at 16 MiB and the static zip at
  128 MiB unzipped (#80). Open: F4 (no secret scan before commit; a hook manager would be a new
  dependency, ask first) and the founder items listed in the review.
- **M8 (timetable import):** three file kinds of the "My Current Schedule" page are read on the
  device, chosen by content: the page saved on a computer (`.htm`, #62), the page printed to PDF
  on a phone (Firefox for Android sample, #67; fflate approved), and Chrome for Android's saved
  page (`.mhtml`, read by the HTML reader, #68). Screens (#65): onboarding step 2 "Add your
  timetable", `/import` from the Schedule tab, `/import/preview` (rows by term, include
  switches, "Pick building" for missing or unknown codes, nothing saved before "Save"). The
  founder imported the Chrome page on the phone successfully on 2026-12-05. Fixtures with the
  name removed: `data/fixtures/timetables/`. Not handled: the site's "Printer Friendly" PDF (no
  locations or am/pm; refused with a message), screenshots (founder decision), quoted-printable
  MHTML from desktop Chrome (no sample). Not yet tried: Chrome's own PDF and Safari.
- **Hosting (2026-12-04):** Fly.io app `bustle-api` (`https://bustle-api.fly.dev`, Toronto) with
  Managed Postgres `bustle-db` (Developer plan); deploy with
  `~/.fly/bin/flyctl deploy --app bustle-api --ha=false --remote-only` (not automatic on merge).
  Hosted Postgres needed a 10 s connect timeout and a kept-alive pool (#58).
- **Phone development setup:** EAS development build (Android, `@bustle/bustle`) installed on a
  founder's phone. It loads JavaScript from the Expo dev server on this machine
  (`BUSTLE_API_URL=https://bustle-api.fly.dev npx expo start --dev-client --tunnel` from
  `apps/mobile`), so it works only while this machine is on. **That dev server serves the main
  checkout: keep it detached at `origin/main` and do branch work in worktrees.** The tunnel can
  drop; restarting Expo may give a new tunnel URL, which the founder types into the dev client.
  Claude Code may stop the dev server when the machine is low on memory. A native change (new
  module, permission) needs a new development build installed before main serves code that uses
  it: build from the branch, merge, then move the main checkout. Current build (2026-12-07,
  with expo-location and MapLibre): `e9989f68-168c-4476-83cd-55ec3ddc876b`, installed
  2026-12-08 as an update over the old one (data kept). The standalone `preview` profile
  (#69) is for other testers, only when the founders ask. iOS waits on Apple
  enrolment and a bundle ID confirmation (H2, H3).
- **Today alerts (2026-12-04):** only alerts naming the student's routes and either no stops or
  one of their boarding, transfer or campus stops; shown as one swipeable card (#59, #60).
- **Repo (2026-11-26):** development moved to the private GitHub repo
  `RodeanAzari/bustle-v2`; its `main` holds all work to date. The old `RodeanAzari/bustle`
  repo and its PR #1 are frozen: never push or open PRs there (founder decision). New work
  branches off `main` (agent worktrees: `git checkout -b <branch> main`).
- **Merging (founder decision 2026-12-01):** the lead merges PRs it has reviewed once CI is
  green (`gh pr merge` is allowed in the git-ignored `.claude/settings.local.json`). No branch
  protection exists (Q31), so check CI yourself. Stacked PRs: merge in order, then
  `gh pr update-branch` the next one and wait for its CI.
- **Parallel sessions (CLAUDE.md §1):** none running (2026-12-06). Dependabot #2 and #4 need a rebase on `main`
  (comment `@dependabot rebase`; auto mode blocks the lead from commenting), then merge. Do
  NOT merge #3 (react 19.3.1; Expo SDK 58 pins 19.3.0). Give each agent its own test base
  database (`bustle_<name>_test`).
- **Feed (2026-11-30):** live trip_ids now match the downloadable zip (the 2026-11-29
  schedule); fixture `ltc/2026-11-30` (routes 02, 13, ten snapshots, evening) is the first
  matched set. At timed waits LTC predicts an untracked trip's departure as the timetabled
  arrival; all live departures go through `expectedDeparture` (DECISIONS 2026-11-30). One live
  matcher (`indexLive`, trip + date + sequence + stop_id) serves monitor, /today and
  /departures. §5.6 cases on real matched data: `replay-matched.test.ts` (2026-11-30),
  `replay-after-midnight.test.ts`, `replay-late-early.test.ts` (late 24 min with the backup
  overtaking; early 4 min after the heads-up) and `replay-skip-transfer.test.ts` (home stop
  skipped and transfer missed after the heads-up) and `replay-cancel-layover.test.ts`
  (cancelled before and after the heads-up, timed wait), all 2026-12-02.
- **Demo mode (founder decision 2026-12-01: on the phone only; "See a demo" on Welcome and
  Settings).** `pnpm demo:generate` records `apps/mobile/src/demo/demo-data.json` by running
  the real server, planner and monitor over fixture `ltc/2026-11-30`; a test fails CI if the
  committed file differs from a fresh run, so rerun it after server changes that alter /today,
  departures, alerts or alert wording. The app's demo client (`src/demo`) shifts the recording
  to the viewer's clock (rules in `shift.ts`); "Send test alert now" sends the recorded
  leave-now push as a local notification. Reviewer steps: `docs/REVIEW_NOTES.md` (recording
  link TODO).
- **Raw capture 2026-12-02 (this machine only, gitignored, 1.4 GB):** the whole live feed every
  30 s, 13:22–18:57 Toronto with no gaps, in `data/captures/rt/2026-12-02T18-22-03Z` …
  `T23-57-03Z` (plus 23:45–01:15 the night before). Static in force:
  `data/captures/static/22d69ea7….zip`. A heavy-delay day (route 02 up to 97 min late) with
  mid-route cancellations (13, 94, 90, 106) and a route 13 detour starting at 14:13. Cut fixtures
  from it with `pnpm fixtures:trim`. `rt:capture` now skips a failed snapshot instead of ending.
- **Mobile (`apps/mobile`, Expo SDK 58 / RN 0.88):** placeholder bundle ID
  `dev.rodeanazari.bustle` in `app.config.ts` only (interim; see H3); tokens + Inter/Sora; shared components
  (`src/components`) and a dev-only gallery (Settings, `__DEV__`); API client (`src/api`:
  device secret in secure-store, one re-register on 401, delete my data, on-device stop
  search); onboarding 01–05 (`src/onboarding`, launch routing in `app/index.tsx` from server
  state, no stored flag); manual class entry/edit (`/class/new`, `/class/[id]`,
  `src/class-entry`); `expo-notifications` with channels `leave-alerts` and `digests`. Tests
  cover pure modules only (no RN rendering).
- **Server:** `pnpm rt:replay` + `engine/replay.ts`; monitor resumes after a crash between
  send and save (intent, send, save); `GET /v1/devices/me/export`; nightly retention
  (`jobs/retention.ts`, 04:00, polling process only, so it needs `POLLER_CONTACT`). Earlier:
  device auth, settings, places, schedule items, pause, feedback, skips, stops, alerts,
  departures, today, missed; static loader, RT poller, feed logger, daily refresh and
  planning; authorisation matrix; delete-leaves-no-rows.

## Environment notes (WSL2)

- Use the Linux Node in `~/.local/node` (Node 26.13.1, pnpm 12.17.0), never the Windows Node
  under `/mnt/c`. Until it is on PATH in `~/.bashrc`, prefix commands with
  `export PATH="$HOME/.local/node/bin:$PATH"`.
- Docker works from WSL (2026-11-25, after a WSL restart). `pnpm db:up` starts Postgres on
  port 5433; the init script creates `bustle_test` only when the volume is first created.
  Copy `.env.example` to `.env`, then `pnpm db:migrate`.
- LTC real-time hosts are `http://` only.
- Phone without a development build: `pnpm dev:mobile` runs Expo Go over a tunnel (2026-12-01:
  the LAN address did not reach the phone; the tunnel did). Only demo mode works there: real
  setup needs an HTTPS server (H1 or a tunnel to `dev:server`), and server push needs a
  development build (H3). The founder saw the demo on a phone this way.

## Waiting on founders

| # | Need | Blocks |
|---|---|---|
| — | Add the Node PATH line to `~/.bashrc` | Convenience only |
| — | Fix GitHub billing (Settings → Billing and plans): Actions jobs have not started since 2026-12-08; PRs are merged on local checks meanwhile (DECISIONS 2026-12-08) | Green CI on PRs |
| — | A project contact email for the poller's `User-Agent` (§4.1); a founder's Gmail is in use temporarily (SERVICES checklist) | Public launch |
| — | Sign off the last-bus warning defaults (DECISIONS 2026-12-08): late day = last bus leaves 30–120 min after the last class; sent 15 min before leave-by; "Leave alerts" channel on Android, not time-sensitive on iOS; wording "Still on campus? …"; no off switch other than quiet hours, pause or skipping the trip home (a toggle would be a new setting) | P2-4 done |
| — | Sign off the weather buffer defaults (DECISIONS 2026-12-08 "Weather buffer"): ≥ 60 % likelihood; +10 % rain / +25 % snow / +50 % freezing rain of each walk, rounded up; fixed after the first alert; 18 h staleness; heads-up and Today wording. Optional: an on/off setting (a new stored setting) and "prefer less walking" (needs weather in daily planning) | P2-5 done |
| — | Add "Weather data source: Environment and Climate Change Canada" with the licence link to About (licence requirement; SERVICES checklist) | Next store build with P2-5 |
| H1 | Domain (hosting chosen: Fly.io Toronto, deployed at `https://bustle-api.fly.dev` 2026-12-04, poller and static feed live); uptime monitor (two checks, see SERVICES "Uptime monitor"); Postgres Developer → Basic before launch | Ops alerts (§5.5), store URLs |
| H2 | Who enrols with Apple and Google, as an individual or an organisation | Store accounts, Play 14-day closed test |
| H3 | Interim bundle ID `dev.rodeanazari.bustle`: **ask the founder before any Apple/Google store registration or upload**. Android development build done and installed (2026-12-04). iOS: founders chose to wait; needs Apple enrolment (US$99/yr; individual recommended) and a confirmed bundle ID before the first App Store Connect record | iOS builds, TestFlight |
| — | Live re-planning sends the student's position to our server (DECISIONS 2026-12-07). Before any store submission: update the privacy policy and both store privacy forms (precise location, linked to the device, app functionality) and sign them off (§2.4, §9) | Any store submission with position sending |
| H5 | Check every row of `data/campus/buildings.json` (41, unverified; judgement calls: AH, STVH, WL, CSB, Huron/King's rows) and confirm the codes match what timetables show; then rerun `pnpm campus:walks`. Walk the biggest path-vs-estimate gaps (DECISIONS 2026-12-07: Richmond St stops from NCB/VAC/MC, DSB→UNIVHOS2, SJB→Sarnia Rd, UCC→WESTELG2) and add overrides where the path is wrong | M2 (building picker, walk hint) |
| — | Show "Walking times use OpenStreetMap data © OpenStreetMap contributors" in About (ODbL attribution for the walks file, DECISIONS 2026-12-07) | Next store build |
| H4 | A phone PDF of the timetable page saved from Chrome (founder is adding one); later, samples from other students and from Safari on iPhone | M8 robustness |
| Q31, Q34, Q1–Q14 | Remaining open questions (OPEN_QUESTIONS.md) | Various |

## Known issues

- Overnight real-time feed behaviour is unknown (captures stop at 01:15 Toronto). Feed health
  treats 02:00–05:30 as quiet (`FEED_QUIET_HOURS`). After a few nights, read the Fly logs for
  `worker: feed-health` lines near those times and adjust (DECISIONS 2026-12-08).
- Planning memory (#11, measured on the real 2026-11-29 zip): the smallest container that
  holds two feed versions (as around a feed switch) is 352 MB; host peaks of 500–750 MB are the
  GC using spare RAM. 512 MB is the estimated minimum for the whole server; confirm on the
  deployed container (H1).
- Database test suites need `hookTimeout` 60 s under parallel load (set in vitest.config.ts).
- Under heavy local load (several agents testing at once) `packages/gtfs/src/live-match.test.ts`
  ("agree on every boardable visit") can pass its 5 s timeout; it passes alone and in CI.
- After a crash between send and save, the `state` column (read by `/today` and skips) lags
  by one tick; a skip or re-plan landing between load and send delays that alert one tick.
- Mobile: runs on one Android phone (2026-12-04); still unchecked: permission prompts, channels, keyboard cover on
  the stop search, large text, screen readers, Hermes `Intl` time zones through the Temporal
  polyfill, the new `index.ts` entry, the reinstall marker on a real iOS reinstall, tab icons
  (and their 16 KB page-size check on Android).
- Q24: the old device's server rows after a reinstall stay until the 180-day purge, and the
  "alerts off" dismissed flag lives in the Keychain and survives a reinstall.
- Q37 side effect: uncapped switches still count toward the 12/day total (no reason column in
  `notification_log`), leaving fewer pushes for later commutes that day.
- `monitor.ts` is about 520 lines (guideline ~300); split it when next changed.
- Mobile: `SYSTEM_ALERT_WINDOW` and `READ/WRITE_EXTERNAL_STORAGE` are blocked (2026-12-05) but
  no device build has them blocked yet; `VIBRATE` is still declared until a build shows leave
  alerts vibrate without it (§12.0).
- Trips with a bus named but not yet started are labelled live. Rechecked on 13:22–16:06 of
  2026-12-02 (about 600 such trips): as accurate as trips under way (5 min ahead: median error
  44 s, 83% within 2 min; timetable 53%). Trips with no bus named never differed from the
  timetable (8.5 M stop readings) and are shown as scheduled.
- LTC predictions lean early: at 30 min ahead buses left a median 1–2 min after the prediction.
  One not-yet-started route 13 trip (2317821) was predicted 68 min late, apparently carried over
  from the bus's previous trip, and left close to on time; a student would have missed it.
  Reliability stats should measure both.
- One-snapshot glitches now need a second poll before a re-plan (DECISIONS 2026-12-02), but a
  glitch can still move a heads-up, leave now or "moved" update (they act on one poll). Watch
  for it in the next captures before adding the same rule there.
- VehiclePositions gives the calendar date as `start_date` after midnight (Trip Updates give
  the service date). Match on trip_id plus the Trip Updates date when the map reads positions.
- Daily planning runs at 03:00 for that calendar date, so a class starting 00:00–03:00 is
  planned only after it starts (found 2026-12-02; unlikely on Western's timetable). Plan the
  next day's early items in the previous night's run if this ever matters.
- A commute already being monitored when a new feed version comes into force keeps its old
  trip_ids (re-planning never overwrites it), so it loses live data and runs on the timetable,
  labelled as such, until it ends (`feed-swap.test.ts`). A swap only happens at the 03:30
  refresh or a server start, so this needs a deploy during a commute on a switch day.
- A skipped return trip has no undo yet; it is planned again if its block changes.
- `pnpm audit` reports 3 moderate advisories, all in dev-only tools (esbuild via drizzle-kit,
  minimatch via @expo/fingerprint). CI fails only on high
  or critical.

## Next steps

1. **Preview build (only when the founders ask; they test on the development build for now):**
   check on a phone: import, push, leave alerts still vibrate (then decide on blocking `VIBRATE`).
2. **Last-bus warning and weather buffer:** deploy, then watch for a last-bus warning on a late
   evening (the founder's phone needs a class ending within about two hours of its last bus
   home); check the Fly logs for `weather: forecast in use` and watch a snowy morning's heads-up.
3. **Founders:** the open items in `docs/SECURITY_REVIEW.md` (2FA on GitHub, Expo and Firebase;
   Expo enhanced push security; a backup restore test; database TLS and role rights); H1 (domain, uptime monitor), H2, H5 building check, H7; the wording of the
   Today calendar reasons (#71), the manual form's building row (#70) and the feedback card
   (#75); try "I missed it" on a real leave-now notification (#74); sign off the M5 defaults, the `skips` table and the
   intent-send-save ordering; run the on-device accessibility checks (`docs/ACCESSIBILITY.md`).
4. **M8 robustness:** more samples when available (Chrome's PDF, Safari on iPhone, other
   students' timetables); large text on the import preview.
5. **§5.6 cases with live data still `it.todo` in `replay.test.ts`:** a holiday (record Dec 25
   if the machine is on), DST days (2027-03-14, 2027-11-07), and a swap between two real zips
   (archive LTC's next zip, due before 2027-02-07, and capture on both sides of the switch).
   Without live data these are covered: `plan-dst.test.ts`, `plan-device-holidays.test.ts`,
   `feed-swap.test.ts` (its earlier version is the real zip with trip_ids renumbered).
6. **Later:** Maestro flows; About links (H7); after a building is picked in
   the manual form, focus could move to Room (left out: unreliable while the sheet closes on iOS).
7. **Phase 2 map (P2-8):** dev-only Map tab with the planned bus (2026-12-08). Next: see the planned bus
   on the phone during a real trip, with "Where's my bus", the previous-trip bus and the street
   path. Before the planner (P2-9): ask the founders about
   hosting, the budget and the 30-address test.
