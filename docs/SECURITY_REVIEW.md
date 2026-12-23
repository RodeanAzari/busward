# Security review

The §10.7 gate record (CLAUDE.md): OWASP MASVS v2 for `apps/mobile` and the OWASP API Security
Top 10 (2023) for `apps/server`, applied to what this build does. Rerun and update it before
each store submission.

_First draft: 2026-12-07, against `main` at `19dc044`. Reviewer: Claude Code (a session that did
not write most of this code). Not yet reviewed by a founder._

**Status values:** **pass** (evidence seen), **fail** (a gap or defect), **n/a** (does not apply
to this build), **unverified** (needs a device build, a production check or a founder).

**Tests run for this draft:** `vitest run` on `apps/server/src/api`, `app.test.ts`,
`jobs/retention.test.ts`, `notify`, and `apps/mobile/src/{appConfig.test.ts,api,notifications,timetable}`
against a local Postgres: 42 files, 573 passed, 6 `todo` (retention rows for Phase 2 and 3
tables that do not exist yet), none skipped. CI runs the full suite on every PR.

## Findings

Defects found by this review. None is fixed in this PR.

| # | Severity | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| F1 | High | **Per-IP rate limits probably count the Fly proxy, not the client.** Fastify is built without `trustProxy`, so `request.ip` is the TCP peer. On Fly every request arrives through fly-proxy, so all clients likely share one key. Then `createDevice` (20 per 10 min) and `ip` (600 per min) are global limits: onboarding stalls when more than 20 students install in 10 minutes (first day of term), and one script can block every new install. Tests pass because `inject` sets `remoteAddress` directly. | `apps/server/src/app.ts:55-58` (no `trustProxy`), `app.ts:69`, `app.ts:77`, `app.ts:102`; `apps/server/src/api/devices.test.ts:262`, `:316` | First confirm by logging `request.ip` once on the deployed app (this review could not read Fly logs). Then key per-IP limits on Fly's `Fly-Client-IP` header (set by the proxy; fall back to `request.ip` when absent, for local runs), or set `trustProxy` to the proxy hop count. Add a test that two clients behind the same peer address with different `Fly-Client-IP` values get separate limits. |
| F2 | Low | **Unhandled errors log every field of the error.** pino's error serializer copies all enumerable fields, and a Postgres error's `detail` can hold the failing row ("Failing row contains (…)"). For `schedule_items` that would put a label or room in the logs (§10.4: never labels). zod checks run first, so the database rarely sees a bad row; the risk is small but not zero. | `apps/server/src/app.ts:92`; same pattern in workers (e.g. `apps/server/src/main.ts:54`); `pino-std-serializers` `lib/err.js` copies every key | Add a custom `err` serializer (or `redact` paths `err.detail`, `err.where`) in the logger options in `main.ts:67-70`, with a test that forces a not-null violation and checks the log. |
| F3 | Low | **No size cap on feed data read into memory.** The real-time feeds are plain HTTP (LTC offers nothing else), and their bodies are read whole with no byte limit; the static zip is capped at 100 MB compressed but unzipped with no limit on the uncompressed size. A spoofed HTTP response or a malformed zip could exhaust the memory of the one process that sends every alert. | `apps/server/src/feeds/poller.ts:91`; `packages/gtfs/src/static.ts:206`; cap on the compressed zip only: `apps/server/src/feeds/static-refresh.ts:17`, `:53-56` | Reject a real-time body over a cap (e.g. 20 MB; check `content-length`, then the bytes read). Use fflate's `filter` to refuse entries whose `originalSize` sums past a cap (e.g. 500 MB). Test both. |
| F4 | Low | **No secret scanner before commit.** §10.4 asks for one "before commit and in CI"; only CI runs gitleaks. A secret pushed to a branch is in GitHub's history before CI flags it. | `.github/workflows/ci.yml:58`; no `.pre-commit-config.yaml`, `.husky`, or `lefthook.yml` in the repo | A git `pre-commit` hook running `gitleaks protect --staged` (gitleaks is a standalone binary; a hook manager would be a new dependency, so ask first), documented in `START_HERE.md`. |

## Open items for founders (§10.4 and the release gate)

