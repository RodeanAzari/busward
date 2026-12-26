# CLAUDE.md — Floki

A zero-touch commute alarm for Western University students in London, Ontario. The student
imports their class schedule once and picks a home bus stop; from then on the app pushes "leave
at 8:41 for the 8:49 Route 2" before each trip to campus, adjusted by London Transit (LTC) live
data. No daily interaction is needed.

This file holds only what every session needs. **The full spec is `docs/SPEC.md`** (not loaded
automatically). A reference like "CLAUDE.md §5.5" in code or docs means §5.5 of `docs/SPEC.md`
(same numbers). Read the spec sections your task touches before writing code.

**Read in this order:** this file → `docs/PROGRESS.md` (state and next steps) →
`docs/BUILD_PLAN.md` (milestones and done-checks) → the `docs/SPEC.md` sections you need →
`docs/DESIGN.md` and `design/` (looks) → `docs/FOUNDER_TODO.md` and
`docs/OPEN_QUESTIONS.md` (blocked on a human).

## Spec map (`docs/SPEC.md`)

| § | Contents |
|---|---|
| 2 | Product: positioning, user, core flow, features F1–F15 by phase, coffee stops, partners/ads, trip planner |
| 4 | Data sources: LTC feeds and polling rules, GTFS traps, storage, feed logger, campus data |
| 5 | Core engine: inputs, daily planning, live monitoring, notification rules, degraded modes, engine tests |
| 6 | Schedule import |
| 7 | Server: processes, API table, user tables |
| 9 | Privacy standards and the "What we hold" table |
| 10 | Security standards (MASVS / API Top 10 applied), verification gates |
| 11 | Legal and branding (independence disclaimer) |
| 12 | Store submission: release gate, Apple, Google, per-phase store answers |
| 13–16 | Build plan summary, known risks, glossary, design reference |

## Working rules

- **The founders own all product, privacy and store decisions.** You build; they decide. If a
  founder says something that conflicts with the docs, the founder wins; record it in
  `docs/DECISIONS.md` (dated, one paragraph) and edit the spec.
- **Build in phase order** (`docs/BUILD_PLAN.md`). Don't build a later-phase feature because a
  screen exists for it. Later phases must never delay or degrade the zero-touch alerts.
- **Ask before you:** add a paid service; add a dependency over ~50 kB or with native code;
  collect any new data field (including a new stored setting); change anything in spec §9
  (privacy) or §10 (security); change store listing text; delete data or migrations; register
  anything with Apple or Google (the bundle ID `dev.rodeanazari.bustle` is interim).
- **Never:** ask for Western credentials or scrape behind Western's login; commit secrets or
  `.env*`; invent the shape of LTC data (capture real fixtures instead); use LTC or Western
  logos; add analytics, ad-network or tracking SDKs; touch the frozen `RodeanAzari/bustle`
  repo (work only in `RodeanAzari/floki`).
- **Parallel work:** keep 2–3 sessions building. The lead hands independent parts to agents in
  git worktrees (one branch each, touching different files), reviews and merges their PRs.
  Give each agent its own test database (`bustle_<name>_test`).
- **Done** means typecheck, lint and tests pass; new logic has tests; no new warnings; the PR
  describes the change in plain language. Small PRs, one concern each, Conventional Commits.
- **Merging:** the lead merges PRs it reviewed once CI is green (`gh pr merge --merge`, no `--admin`). CI
  does not have the private tests, so run those locally when a PR touches the timetable import.
- **Docs to keep current:** `docs/PROGRESS.md` at the end of every session (rewrite, don't
  append); `docs/DECISIONS.md` and `docs/OPEN_QUESTIONS.md` as things are decided;
  `docs/SERVICES.md` in the same PR that adds or changes an outside service.
- **Keep always-loaded docs lean.** CLAUDE.md ≤ 250 lines and docs/PROGRESS.md ≤ 150 lines.
  Trim them at the end of every session that edits them, and at once if either is over. Keep
  only what a future session would get wrong without being told (current state, open work,
  rules, traps that cost real time). Cut finished-work narratives, dated history, reasons the
  code, tests, commits or reports already record, and duplicates of other docs. Move what must
  be kept but isn't needed every turn (the spec, append-only measurement tables, long
  verification detail) to files that aren't imported, such as `docs/SPEC.md` and
  `docs/measurements.md`, and leave a one-line pointer.

