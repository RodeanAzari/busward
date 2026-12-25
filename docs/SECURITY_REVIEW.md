# Security review

The gate record required by `docs/SPEC.md` §10.7: OWASP MASVS v2 for `apps/mobile` and the OWASP
API Security Top 10 (2023) for `apps/server`, applied to what this build does. Rerun and update it
before each store submission.

_Last run: 2026-12-24, against `main` at `ca0032a`. First run: 2026-12-07, at `19dc044`. Reviewer:
Claude Code (a session that did not write this code). Not yet reviewed by a founder._

**Status values:** **pass** (evidence seen), **fail** (a gap or defect), **n/a** (does not apply
to this build), **unverified** (needs a device build, a production check or a founder).

**Result:** F1 to F4 from the first run are fixed. This run found eight new problems (F5 to F12:
four medium, four low), none of which lets one device read or change another's data, and one
suspected problem (S1). The dependency audit gate failed that day (F5).

**Since then (2026-12-25):** F5 to F12 are fixed; see their rows.

## Gates run (§10.7)

| Gate | Result |
|---|---|
| Authorisation matrix | **pass**: 55 tests; every registered route has a row |
| Deletion, export, retention, privacy-page time limits | **pass**, on a local Postgres (not a production-like copy) |
| Security-related suites (server API, feeds, jobs, notifier, feed swap; app API, notifications, timetable, crash, location, map, config) | **pass**: 80 files, 1,031 passed, 5 `todo` (retention rows for tables not built, and a proposed purge of past skips), none skipped |
| Secret scan (gitleaks 8.30.1) | **pass**: 250 commits and the working tree, no leaks |
| Dependency audit, `pnpm audit --audit-level high` | **fail**: 2 high, 11 moderate, 1 low (F5) |
| Restore from backup | **not run**: needs the Fly account |
| MASVS on a release build, crash report contents, Fly settings and logs | **not run**: no release build or Sentry account exists, and this review did not touch production |

## Findings from the first run

| # | Was | Status | Evidence |
|---|---|---|---|
| F1 | High: per-IP limits counted the Fly proxy | **Fixed** in #79 (`42682bd`) | Limits key on `Fly-Client-IP` when `TRUST_FLY_CLIENT_IP` is on (`apps/server/src/api/client-ip.ts:14-19`, `app.ts:95`, `fly.toml:21`); anything but one valid address falls back to the peer. `client-ip.test.ts:44-72`. That Fly overwrites a client's own header was checked against debug.fly.dev (DECISIONS 2026-12-07), not on our app. IPv6 leaves a gap: F8 |
| F2 | Low: every error field was logged | **Fixed** in #79 (`0767ea6`) | The logger keeps a fixed list of error fields without Postgres's `detail`, `where` or `internalQuery` (`apps/server/src/log.ts:12-40`); the API and all workers share it (`main.ts:134`). `log.test.ts:65`, `:104` force real violations. Known remainder: Postgres "invalid input syntax" messages quote the input; zod runs first |
| F3 | Low: no size cap on feed data | **Fixed** in #80 (`45a324b`) | Real-time and weather bodies 16 MB (`apps/server/src/feeds/poller.ts:17`, `:110`); static zip 100 MB, counted while reading (`static-refresh.ts:18`, `:60`); 128 MB unzipped, shapes 32 MB (`packages/gtfs/src/static.ts:217`, `:232`, `:313`). `read-capped.test.ts:25-66`, `static.test.ts:284-304`, `:389` |
| F4 | Low: no secret scan before commit | **Fixed** in #114 (`87c4606`) | `.githooks/pre-commit` runs gitleaks on staged changes and refuses the commit if gitleaks is missing; `pnpm i` turns it on (`package.json`, `prepare`). Tried in a throwaway repo: a staged fake token was refused, a clean commit passed |

## New findings

F5 to F12 are confirmed: F5 by running the audit, the others by a
throwaway test that showed the behaviour described.