| Item | State | Needed |
|---|---|---|
| 2FA on GitHub, Expo, Firebase/Google, Apple, Play Console, Fly.io, domain registrar | Fly.io: on (`docs/SERVICES.md`). Others: unverified. Apple, Play and the domain do not exist yet (H1, H2). | Founders confirm each and tick the `SERVICES.md` checklist |
| Branch protection on `main`, CI required to merge | **fail**: none (Q31; private personal repo needs GitHub Pro). Mitigation: PRs merged only after green CI (PROGRESS.md "Merging") | Founder decision on Q31 |
| Backup restore tested | unverified: Fly Managed Postgres Developer plan, daily backup only; no restore has been tried | Restore a backup into a scratch cluster once, record the date here; move to Basic (point-in-time restore) before launch (H1) |
| Database TLS and least-privilege role | unverified: `DATABASE_URL` is a Fly secret; whether it uses TLS (or only Fly's private WireGuard network) and whether the app role can run DDL was not checked. Migrations run as the release command (`fly.toml:12`), probably with the same `DATABASE_URL`, so the app role likely has DDL rights | Check the connection string and role grants; consider a separate migration role |
| Expo enhanced push security | unverified: the server sends the token when `EXPO_ACCESS_TOKEN` is set (`apps/server/src/notify/expo-push.ts:90`) and `SERVICES.md` lists it as a Fly secret, but the Expo project setting is unticked in the `SERVICES.md` checklist | Turn it on in Expo and tick the checklist |
| Uptime monitor and alerting | **fail**: none yet (H1). Health check and auto-restart exist (`fly.toml:28-33`) | H1 |
| `security.txt`, security contact, `docs/INCIDENTS.md` | **fail**: not created; needs the domain and a contact email (H1) | §10.8 |
| Kill switches (partner content, planner proxy, crowd reports, Ride mode) | n/a: none of those features exist in this build | Build with each feature |
| Ops tooling behind 2FA with audit log | n/a: no admin routes or ops tooling exist (`apps/server/src/app.ts:98-141` registers only public and device routes) | — |

## OWASP API Security Top 10 (2023): `apps/server`

| ID | Risk | Status | Evidence | Missing |
|---|---|---|---|---|
| API1 | Broken object level authorisation | pass | `device_id` comes only from the bearer secret (`apps/server/src/api/auth.ts:33-38`, `:68`); every query is scoped by it (e.g. `apps/server/src/api/schedule-items.ts:84-90`, `:96-99`; `feedback.ts:14-18`; `missed.ts:20-24`). Matrix: `apps/server/src/api/authz-matrix.test.ts:381` "has a row for every registered route", `:394` "device A leaves device B's rows untouched", `:400` "requires a valid device secret". Another device's plan answers 404 like a missing one: `user-data.test.ts:422` | — |
| API2 | Broken authentication | pass | 256-bit random secret, returned once; only its SHA-256 stored; constant-time compare (`auth.ts:14-29`); bearer only, strict format (`auth.ts:11-12`, `:46-51`). Tests: `auth.test.ts:6`, `:28`, `:38`; `devices.test.ts:38` "stores only the hash", `:90` "rejects a real device id with another device's secret part" | Failed-auth attempts are limited only by the per-IP limit, which F1 weakens. Guessing 256 bits is not practical, so this is not a separate finding |
| API3 | Broken object property level authorisation | pass | Requests are `z.strictObject` (unknown fields rejected) with length and range limits (`packages/shared/src/api.ts:30-195`); responses go through `z.object`, which drops unlisted fields (e.g. `schedule-items.ts:50`, `:78`). Export never contains the secret or its hash: `export.test.ts:164` | — |
| API4 | Unrestricted resource consumption | **fail** (F1) | Body limit 64 kB (`app.ts:48`, `:57`; test `app.test.ts:174`); 60 schedule items per device, race-safe (`schedule-items.ts:56-69`; tests `user-data.test.ts:345`, `:360`); labels ≤ 40 chars, rooms ≤ 20 (`packages/shared/src/api.ts:157`, `:163`); 3 places (`api.ts:137-140`); query timeout 5 s (`apps/server/src/db/client.ts:13`). Rate limits per IP, per device, strict on device creation and feedback (`apps/server/src/api/rate-limit.ts:15-24`; `app.ts:77`, `:102`, `:110`, `:136`; tests `devices.test.ts:262-316`, `rate-limit.test.ts:57`) | F1: per-IP keys are likely the proxy. Limits are in memory, so a restart resets them (acceptable for one process, noted in `rate-limit.ts:1-2`) |
| API5 | Broken function level authorisation | pass | No admin or ops routes; every route other than `health`, `status` and `POST /devices` needs a device secret (`app.ts:98-141`; matrix `authz-matrix.test.ts:400`) | — |
| API6 | Unrestricted access to sensitive business flows | pass (with F1) | Device creation and feedback have strict limits (`rate-limit.ts:21`, `:23`); feedback needs a plan the device owns (`feedback.ts:14-18`); one answer per plan (`feedback.ts:19-24`). Inactive devices are purged after 180 days (`retention.test.ts:99`) | F1 makes device creation a global bottleneck. Crowd reports (Phase 2) not built |
| API7 | Server-side request forgery | pass | The server fetches only fixed URLs: LTC feeds (`apps/server/src/feeds/sources.ts:3-8`) and Expo push. No request field becomes a URL | — |
| API8 | Security misconfiguration | pass (with F2) | Standard error body, no stack or parser detail: `app.ts:60-62`, `:79-94`; `errors.ts` puts field paths, never values, in messages (`apps/server/src/api/errors.ts:13-18`); tests `app.test.ts:126`, `:138` "without the message or stack", `:155`. CORS closed: no CORS plugin, so browsers cannot read responses. HTTPS forced at the edge (`fly.toml:22`). Authorization header redacted from logs (`main.ts:69`); log test `devices.test.ts:331` "logs requests without secrets, push tokens, labels or rooms". Config errors name keys, not values (`config.ts:26-32`) | F2. Security headers for the public web pages: n/a until those pages exist (H1). CORS has no test (absence of a plugin) |
| API9 | Improper inventory management | pass | One version, `/v1`; the matrix test fails if a route exists without a row (`authz-matrix.test.ts:381`). Routes match CLAUDE.md §7.2 | — |
| API10 | Unsafe consumption of APIs | pass (with F3) | Expo responses parsed with zod (`expo-push.ts:126`, `:150`); outbound timeouts: Expo 10 s (`expo-push.ts:13`, `:97`), LTC real-time 15 s (`poller.ts:10`, `:84`), static zip 120 s (`static-refresh.ts:15`, `:49`); static feed validated before load, old version kept on failure (`apps/server/src/main.ts:158-161`). Real-time feeds are HTTP only (LTC offers no HTTPS, CLAUDE.md §4.1): accepted risk, data integrity relies on LTC's network path | F3 |

## OWASP MASVS v2: `apps/mobile`

### MASVS-STORAGE

| Control | Status | Evidence | Missing |
|---|---|---|---|
| STORAGE-1: sensitive data stored securely | pass | Device secret only in `expo-secure-store`, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` (`apps/mobile/src/api/secure-secret-store.ts:9-18`); the two other keystore values hold no personal data (`src/notifications/alerts-off-storage.ts`, `src/today/feedback-storage.ts`). No AsyncStorage. Query cache and imported timetable are in memory only (`src/timetable/import-store.ts:13`). The one file written is an empty install marker (`src/api/file-install-marker.ts:7`) | On-device check that the keychain item is not restored on a new iPhone (needs an iOS build, H3) |
| STORAGE-2: prevent leakage | pass | Android `allowBackup: false` (`apps/mobile/app.config.ts:51`; test `appConfig.test.ts:29`). Nothing personal persisted on iOS outside the keychain (`THIS_DEVICE_ONLY`), so no iCloud backup exclusion is needed today. `console.warn` only under `__DEV__` and only error names (`src/app/_layout.tsx:34`, `src/app/index.tsx:28`, `src/notifications/useNotificationResponses.ts:25`). Lock-screen text has no course name (`apps/server/src/engine/return-text.ts:2`; alert text built from routes, stops and times in `apps/server/src/engine/alert-text.ts`) | If an offline cache of today's plan is added (§8 "works offline"), it must be excluded from iCloud backup |

### MASVS-CRYPTO

| Control | Status | Evidence | Missing |
|---|---|---|---|
| CRYPTO-1: strong cryptography | n/a | The app does no cryptography of its own; transport is TLS; the keystore is the platform's | — |
| CRYPTO-2: key management | pass | The only key-like value is the device secret, generated server-side with `randomBytes(32)` (`apps/server/src/api/auth.ts:18-22`) and stored in the keystore | — |

### MASVS-AUTH

| Control | Status | Evidence | Missing |
|---|---|---|---|
| AUTH-1: secure auth protocols | pass | Bearer secret per device (see API2); client sends it only as `Authorization`, never logs it (`src/api/http.ts:35-36`, `:70-71`); one re-register on 401 (`src/api/client.ts`) | — |
| AUTH-2: local authentication | n/a | No local authentication; no account | — |
| AUTH-3: step-up for sensitive operations | n/a | "Delete my data" is the only destructive action and is the device's own data (§9) | — |

### MASVS-NETWORK

| Control | Status | Evidence | Missing |
|---|---|---|---|
| NETWORK-1: secure traffic | pass | Build refuses a non-HTTPS API URL (`app.config.ts:22-32`; test `appConfig.test.ts:116`); client refuses one at run time (`src/api/http.ts:14-23`); `usesCleartextTraffic: false` (`app.config.ts:72`); ATS left on (`app.config.ts:47`; test `appConfig.test.ts:25`); the app never calls LTC | Confirm on a release build that the merged Android manifest has no cleartext exception |
| NETWORK-2: identity pinning | n/a | Not required for v1 (CLAUDE.md §10.2) | — |

### MASVS-PLATFORM

| Control | Status | Evidence | Missing |
|---|---|---|---|
| PLATFORM-1: IPC and deep links | pass | Notification actions: only the known action with a UUID `plan_id` is acted on, once per notification (`src/notifications/missed-action.ts:21-28`, `:44-61`; tests `missed-action.test.ts:108` "does nothing for an invalid response", `:89`). Deep links (`bustle://`): `trip/[id]`, `missed/[id]`, `class/[id]` only look the id up in data already fetched; nothing is sent on open (`src/app/trip/[id].tsx:28-29`, `src/app/missed/[id].tsx:25-26`, `src/app/class/[id].tsx:20-24`); IDs are URL-encoded before any API call (`src/api/http.ts:26-28`) | No test opens the deep links; on-device check |
| PLATFORM-2: WebViews | pass | No WebView dependency (`apps/mobile/package.json`); links open in the system browser (`src/app/about.tsx:67`) | — |
| PLATFORM-3: UI | pass | Permissions asked at the moment of use (onboarding step "Turn on alerts"); unused Android permissions blocked (`app.config.ts:59-63`; test `appConfig.test.ts:37`) | `VIBRATE` still declared until a device build shows alerts vibrate without it (PROGRESS.md) |

### MASVS-CODE

| Control | Status | Evidence | Missing |
|---|---|---|---|
| CODE-1: up-to-date platform | unverified | Expo SDK 58 / RN 0.88 | Confirm on the first store build: Android target API 36, 16 KB page size, Xcode 26 / iOS 26 SDK (§12.0) |
| CODE-2: update mechanism | n/a | No `expo-updates` (no OTA updates) in `apps/mobile/package.json` | Revisit if EAS Update is added (§10.2) |
| CODE-3: no known-vulnerable components | pass | `pnpm audit --audit-level high` in CI (`.github/workflows/ci.yml:45-46`); Dependabot weekly (`.github/dependabot.yml`); versions pinned | 3 moderate advisories in dev-only tools (PROGRESS.md) |
| CODE-4: untrusted input validated | pass | Every API response parsed with zod (`src/api/http.ts:102`, `:124`). Timetable file: 15 MB cap checked on reported and actual size (`src/timetable/read.ts:14`, `:36-43`; tests `read.test.ts:50`, `:57`, `:62`), PDF ≤ 10 pages (`src/timetable/pdf/document.ts:23-26`; test `document.test.ts:53`), parsed on the device, never uploaded (only confirmed items are saved), the iOS copy deleted after reading (`src/timetable/pick-file.ts:31-38`; test `read.test.ts:38`) | — |

### MASVS-RESILIENCE

| Control | Status | Evidence | Missing |
|---|---|---|---|
| RESILIENCE-1 to 4 (integrity, anti-tamper, anti-static and anti-dynamic analysis) | n/a | Not required for this app (CLAUDE.md §10.2) | — |
| Release builds without dev tools (§10.2) | unverified | Dev gallery folds away when `__DEV__` is false (`src/app/dev-gallery.tsx:8-16`); demo data reachable only through the documented "See a demo" entry | `expo-dev-client` is a dependency; confirm a release (not development) build has no dev menu or launcher. No production build profile exists yet in `apps/mobile/eas.json` |

### MASVS-PRIVACY

| Control | Status | Evidence | Missing |
|---|---|---|---|
| PRIVACY-1: minimise access to data | pass | No account, name, email or location; home stop, not address; no analytics or ad SDKs (`apps/mobile/package.json`) | — |
| PRIVACY-2: prevent identification | pass | Random device ID; push token moved off any other device (`apps/server/src/api/devices.ts:31-38`, test `devices.test.ts:140`); feedback unlinked after 30 days (`retention.test.ts:185`) | — |
| PRIVACY-3: transparency | **fail** | — | Privacy policy, deletion page and store privacy answers do not exist yet (H1; §12.0) |
| PRIVACY-4: user control | pass | Delete my data: `DELETE /v1/devices/me` cascades (`apps/server/src/api/devices.ts:42-46`; tests `devices.test.ts:187`, `:200`), clears the keystore (`src/api/client.ts:225-242`). Export: `GET /v1/devices/me/export` (`export.test.ts:100`, `:175`). Retention job: `retention.test.ts:99-216` | Maestro flow for delete (§8) not yet written |

## Not covered by this draft

- No dynamic testing (no proxy interception of a release build, no fuzzing of the API).
- No iOS build exists (H3), so every iOS item rests on configuration, not a device.
- Phase 2 and 3 items (planner proxy, partner content, share links, Ride mode location) are
  n/a until built; §10.7 requires a separate review before each ships.