## Hardware and environment (WSL2 on Windows)

- Docker runs from WSL (restart WSL if it stops responding). `pnpm db:up` starts Postgres on
  port 5433; tests use `TEST_DATABASE_URL`. Copy `.env.example` to `.env` (git-ignored; a
  worktree needs its own copy).
- **The founder's phone loads JavaScript from Metro on this machine** (`npx expo start
  --dev-client --tunnel` in `apps/mobile`, `BUSTLE_API_URL=https://bustle-api.fly.dev`). Metro
  serves the main checkout `/home/rodea/Bustle`: keep it detached at `origin/main`; do all
  branch work in worktrees. Stop Metro only through its task, never `pkill expo`. A restart
  can change the tunnel URL, which the founder must type into the dev client.
- A **native change** (new module, permission, config plugin) needs a new EAS development build
  installed on the phone before main serves code that uses it: build from the branch, merge,
  then move the main checkout. No preview builds unless the founders ask.
- The machine runs several agents at once; heavy test runs can time out (see failure modes).

## Private files

The repo is public, history and PRs included. These stay on the founders' machines, git-ignored, with a copy in
`~/busward-private/`: `docs/` PROGRESS, FOUNDER_TODO, OPEN_QUESTIONS, SERVICES, SECURITY_REVIEW,
STORE_LISTING and REVIEW_NOTES; the real timetable in `data/fixtures/timetables/` and the five tests
that spell it out. **Copy them into every worktree** (`cp -rn ~/busward-private/. .`), or the import
tests silently do not run. After editing one, copy it back. Never commit one, and keep founder
business, personal details and open security gaps out of commits, PRs and public docs.

## The old names

The product was "Bustle", then "Busward" for part of 2026-12-25. These live identifiers keep "bustle",
because changing them breaks the installed app, the server or local setups: Fly app `bustle-api` and
database `bustle-db`, Expo project `@bustle/bustle`, bundle ID, URL scheme, on-phone storage keys
(`bustle.*`), `BUSTLE_API_URL`, and the local database user. Don't "fix" them; the bundle ID and scheme
change with founder item H3. The founders' private folder is still `~/busward-private/`.

## Build targets

| Target | How |
|---|---|
| Android development build | EAS (`@bustle/bustle`), installed on a founder's phone |
| iOS | Waits on Apple enrolment and a confirmed bundle ID (founder items H2, H3) |
| Server | Fly.io app `bustle-api` (Toronto) + Managed Postgres `bustle-db`. Deploy by hand: `~/.fly/bin/flyctl deploy --app bustle-api --ha=false --remote-only`; migrations run as the release command. **Run `pnpm map:tiles` first in the checkout you deploy from** (git-ignored `data/map/`), or the Docker build fails |
| Website | `site/` to Cloudflare (`floki.ca`, `wrangler.jsonc`). Deploy by hand: `npx wrangler@4 deploy` (needs `npx wrangler@4 login` once). Pages with a `<mark>` blank stay in `site/.assetsignore` |
| Uptime monitor | `apps/monitor` to Cloudflare, emails the founder when the server or a feed is down. Deploy by hand from that folder: `npx wrangler@4 deploy` |

## Stack (change only with founder approval)

TypeScript `strict` everywhere; pnpm workspaces. Mobile: Expo SDK 58 / React Native 0.88, Expo
Router, EAS Build; `expo-notifications`, `expo-secure-store`, `expo-document-picker`,
`expo-location`, MapLibre (`@maplibre/maplibre-react-native`, OSM tiles we host), TanStack
Query, Zustand, zod. Server: Node LTS, Fastify, zod, pino; PostgreSQL with Drizzle ORM and
drizzle-kit migrations; pg-boss (no Redis). Transit: `gtfs-realtime-bindings` and our own loader
in `packages/gtfs`. Push: Expo Push Service over `fetch` (no SDK). Weather: ECCC open data
(MSC GeoMet JSON), fetched by the server. Tests: Vitest; Maestro planned for 2–3 mobile flows.
Check the current Expo/React Native docs before using an API; training knowledge goes stale.

