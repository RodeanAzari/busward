# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-11-25_

## Current state

- **Milestone:** M1 done except the staleness ops alert; M3 done except `/departures`; M4
  done on stand-in campus data (H5/H6 replace it). M5 next. Parallel agents ran in `.claude/worktrees/` (removed).
  All work is on `feat/m1-rt-capture`, stacked on `chore/m1-feed-inspection` on PR #1
  (`chore/m0-scaffold`, needs a founder to merge). Not pushed. Repo is private on GitHub
  (`RodeanAzari/bustle`); `main` still holds only the first commit, so agent worktrees start
  from `main` and must be reset onto this branch first.
- **Key M1 finding:** LTC's only static zip is the *next* schedule (from 2026-11-29); no
  downloadable static feed matches today's live trip_ids. The logger keys on RT data alone;
  the loader must keep and archive multiple feed versions.
- **Built:**
  - monorepo layout and strict TypeScript
  - Fastify server with `GET /v1/health` and `GET /v1/status`
  - Drizzle setup with Postgres in docker-compose
  - CI: typecheck, lint, test, `pnpm audit` (high+), gitleaks
  - `pnpm rt:capture [--snapshots N] [--no-static]`: raw feeds into gitignored
    `data/captures/` (static zips by hash, RT snapshots 30 s apart with a manifest)
  - `pnpm fixtures:trim`: byte-faithful cut of captures to chosen routes (`data/fixtures/README.md`)
  - `packages/gtfs`: CSV parser that keeps each record's source text (the loader can reuse it)
- **Static loader** (`pnpm gtfs:load <zip>`): validated, one transaction, keeps multiple versions,
  picks the one in force by Toronto date. Full LTC feed (636k rows) loads in ~28 s locally.
  - M3 (built by a parallel agent, reviewed and merged): devices with bearer secrets,
    settings, places, schedule items, pause, feedback, `/v1/stops`, delete device, in-memory
    rate limits, authorisation matrix test (fails if a route has no row), delete-leaves-no-rows
    test that discovers every `device_id` column. Missing from M3: `/departures`, `/alerts`
    (need the poller's live state, Vehicle Positions/Alerts feeds).
  - M4 pure planner in `packages/gtfs` (parallel agent, reviewed and merged): `indexFeed`,
    `timetableOn` (includes yesterday's after-midnight trips), direct + one-transfer search,
    campus blocks, primary/backup/safe, return trip with last bus, walk hint, NO_ROUTE.
    ~220 ms per student-day on the full feed.
  - M4 server side: `commute_plans`, planning on every plan-input write and nightly at 03:00,
    `GET /v1/today` (times "scheduled", campus data "stand_in"), feedback ownership check.
    Stand-in campus stops in `data/campus/stand-in-stops.json`.
  - Real-time poller (Trip Updates, 30 s, conditional GET, backoff) and feed logger writing
    `rt_observations` for every stop; `/status` reports feed age. Runs only with
    `POLLER_ENABLED=true` + `POLLER_CONTACT`. Verified live for ~2 min locally.
  - Alerts: second poller loop, `GET /v1/alerts?routes=` (verified live).
  - Static refresh at startup and daily 03:30 Toronto (`jobs/daily.ts` timer), zips archived
    in Postgres `static_feed_archive`.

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

- `/status` returns 503 when the database is down, but the server log doesn't show it.
  Fix before the uptime monitor goes on.
- `pnpm audit` reports 2 moderate advisories, both in dev-only tools (esbuild via drizzle-kit,
  and minimatch). CI fails only on high or critical.

## Next steps

1. **M5: live monitor and notifications** (§5.3–§5.6): monitor loop from 60 min before
   `leave_at`, state machine, notifier (idempotent `notification_log`, hysteresis, caps, TTL,
   collapse key, quiet hours, channels, receipts), degraded modes, `POST /plans/:id/missed`,
   `POST /plans/:id/skip`, and the `rt:replay` harness. Needs a matching static + RT pair from
   2026-11-29 for realistic replay fixtures.
2. **M3 leftover:** `GET /departures?stop_id=` (static departures + live Trip Updates by
   `trip_id` + `start_date`); needs a static version in force, i.e. from 2026-11-29.
3. **M1: staleness ops alert** once an alert channel exists.
4. **On or after 2026-11-29:** capture a matching static + RT pair; confirm the trip_id match
   (CLAUDE.md §4.1 item 3 VERIFY).
5. Once H3 is answered: Expo skeleton with push registration (M0 part 2).
6. Once H1 is answered: deploy, HTTPS health check, uptime monitor; logger runs in production.