| # | Severity | Finding and what could happen | Evidence | Proposed fix |
|---|---|---|---|---|
| F5 | Medium | **Fixed 2026-12-25** (the audit is one of the local merge checks; the two advisories are ignored by id in `pnpm-workspace.yaml`, with the reason; a new high advisory still fails). **The dependency audit fails, and there is no sign it has been run lately.** GitHub Actions has been blocked since 2026-12-08, and the local checks that replace it (CLAUDE.md "Merging") leave the audit out; no PR merged since then records a run. Two high advisories published 2026-12-22 (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr, in `domutils` 3.2.2) went unseen. These two do not reach users: `domutils` comes in through the CSS part of `react-native-svg`, which the app does not import. The next one may, and CI will fail as soon as billing is fixed | `.github/workflows/ci.yml:45-46`; path `react-native-svg > css-select > domutils`; only `src/css/` in `react-native-svg` imports `css-select`, and its main entry does not import `src/css/` | Add `pnpm audit --audit-level high` to the local merge checks. For the two advisories, either override `domutils` to 4.1.2 (it is ESM only, so check that the app still bundles) or ignore the two GHSA ids with the reason written down |
| F6 | Medium | **Fixed 2026-12-25** (each row is read on its own and logged by plan id; a loader that fails does not stop the others or the position deletion; `monitor-loop.test.ts`). **One unreadable plan row stops every student's alerts.** The monitor parses all due commutes in one `map`, outside the per-commute `try`. If one stored plan fails its schema, the whole tick throws, every 30 s, until that row is more than a day old. Positions are not deleted either (F9). In the test, one bad row meant 0 pushes instead of 1 for another student. No way for a user to cause this was found; a deploy that tightens the stored schema is the likely trigger | `apps/server/src/engine/monitor-store.ts:268`, `:418`; `last-bus-loop.ts:76-80`; `monitor-loop.ts:222-226`, before the `try` blocks and the deletion at `:277` | Parse each row on its own; log the plan id, count an error and go on. Run `deleteEndedPositions` even when loading fails. Test with one corrupt row beside a good one |
| F7 | Medium | **Fixed 2026-12-25** (an answer over 256 kB is refused with 416; `map.test.ts`). One address can still draw up to about 0.8 GB a minute, against 38 GB before. **Map limits count requests, not bytes.** A request for the tile file without a `Range`, or with `bytes=0-`, gets all of it (12.7 MB in the build recorded in DECISIONS). The limit of 3,000 requests a minute therefore allows about 38 GB a minute to one address, with no device secret. One script could run up the bandwidth bill and slow the only machine, which also sends the alerts | `apps/server/src/api/map.ts:79-93`; `rate-limit.ts:24`; `app.ts:108-111`. In the test all 3,000 requests returned the whole file | Refuse tile requests without a `Range` and cap the size of one range (check what MapLibre asks for first), or add a per-IP byte budget. Longer term, serve the files from a CDN or object store |
| F8 | Medium | **Fixed 2026-12-25** (IPv6 clients key on their /64; `client-ip.test.ts`). The app does have a public IPv6 address, so it applied. **Per-IP limits treat every IPv6 address as a new client.** One home or phone connection usually holds a /64, so a script can change address for each request. That defeats the strict limit on creating devices (20 per 10 min): fake devices with full schedules would load the nightly planning and the monitor. It also adds one in-memory entry per address. **Not checked:** whether the Fly app has a public IPv6 address; if it has none, this does not apply | `apps/server/src/api/client-ip.ts:18`; `rate-limit.ts:28`, `:73`. In the test, 100 creation requests from one /64 were never limited; from one IPv4 address, 80 of 100 were | Key IPv6 clients on their /64 prefix, with a test |
| F9 | Low | **Fixed 2026-12-25** (the monitor also deletes any position over 24 h old, every 30 s, even when the ended-trip rule fails; `monitor-loop.test.ts`). **The 24 h limit on positions can reach almost 48 h.** The monitor normally deletes a position within 30 s of the trip ending. If it cannot (F6), only the nightly job is left, and at 04:00 a position from 08:30 is 19.5 h old, so it stays until the next night, at 43.5 h. SPEC §9 and §10.5 say 24 h. The draft privacy policy does say limits can run a day over | `apps/server/src/jobs/retention.ts:89-90`; `main.ts:313-316`; `site/privacy.html:101`, `:107-108` | Also delete positions received over 24 h ago in the monitor's 30 s deletion, independent of loading commutes |
| F10 | Low | **Fixed 2026-12-25** (founder decision: delete). The walking minutes are cleared within 30 s of the trip ending or being skipped, and nightly from every plan still held (`position.test.ts`, `retention.test.ts`). The leave time the student was told stays for "Was this alert right?", and the log of when alerts were sent stays 30 days, as the policy says; with the bus time, either still gives a rough walk. **A trace of the student's location outlives the trip.** When an alert was based on a position, the walking minutes from the phone to the stop are saved in the commute's monitor state and kept 30 days with the plan. With the stop, that says roughly how far away the student was. No coordinates are kept, but neither SPEC §9 nor the draft policy mentions it | `packages/gtfs/src/position.ts:250`; `apps/server/src/engine/monitor-store.ts:83`. In the test the finished trip still held `positionWalkMin: 17` after its position was deleted | Clear `positionWalkMin` when the trip ends, or have the founders accept it and add it to §9 and the policy |
| F11 | Low | **Fixed 2026-12-25** ((a) Expo's answers are capped at 1 MB; (b) the poller refuses redirects: none of the three LTC real-time feeds or the weather feed sent one that day. The static zip still follows them: it is HTTPS, so no one on the path can add one, and refusing would stop timetable updates if LTC moved the file. `expo-push.test.ts`, `poller.test.ts`). **Two gaps in outbound calls.** (a) Expo's answers are read with no byte cap, though CLAUDE.md asks for one on every outbound call; the test read 64 MB in full. (b) Feed downloads follow redirects. The real-time feeds are plain HTTP, so someone on the network path could redirect the server to an address inside Fly's private network. It would be a blind GET: the answer is never shown to anyone | `apps/server/src/notify/expo-push.ts:108`; `feeds/poller.ts:101-104`, `static-refresh.ts:55-58` (no `redirect` option) | (a) Use `readBodyCapped` with about 1 MB. (b) Set `redirect: 'error'` once a capture confirms LTC does not redirect |
| F12 | Low | **Fixed 2026-12-25** (`crash.test.ts`). **The crash scrubber misses one push token format.** The API accepts `ExpoPushToken[…]` and `ExponentPushToken[…]`; the scrubber removes only the second. No code that puts a token in an error message was found, so this is a gap in the safety net, not a leak | `apps/mobile/src/crash/scrub.ts:16`; `packages/shared/src/api.ts:79` | Match `Expo(nent)?PushToken`, with a test case |

**Suspected, not confirmed**

| # | Concern | Why it is not confirmed | To settle it |
|---|---|---|---|
| S1 | **Native crash reports skip the scrubber.** `beforeSend` sees JavaScript errors only (`apps/mobile/src/crash/options.ts:21-25` says so). A crash in native code goes out as Sentry's own SDK builds it. The breadcrumb trail is off there too, but the report may hold device details or an exception message that the policy's list ("the error, the place in our code, the app version, model and system version") does not cover | What the native SDKs send depends on a release build and a Sentry project; neither exists | FOUNDER_TODO step 7 already plans a deliberate crash in the first release build. Make it two, one JavaScript and one native, and compare each report with the policy before publishing it |

## Open items for founders (§10.4 and the release gate)

| Item | State | Needed |
|---|---|---|
| 2FA on GitHub, Expo, Firebase/Google, Apple, Play Console, Fly.io, domain registrar | Fly.io: on (`docs/SERVICES.md`). Others: unverified. Apple, Play and the domain do not exist yet (H1, H2) | Founders confirm each and tick the `SERVICES.md` checklist |
| Branch protection on `main`, CI required to merge | **fail**: none (Q31), and CI has not run since 2026-12-08 (billing). PRs are merged on local checks, which leave out the audit (F5) | Fix billing; decide Q31 |
| Expo enhanced push security | **fail**: `EXPO_ACCESS_TOKEN` is not set in production (`docs/SERVICES.md`, seen 2026-12-24), so anyone who learns a push token can send that phone an alert. The server is ready for it (`apps/server/src/notify/expo-push.ts:90`) | FOUNDER_TODO step 3, in the order given there |
| Privacy policy, deletion and support pages | **fail**: drafted in `site/`, not published, blanks left in the policy (`site/privacy.html:19-280`) | FOUNDER_TODO steps 1 and 6 |
| Sign-off on live location | **open**: trip positions go to the server in every build, release included. DECISIONS 2026-12-07 requires founder sign-off on the policy and store forms before any submission; §10.7 asks the same before Ride mode ships | Founders sign off after reading F9 and F10 |
| Kill switch for position uploads (§10.8) | **fail**: the first slice of Ride mode is live, and turning it off takes a code change and a deploy (no flag in `apps/server/src/config.ts`) | A config flag that makes the route answer 409, which the app already treats as "stop sending" |
| Other kill switches (partner content, planner proxy, crowd reports) | n/a: not built | Build with each feature |
| Backup restore tested | unverified: Developer plan, daily backups going back 3 days (`docs/SERVICES.md`); no restore tried | Move to Basic before launch, restore once into a scratch cluster, record the date here |
| Database TLS and least-privilege role | unverified. Migrations run as the release command (`fly.toml:12`), probably with the app's own `DATABASE_URL`, so the app role can likely change tables | Check the connection string and role grants; consider a separate migration role |
| Uptime monitor and alerting | **fail**: none yet. The server side is ready: `GET /v1/health` and `/v1/health/feeds` | FOUNDER_TODO step 4 |
| `security.txt`, security contact, `docs/INCIDENTS.md` | **fail**: not created; needs the domain and a contact email | §10.8 |
| "Keep course names on the phone" setting (§9) | **open**: in the spec, not in the app | FOUNDER_TODO step 6: build or drop |

## OWASP API Security Top 10 (2023): `apps/server`

| ID | Risk | Status | Evidence | Missing |
|---|---|---|---|---|
| API1 | Broken object level authorisation | pass | `device_id` comes only from the bearer secret (`apps/server/src/api/auth.ts:34-38`, `:68`) and every query on user data is scoped by it, new routes included (`position.ts:45`, `next-trip.ts:68`, `vehicle.ts:55`, `export.ts:36-104`). `POST /v1/trips/vehicle` reads no user rows. Matrix: `authz-matrix.test.ts:458` (a row for every route), `:471` (device B's rows untouched), `:477` (valid secret required). Another device's plan or class answers 404 like a missing one | — |
| API2 | Broken authentication | pass | 256-bit random secret, returned once; only its SHA-256 stored; constant-time compare (`auth.ts:14-29`). Tests: `auth.test.ts:6-38`; `devices.test.ts:38`, `:90` | — |
| API3 | Broken object property level authorisation | pass | Requests are strict objects with length and range limits (`packages/shared/src/api.ts`). The next-trip and trip-vehicle routes refuse coordinates (`next-trip.test.ts:272`, `trip-vehicle.test.ts:292`). Responses drop unlisted fields. Export never holds the secret or its hash and covers every table with a device id (`export.test.ts:183`, `:194`) | A label holding a NUL character gets a 500 instead of a 400. The label is not logged; harmless, worth a schema rule |
| API4 | Unrestricted resource consumption | pass (F7, F8 fixed 2026-12-25) | Body limit 64 kB (`app.ts:73`; `app.test.ts:234`); 60 schedule items per device; query timeout 5 s (`db/client.ts:13`). Limits per IP and per device, with their own for creation, feedback, positions, next-trip, trip-vehicle and the map (`rate-limit.ts:15-47`; `app.ts:106-188`) | F7, F8. Limits are in memory, so a restart resets them (accepted for one process) |
| API5 | Broken function level authorisation | pass | No admin routes. Public: `health`, `health/feeds`, `status`, `POST /devices` and the two map routes; everything else needs a secret (`app.ts:132-193`) | — |
| API6 | Unrestricted access to sensitive business flows | pass | Creation and feedback have strict limits; feedback needs a plan the device owns (`feedback.ts:14-18`). A position is taken only for the device's own active outbound commute, inside its trip window and at most 2 min old (`position.ts:32-60`), and affects only that commute | F8 |
| API7 | Server-side request forgery | pass (with F11) | Only fixed URLs are fetched: LTC, ECCC weather and Expo. No request field becomes a URL | F11 (b) |
| API8 | Security misconfiguration | pass | Standard error body with no stack or parser detail (`app.ts:113-128`; `app.test.ts:186-215`); field paths, never values, in messages (`errors.ts:18-23`). Map files: fixed names, a font allowlist and a strict pattern, so no path traversal (`map.ts:46`, `:127`; `map.test.ts:55`, `:194`). No CORS plugin. HTTPS forced (`fly.toml:27`); container not root (`Dockerfile`). Logs hold no secrets, tokens, labels, rooms or coordinates (`devices.test.ts:337`, `position.test.ts:357`, `next-trip.test.ts:314`, `trip-vehicle.test.ts:314`) | `GET /v1/departures?stop_id=` puts a stop, often the home stop, in the request log, without a device id. SPEC §7.2 defines the route and the draft policy says so. Security headers for the public pages: when they are hosted |
| API9 | Improper inventory management | pass | One version, `/v1`; the matrix fails if a route has no row. Routes match SPEC §7.2 | `docs/SERVICES.md` says the map is not on Fly; PROGRESS.md and `fly.toml:23` say it is |
| API10 | Unsafe consumption of APIs | pass (with F11) | Every outbound call has a timeout: LTC and weather 15 s, static zip 120 s, Expo 10 s. Weather and Expo answers go through zod; a bad forecast means no weather buffer (`feeds/weather.ts:36-81`). A bad static feed is archived, not loaded. A feed swap rewrites trip ids only, under the row lock, and one failure leaves the rest (`engine/carry-over.ts:170-181`, `:211-223`). Real-time feeds are HTTP only: accepted, LTC offers nothing else | F11 |

## OWASP MASVS v2: `apps/mobile`

### MASVS-STORAGE

| Control | Status | Evidence | Missing |
|---|---|---|---|
| STORAGE-1: sensitive data stored securely | pass | Device secret only in `expo-secure-store`, this device only (`apps/mobile/src/api/secure-secret-store.ts:9-18`). The other keystore values hold no location or schedule: alerts-off flag, answered plan ids, the location choice (`src/location/storage.ts`). No AsyncStorage. Positions stay in memory, never in the query cache (`src/location/sender.ts`, `src/api/position.ts`) | On-device check that the keychain item is not restored on a new iPhone (needs an iOS build) |
| STORAGE-2: prevent leakage | pass | Android `allowBackup: false` (`app.config.ts:141`; `appConfig.test.ts:108`). `console.warn` only under `__DEV__` and only error names. Lock-screen text has no course name. Crash reports are rebuilt from an allowlist, and none are sent from development builds (`src/crash/scrub.ts`, `options.ts:16`; `crash.test.ts`) | F12, S1. A label inside an error message would not be recognised; no code that does this was found. If the Map tab ships, check where MapLibre caches tiles, and iCloud backup of them |

### MASVS-CRYPTO

| Control | Status | Evidence | Missing |
|---|---|---|---|
| CRYPTO-1: strong cryptography | n/a | The app does no cryptography of its own | — |
| CRYPTO-2: key management | pass | The only key-like value is the device secret, made on the server (`apps/server/src/api/auth.ts:18-22`). The Sentry DSN in the bundle can only send; the upload token is never in the config (`appConfig.test.ts:276`) | — |

### MASVS-AUTH

| Control | Status | Evidence | Missing |
|---|---|---|---|
| AUTH-1: secure auth protocols | pass | Bearer secret per device, sent only as `Authorization` (`src/api/http.ts:71`); one re-register on 401 (`src/api/client.ts`). MapLibre's tile requests carry no secret | — |
| AUTH-2: local authentication | n/a | No account | — |
| AUTH-3: step-up for sensitive operations | n/a | "Delete my data" is the only destructive action and is the device's own data | — |

### MASVS-NETWORK

| Control | Status | Evidence | Missing |
|---|---|---|---|
| NETWORK-1: secure traffic | pass | The build and the client both refuse a non-HTTPS API URL (`app.config.ts:21-32`, `src/api/http.ts:18`), as does the map style (`src/map/style.ts:18`); `usesCleartextTraffic: false` (`app.config.ts:175`); ATS left on (`appConfig.test.ts:104`). The map loads only from our server; the DSN must be HTTPS (`app.config.ts:42`) | Confirm on a release build that the merged Android manifest has no cleartext exception |
| NETWORK-2: identity pinning | n/a | Not required for v1 (§10.2) | — |

### MASVS-PLATFORM

| Control | Status | Evidence | Missing |
|---|---|---|---|
| PLATFORM-1: IPC and deep links | pass | Notification taps act only on a known action with a UUID plan id, once each (`src/notifications/missed-action.ts:33-37`, `feedback-action.ts:36-44`; `missed-action.test.ts:109`, `feedback-action.test.ts:122`). Deep links to a trip, class or missed screen look the id up in data already fetched; nothing is sent on open | No test opens the deep links; on-device check |
| PLATFORM-2: WebViews | pass | No WebView dependency; links open in the system browser (`src/app/about.tsx:53`) | — |
| PLATFORM-3: UI and permissions | pass | Location is "While using" only: background location and the location service are blocked (`app.config.ts:95-105`, `:156-162`; `appConfig.test.ts:130`). The system prompt follows a tap. A grant for "Stops near me" does not turn on sending (`src/location/consent.ts`, `consent.test.ts`). Sending stops when the app leaves the foreground, the window closes or the switch is off (`src/location/TripLocation.tsx`) | `VIBRATE` still declared until a device build shows alerts vibrate without it |

### MASVS-CODE

| Control | Status | Evidence | Missing |
|---|---|---|---|
| CODE-1: up-to-date platform | unverified | Expo SDK 58 / RN 0.88 | Confirm on the first store build: Android target API, 16 KB page size, iOS SDK (§12.0) |
| CODE-2: update mechanism | n/a | No `expo-updates` | Revisit if EAS Update is added (§10.2) |
| CODE-3: no known-vulnerable components | **fail** (F5) | 2 high, 11 moderate, 1 low. The production server install has none: every production path is under `apps/mobile`. New since the first run: `@sentry/react-native`, `expo-location`, `@maplibre/maplibre-react-native`, all pinned and founder-approved in DECISIONS | F5 |
| CODE-4: untrusted input validated | pass | API responses parsed with zod (`src/api/http.ts:102`). Timetable file: 15 MB and 10 page caps, parsed on the device, never uploaded (`src/timetable/read.ts`, `pdf/document.ts`; unchanged since the first run) | — |

### MASVS-RESILIENCE

| Control | Status | Evidence | Missing |
|---|---|---|---|
| RESILIENCE-1 to 4 | n/a | Not required for this app (§10.2) | — |
| Release builds without dev tools (§10.2) | unverified | The production profile has no dev client (`eas.json`; `appConfig.test.ts:150`). The dev gallery, Map tab and "Where's my bus" are left out when `__DEV__` is false (`src/app/dev-gallery.tsx:8`, `(tabs)/map.tsx:9`, `bus/[id].tsx:8`) | Confirm on the first release build |

### MASVS-PRIVACY

| Control | Status | Evidence | Missing |
|---|---|---|---|
| PRIVACY-1: minimise access to data | pass | No account, name or email; home stop, not address; no analytics or ad SDKs; Sentry's sessions, traces, breadcrumbs and screenshots are off (`src/crash/options.ts`). Only the latest position per trip is kept. "Next class from here" sends stop ids and walking minutes, which are neither stored nor logged | F10 |
| PRIVACY-2: prevent identification | pass | Random device ID; push token moved off any other device (`devices.test.ts:140`); feedback unlinked after 30 days (`retention.test.ts:185`) | — |
| PRIVACY-3: transparency | **fail** | Drafts in `site/` match the code on what is stored, how long (`public-pages.test.ts`), location, logs and recipients, except F10 and possibly S1 | Fill the blanks and publish; store privacy answers |
| PRIVACY-4: user control | pass | "Delete my data" cascades on the server (`devices.test.ts:187`, `:200`) and clears the secret, the location choice, stored answers and the term reminder on the phone (`src/api/instance.ts:64-81`). Export includes positions (`export.ts:102`). Every period in the §9 table for data we hold has a nightly rule (`jobs/retention.ts:23-35`) | F9. Maestro flow for delete (§8) not written |

## Not covered

- No dynamic testing: no proxy on a release build, no fuzzing, no requests to the production server.
- Fly settings, secrets, log retention and database roles were not read.
- No iOS build exists, so every iOS item rests on configuration.
- Planner proxy, partner content, share links and background Ride mode are not built; §10.7
  requires a review before each ships.