## Repo layout and commands

```
apps/mobile      Expo app            apps/server   Fastify API + workers (poller, planner, monitor, notifier)
packages/shared  zod schemas, API types, time utilities
packages/gtfs    GTFS loader, trip search, RT merge, monitor logic (pure, heavily tested)
packages/campus  buildings, building→stop mapping, academic calendar
data/fixtures    real captured zips, RT snapshots, timetables (never hand-written)
data/campus      buildings.json, building-stop-walks.json, academic-calendar.json
site/            the public website: home, how it works, support, privacy, data deletion (static HTML)
design/          26 reference screens (HTML + PNG)      docs/   plans, decisions, spec
```

```
pnpm i                                     install
pnpm typecheck && pnpm lint && pnpm test   before every commit (lint = eslint + prettier --check)
pnpm dev:server / pnpm dev:mobile          local server / Expo Go (demo mode only)
pnpm db:up / db:generate / db:migrate      Postgres and Drizzle migrations
pnpm gtfs:refresh                          download + load LTC static feed
pnpm rt:capture / fixtures:trim / rt:replay <dir>   capture live feed, cut fixtures, replay
pnpm demo:generate                         regenerate apps/mobile/src/demo/demo-data.json (commit it)
pnpm campus:walks / map:tiles              Valhalla walk times / map tiles and fonts
```

## Known failure modes (traps that cost real time)

**LTC feeds** (details and evidence: spec §4.1, DECISIONS)
- Real-time is `http://` only (`https://` resets). Header timestamp advances every 30 s; poll
  every 30 s, one poller for the whole system, conditional GETs, descriptive User-Agent,
  exponential backoff (max 5 min). A header older than 120 s is stale.
- Live `trip_id`s match only the static zip in force; LTC publishes the next zip weeks early at
  the same URL and renumbers every `trip_id`. Archive every zip; pick the version per service
  date from `feed_info`; never drop the version covering today; re-plan when it changes.
- At a timed wait, an untracked trip's departure is given as the static *arrival*: always read
  live departures through `expectedDeparture` (`packages/gtfs/src/live.ts`).
- `SKIPPED` stops, `CANCELED` trips, `ADDED` trips sent twice (first entity wins), and
  out-of-spec `direction_id` all occur. Alerts' open-ended end is `32503698000`.
- Vehicle Positions give the *calendar* date as `start_date` after midnight; Trip Updates give
  the service date. Match vehicles on trip_id plus the Trip Updates date.

**GTFS and time** (spec §4.2)
- All transit math in America/Toronto. A service day is not a calendar day: times exceed
  24:00:00, so store stop times as seconds after "noon minus 12 h" on the service date (DST
  safe). Static times are space-padded (`" 6:04:00"`).
- Service = `calendar.txt` rule ± `calendar_dates.txt`. A trip serves a pair only if origin
  `stop_sequence` < destination's. Respect `pickup_type` / `drop_off_type`. Never merge
  per-direction stop IDs. Match real-time to static on `trip_id` + `start_date`.

**Engine invariants** (spec §5)
- Notifications are idempotent: insert `(plan_id, kind, sequence)` into `notification_log`
  before sending; a duplicate insert means don't send. State transitions are the only place
  pushes are sent; all durable state is in Postgres so a restart resumes.
- Hysteresis (update only if leave_at moves ≥ 3 min or the bus changes), caps (4 per commute,
  12 per user per day), short TTL on leave-now, quiet hours, lock-screen-safe text (no course
  names unless enabled).
- Never present a scheduled time as live; label it. Without live data, keep sending
  timetable-based alerts, clearly labelled. The feed health check is `GET /v1/health/feeds`.

**Tooling**
- Under parallel load, `live-match`, `replay-*` and `pdf/document` tests can hit their
  timeouts; rerun them alone before calling a failure real. Database suites need `hookTimeout`
  60 s (set).
- `gitleaks` in a worktree: mount the repo at the same absolute path and run with `--user`, or
  it scans 0 commits.
