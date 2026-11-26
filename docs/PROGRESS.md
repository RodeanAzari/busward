# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-11-25_

## Current state

- **Milestone:** M6 (app foundations and onboarding) code complete; its "Done when" needs a
  device run (blocked on H3: no EAS project, so no development build or push token). M5 built;
  M1 done except the staleness ops alert; M3 done; M4 done on stand-in campus data; M9 export
  and retention built.
- **Repo (2026-11-26):** development moved to the private GitHub repo
  `RodeanAzari/bustle-v2`; its `main` holds all work to date. The old `RodeanAzari/bustle`
  repo and its PR #1 are frozen: never push or open PRs there (founder decision). New work
  branches off `main` (agent worktrees: `git checkout -b <branch> main`).
- **Parallel sessions (CLAUDE.md §1):** none running. Give each agent its own test base
  database (`bustle_<name>_test`, created in the compose Postgres; `bustle_replay_test`,
  `bustle_export_test`, `bustle_retention_test`, `bustle_monitor_test`, `bustle_mobile_test`
  exist) so runs don't drop each other's per-worker databases. Two agents appending to the end
  of DECISIONS.md always conflict; keep both entries when merging.
- **Key M1 finding:** LTC's only static zip is the *next* schedule (from 2026-11-29); no
  downloadable static feed matches today's live trip_ids. Realistic replays wait for that date.
- **Mobile (`apps/mobile`, Expo SDK 58 / RN 0.88):** placeholder bundle ID
  `dev.bustle.placeholder` in `app.config.ts` only; tokens + Inter/Sora; shared components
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

## Waiting on founders

| # | Need | Blocks |
|---|---|---|
| — | Add the Node PATH line to `~/.bashrc` | Convenience only |
| — | A project contact email for the poller's `User-Agent` (§4.1) | Poller and retention job in production |
| H1 | Hosting provider, region (Canadian preferred), domain | M0 deploy + uptime monitor |
| H2 | Who enrols with Apple and Google, as an individual or an organisation | Store accounts, Play 14-day closed test |
| H3 | Final app name and bundle ID; then an EAS project | Device builds, push tokens, M6 sign-off |
| H5 | Checked list of buildings with codes | M2 (building picker list, walk hint) |
| H6 | 2026–27 term dates, reading weeks, holidays, exam periods | M2 (class date defaults, closures) |
| Q20–Q29 | Open questions added 2026-11-25 (OPEN_QUESTIONS.md). Most urgent: Q20 (180-day inactivity deletes zero-touch users), Q24 (iOS reinstall keeps the device), Q27 (Temporal on the phone) | Launch, M6 |

## Known issues

- Planning on the full feed peaks at ~720 MB RSS (first parse after start). Size the
  container at ~1 GB (H1) or trim the parse before launch.
- Database test suites need `hookTimeout` 60 s under parallel load (set in vitest.config.ts).
- After a crash between send and save, the `state` column (read by `/today` and skips) lags
  by one tick; a skip or re-plan landing between load and send delays that alert one tick.
- Mobile: nothing run on a device. Unchecked: permission prompts, channels, keyboard cover on
  the stop search, large text, screen readers, Hermes `Intl` time zones and Temporal (Q27).
- Mobile: Expo's template declares Android `SYSTEM_ALERT_WINDOW`, `VIBRATE`,
  `READ/WRITE_EXTERNAL_STORAGE`, unused by the app; §12.0 forbids unused permissions. Block
  them (`android.blockedPermissions`) after checking a device build still works.
- Mobile: two screen-local text inputs (`class-entry/TextField.tsx`,
  `onboarding/SearchField.tsx`) and `onboarding/OnboardingScreen.tsx` belong in
  `src/components`; merge them into one shared input.
- Mobile: push token is sent only from onboarding step 4; after a 401 re-register the new
  device has no token. Refresh it at launch (M7).
- A skipped return trip has no undo yet; it is planned again if its block changes.
- `pnpm audit` reports 2 moderate advisories, both in dev-only tools. CI fails only on high
  or critical.

## Next steps

1. **Founders:** sign off the M5 defaults, the `skips` table (new data field) and the
   intent-send-save ordering; review the undesigned screens (class entry, onboarding wording,
   active-tab marker) in a development build once H3 allows one; answer Q20–Q29.
2. **Unblocked now (hand out in parallel):** (a) M7 daily screens on the existing components
   and API (Today, trip detail with "I missed it", schedule with skip/pause, stops with
   departures, settings): split by screen; (b) consolidate the text inputs into
   `src/components`; (c) push-token refresh at launch.
3. **On or after 2026-11-29:** capture a matching static + RT pair; confirm the trip_id match
   (CLAUDE.md §4.1 item 3); turn the §5.6 `it.todo` replay cases into tests; settle
   `departures.ts` vs `live.ts` live matching on one module (they differ on ADDED/DUPLICATED).
4. **Blocked on founders:** a phone receiving heads-up + leave now (H3); the monitor against
   live LTC (`POLLER_CONTACT`); M1 staleness ops alert (H1).
5. Once H1 is answered: deploy, HTTPS health check, uptime monitor; logger runs in production.
