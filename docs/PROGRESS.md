# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-11-25_

## Current state

- **Milestone:** M5 (live monitor and notifications) built; what is left is blocked (see Next
  steps). M1 done except the staleness ops alert; M3 done; M4 done on stand-in campus data.
  All work is on `feat/m1-rt-capture`, stacked on `chore/m1-feed-inspection` on PR #1
  (`chore/m0-scaffold`, needs a founder to merge). Not pushed. `main` holds only the first
  commit, so agent worktrees must `git checkout -b <branch> feat/m1-rt-capture` first.
- **Parallel sessions (CLAUDE.md §1):** none running. Merged 2026-11-25: `apps/mobile`
  scaffold (Expo SDK 58, tokens, fonts, placeholder bundle ID `dev.bustle.placeholder`),
  shared components + text-label tab bar + dev-only gallery, typed API client (device secret
  in secure-store, one re-register on 401, delete my data, on-device stop search), and the
  monitor resume fix (intent, send, save). Give each agent its own test base database
  (`bustle_<name>_test`, created in the compose Postgres) so test runs don't drop each
  other's per-worker databases.
- **Key M1 finding:** LTC's only static zip is the *next* schedule (from 2026-11-29); no
  downloadable static feed matches today's live trip_ids. Realistic replays wait for that date.
- **M5 built:** `packages/gtfs` `live.ts` (live lookup), `monitor.ts` (pure step: heads-up,
  leave now, hysteresis, re-plans, missed, caps, quiet hours, degraded labels),
  `return-alert.ts` (trip-home digest), `plan.ts alternativeFinder`. Server: `engine/
  monitor-loop.ts` + `monitor-store.ts` (30 s tick in the polling process: send, then save with
  an optimistic lock on updated_at and state), `alert-text.ts`, `return-text.ts`, `notify/`
  (Expo push over fetch, `notification_log` insert-then-send, receipts every 5 min, push token
  moves to the newest device), `POST /v1/plans/:id/missed`, skips (`skips` table, migration
  0006; `POST /v1/plans/:id/skip`, `POST|GET|DELETE /v1/skips`).
- **Also built (2026-11-25):** `pnpm rt:replay` + `engine/replay.ts` (captured snapshots
  through `step` with a fake clock; §5.6 cases needing a matching static+RT pair are
  `it.todo` until 2026-11-29); `GET /v1/devices/me/export`; nightly retention job
  (`jobs/retention.ts`, 04:00 Toronto, polling process only, so it needs `POLLER_CONTACT`).
- **Earlier milestones (built):** monorepo, CI, Fastify API with device auth, settings, places,
  schedule items, pause, feedback, stops, alerts, departures, today; static loader with
  versions and archive; RT poller + feed logger; daily static refresh 03:30 and planning 03:00;
  authorisation matrix; delete-leaves-no-rows.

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
| — | A project contact email for the poller's `User-Agent` (§4.1) | M1 poller in production |
| H1 | Hosting provider, region (Canadian preferred), domain | M0 deploy + uptime monitor |
| H2 | Who enrols with Apple and Google, as an individual or an organisation | M0 skeleton build, Play 14-day closed test |
| H3 | Final app name and bundle ID | M0 Expo skeleton |
| H5 | Checked list of buildings with codes | M2 |
| H6 | 2026–27 term dates, reading weeks, holidays, exam periods | M2 |

## Known issues

- Planning on the full feed peaks at ~720 MB RSS (first parse after start). Size the
  container at ~1 GB (H1) or trim the parse before launch.

- Database test suites need `hookTimeout` 60 s under parallel load (set in vitest.config.ts).
- After a crash between send and save, the `state` column (read by `/today` and skips) lags
  by one tick; a skip or re-plan landing between load and send delays that alert one tick.
- No device or simulator run of the mobile app yet; RN components are not rendered in tests.
- A skipped return trip has no undo yet; it is planned again if its block changes.
- `pnpm audit` reports 2 moderate advisories, both in dev-only tools (esbuild via drizzle-kit,
  and minimatch). CI fails only on high or critical.

## Next steps

1. **Founders to sign off** (recorded in DECISIONS.md 2026-11-25): the `skips` table is a new
   data field (§9 table, privacy policy); the M5 monitor, notifier, skips and return-alert
   defaults; the intent-send-save ordering (DECISIONS 2026-11-25, M5 resume).
2. **Next (M6), split across agents:** (a) onboarding flow 01–05 (welcome, home stop search +
   walk stepper, upload step falling through to manual entry, notification explainer and
   test alert; `expo-notifications` is §3-approved; create Android channels `leave-alerts`
   and `digests`); (b) manual class entry/edit + building picker (undesigned: build from
   components, show founders). Founders: Q24–Q26 (iOS reinstall marker, SVG icons, active tab).
   Founders: answer Q20 (180-day inactivity deletes zero-touch users) before launch.
3. **On or after 2026-11-29:** capture a matching static + RT pair; confirm the trip_id match
   (CLAUDE.md §4.1 item 3); turn the §5.6 cases into replay tests; settle `departures.ts` vs
   `live.ts` live matching on one module (they differ on ADDED/DUPLICATED trips).
4. **Blocked on founders:** a real phone receiving heads-up + leave now (needs H3 for the Expo
   build; the app must create Android channels `leave-alerts` and `digests` first); the
   monitor timer has not run against live LTC (needs the `POLLER_CONTACT` email); M1 staleness
   ops alert (needs an alert channel, H1).
5. Once H1 is answered: deploy, HTTPS health check, uptime monitor; logger runs in production.