- If `/today`, departures, alerts or alert wording change, rerun `pnpm demo:generate`; a test
  fails when the committed demo data is stale.
- Docs-only changes still need `pnpm test`: `apps/mobile/src/about/about.test.ts` reads the
  disclaimer from `docs/SPEC.md` §11 (moving it broke main once, #104).
- Dependabot PR #3 (react 19.3.1) must not be merged: Expo SDK 58 pins 19.3.0.

## Coding standards

- `strict`, `noUncheckedIndexedAccess`, no `any`, no `!` without a comment saying why. Parse,
  don't cast: every external input (HTTP, feeds, files, storage) goes through zod. Named exports.
  Files under ~300 lines. No abstraction before the third use.
- Pure functions for all transit and time logic; side effects at the edges. One time library
  (Temporal, wrapped in `packages/shared` time utilities); no bare `new Date()` in engine code;
  inject a clock.
- Instants stored as UTC `timestamptz`; schedule times as local seconds-of-day + date.
- Never swallow errors: workers catch at the loop boundary, log, continue. pino logs carry IDs
  and counts only: never schedule contents, labels, tokens, secrets, addresses or coordinates.
- Migrations only via drizzle-kit; never edit an applied migration; parameterised queries.
  Every user-owned table has `device_id` with `ON DELETE CASCADE`; a test proves deleting a
  device leaves zero rows.
- API: zod-validate every request and response, reject unknown fields, error shape
  `{ error: { code, message } }`, no user data in URLs or query strings, additive changes only
  within `/v1`. Every query scoped by the authenticated `device_id`; extend the authorisation
  matrix test with every new route. Rate limits per IP and per device.
- Mobile: works offline for today's last-known plan; accessibility is a launch requirement
  (screen-reader labels, font scaling, contrast ≥ 4.5:1, targets ≥ 44 pt, no colour-only
  meaning, reduced motion); theme tokens and shared components from `docs/DESIGN.md`, never
  per-screen colours or sizes; all strings in the strings file; no hardcoded route numbers,
  stop IDs or building codes; ask for each permission at the moment of use, after explaining.
- Dependencies: prefer Expo first-party modules, pin versions, nothing that phones home.

## Privacy and security in one screen (full rules: spec §9, §10)

- No account, name, email, student number or advertising ID. Home *stop*, not home address.
- Location: only for trips, explained before the system prompt, never for ads; the app must
  stay usable if declined. Raw positions are kept only as the spec allows (§9 table).
- No third party gets user data except the push provider and
  founder-approved maps/geocoding providers. Delete-my-data and export work in one tap.
- A new data field needs founder approval plus updates to spec §9, the privacy policy and both
  store privacy forms, in the same PR.
- Device secret only in `expo-secure-store`; the server stores a SHA-256 hash. HTTPS only.
  Provider keys stay on the server. Timeouts and size caps on every outbound call.

## Measurement and testing rules

- Fixtures are real captures (`pnpm rt:capture`, `fixtures:trim`); never hand-write protobuf
  or GTFS rows except minimal cases derived from real ones. The replay harness (`rt:replay`)
  is the main regression suite; spec §5.6 lists the required cases.
- Tests encode why behaviour matters (from the spec, the data, real examples), cover edge cases
  and failure paths, and are proven by injecting realistic bugs and reverting them. Never
  weaken a test to make it pass.
- Engine and parsers: tests first, ≥ 90 % line coverage. API: happy path, validation and auth
  per route. Mobile: unit tests for pure modules.
- Claims about LTC data quality, accuracy or timing need a measurement on real captures; record
  durable results in `docs/measurements.md`, decisions in `docs/DECISIONS.md`.
- Report what you couldn't test and why. "Tests pass" is wrong if any were skipped.

## Legal one-liners (spec §11)

We are independent: the About screen and every store listing say "Floki is not affiliated
with or endorsed by London Transit Commission or Western University", with the LTC open data
source link. No LTC or Western logos or "official". Attributions owed: LTC (encouraged),
OpenStreetMap (ODbL), Environment and Climate Change Canada (required).
