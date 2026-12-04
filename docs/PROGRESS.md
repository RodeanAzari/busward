# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-12-03_

## Current state

- **Milestone:** M7 (Today, Schedule, Stops, Settings) code merged; its "Done when" still needs
  Maestro flows and a device run. M6 code complete; its "Done when" needs a device run (blocked
  on H3: EAS project exists, but no development build or push token yet). M5 built; M1 done except the
  staleness ops alert; M3 done; M4 done on stand-in campus data; M9 export, retention and demo
  mode, About and the notifications-denied state built, accessibility pass done (on-device checks wait on H3).
  M2: `data/campus/academic-calendar.json` (2026–27 + summer 2027, from the Registrar) and
  `buildings.json` (41 rows, all `verified: false`) with loaders in `packages/campus` (#48); the
  planner still uses the stand-in stops (`campus_id` "western-main" there vs "western" in the
  new files: align them when wiring buildings in). Typed classes default to the end of term (#53;
  the app bundles the calendar via `@bustle/campus/calendar`, which must not import `node:fs`).
- **Founder answers 2026-12-03** (DECISIONS): alert fixes Q32–Q39 (#50), delivered alerts count
  as activity (Q20, #45), iOS reinstall = new device (#49), tab icons with `react-native-svg`
  (#51, merged inside #52), `temporal-polyfill` loaded from `apps/mobile/index.ts` (#52), loose
  response parsing in the app (#47). **Timetable import is PDF only** (CLAUDE.md §6).
- **M8 (PDF import):** one real sample (a founder's own, at the repo root as
  `Timetable_660847.pdf`, **not committed: ask before committing it as a fixture**). Format notes
  in DECISIONS 2026-12-03: iText 2.1.0, plain positioned text in Flate streams (a small reader
  plus a pure-JS inflate such as `fflate` is enough; no PDF library), Fall/Winter grids side by
  side, times without am/pm (use the block's position on the time axis), no building or room
  (Q40).
- **Repo (2026-11-26):** development moved to the private GitHub repo
  `RodeanAzari/bustle-v2`; its `main` holds all work to date. The old `RodeanAzari/bustle`
  repo and its PR #1 are frozen: never push or open PRs there (founder decision). New work
  branches off `main` (agent worktrees: `git checkout -b <branch> main`).
- **Merging (founder decision 2026-12-01):** the lead merges PRs it has reviewed once CI is
  green (`gh pr merge` is allowed in the git-ignored `.claude/settings.local.json`). No branch
  protection exists (Q31), so check CI yourself. Stacked PRs: merge in order, then
  `gh pr update-branch` the next one and wait for its CI.
- **Parallel sessions (CLAUDE.md §1):** none running. Dependabot #2 and #4 need a rebase on `main`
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
| — | A project contact email for the poller's `User-Agent` (§4.1); a founder's Gmail is in use temporarily (SERVICES checklist) | Public launch |
| H1 | Domain (hosting chosen: Fly.io Toronto, deployed at `https://bustle-api.fly.dev` 2026-12-04, poller and static feed live); uptime monitor; Postgres Developer → Basic before launch | Uptime monitor, store URLs |
| H2 | Who enrols with Apple and Google, as an individual or an organisation | Store accounts, Play 14-day closed test |
| H3 | Interim bundle ID `dev.rodeanazari.bustle`: **ask the founder before any Apple/Google store registration or upload**. Firebase and `expo-dev-client` done (2026-12-03/04); EAS variables `GOOGLE_SERVICES_JSON` and `BUSTLE_API_URL` set. Next: founder runs the first `eas build --profile development --platform android` (keystore prompt). iOS needs Apple enrolment (H2) | Device builds, Maestro, M6 sign-off |
| H5 | Check every row of `data/campus/buildings.json` (41, unverified; judgement calls: AH, STVH, WL, CSB, Huron/King's rows) and confirm the codes match what timetables show | M2 (building picker, walk hint) |
| H4 / Q40 | More timetable PDFs; is there an export that shows building and room? Permission to commit the founder's sample as a fixture | M8 |
| — | Typed times: am/pm toggle for 6–11 (Western has 6:30 and 8:30 pm classes; the Q29 rule reads "8:30" as morning) | Class entry |
| Q31, Q34, Q1–Q14 | Remaining open questions (OPEN_QUESTIONS.md) | Various |

## Known issues

- Planning memory (#11, measured on the real 2026-11-29 zip): the smallest container that
  holds two feed versions (as around a feed switch) is 352 MB; host peaks of 500–750 MB are the
  GC using spare RAM. 512 MB is the estimated minimum for the whole server; confirm on the
  deployed container (H1).
- Database test suites need `hookTimeout` 60 s under parallel load (set in vitest.config.ts).
- After a crash between send and save, the `state` column (read by `/today` and skips) lags
  by one tick; a skip or re-plan landing between load and send delays that alert one tick.
- Mobile: nothing run on a device. Unchecked: permission prompts, channels, keyboard cover on
  the stop search, large text, screen readers, Hermes `Intl` time zones through the Temporal
  polyfill, the new `index.ts` entry, the reinstall marker on a real iOS reinstall, tab icons
  (and their 16 KB page-size check on Android).
- Q24: the old device's server rows after a reinstall stay until the 180-day purge, and the
  "alerts off" dismissed flag lives in the Keychain and survives a reinstall.
- Q37 side effect: uncapped switches still count toward the 12/day total (no reason column in
  `notification_log`), leaving fewer pushes for later commutes that day.
- `monitor.ts` is about 520 lines (guideline ~300); split it when next changed.
- Mobile: Expo's template declares Android `SYSTEM_ALERT_WINDOW`, `VIBRATE`,
  `READ/WRITE_EXTERNAL_STORAGE`, unused by the app; §12.0 forbids unused permissions. Block
  them (`android.blockedPermissions`) after checking a device build still works.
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
- A skipped return trip has no undo yet; it is planned again if its block changes.
- `pnpm audit` reports 3 moderate advisories, all in dev-only tools (esbuild via drizzle-kit,
  minimatch via @expo/fingerprint). CI fails only on high
  or critical.

## Next steps

1. **Founders:** H1, H2, H3 first (they set the launch date); then H5 building check, Q40 and
   the timetable fixture permission, the am/pm toggle, H7; sign off the M5 defaults, the `skips`
   table (new data field) and the intent-send-save ordering. Review the undesigned screens and run
   the on-device accessibility checks (`docs/ACCESSIBILITY.md`) once a development build exists.
2. **M8 PDF import** once Q40 and the fixture are settled: on-device reader for the Draft My
   Schedule PDF, preview with a per-course building picker (from `buildings.json`), online
   sections skipped with a note.
3. **Wire M2 into the engine:** buildings → candidate campus stops with walking minutes
   (`building_stops`, §4.5), term and closure rules from the real calendar in daily planning,
   and `GET /v1/campus/:id` (§7.2) so the app need not bundle the calendar.
4. **§5.6 cases still `it.todo` in `replay.test.ts`:** a holiday (record Dec 25 if the machine
   is on), DST days (2027-03-14, 2027-11-07) and a static feed swap mid-day.
5. **Blocked on founders:** Maestro flows and a phone receiving real alerts (H3); deploy,
   health check, uptime monitor, logger in production, staleness ops alert (H1); About's
   privacy and support links (H7, `aboutLinksConfig` in `apps/mobile/src/about/about.ts`).
