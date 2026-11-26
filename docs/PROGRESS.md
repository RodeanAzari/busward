# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-11-25_

## Current state

- **Milestone:** M5 (live monitor and notifications) in progress. M1 done except the staleness
  ops alert; M3 done (incl. `/departures`); M4 done on stand-in campus data (H5/H6 replace it).
  All work is on `feat/m1-rt-capture`, stacked on `chore/m1-feed-inspection` on PR #1
  (`chore/m0-scaffold`, needs a founder to merge). Not pushed. Repo is private on GitHub
  (`RodeanAzari/bustle`); `main` still holds only the first commit, so agent worktrees start
  from `main` and must `git checkout -b <branch> feat/m1-rt-capture` first.
- **Parallel sessions (CLAUDE.md §1):** the lead wires the monitor loop; worktree agents build
  skips (`feat/m5-skips`, migration 0006) and the return-trip alert (`feat/m5-return-alert`).
  Each agent uses its own test base database (`bustle_<name>_test`) so test runs don't drop
  each other's per-worker databases.
- **Key M1 finding:** LTC's only static zip is the *next* schedule (from 2026-11-29); no
  downloadable static feed matches today's live trip_ids. Realistic replays wait for that date.
- **M5 built so far:**
  - `packages/gtfs/src/live.ts` (live lookup per leg) and `monitor.ts` (pure step: heads-up,
    leave now, hysteresis, re-plans, missed, caps, quiet hours, degraded labels);
    `plan.ts alternativeFinder` (search again from now).
  - `apps/server/src/engine/alert-text.ts`: lock-screen text.
  - `apps/server/src/notify/`: Expo push over `fetch`, notifier (insert-then-send into
    `notification_log`, migration 0005, which also adds `commute_plans.monitor jsonb`),
    receipts every 5 min, push token moves to the newest device (Q16).
  - Not yet: the loop that runs `step` per poll and persists state, `POST /plans/:id/missed`,
    `rt:replay`, ops alert.
- **Earlier milestones (built):** monorepo, CI (typecheck, lint, test, audit, gitleaks), Fastify
  API with device auth, settings, places, schedule items, pause, feedback, stops, alerts,
  departures, today; static loader with versions and archive; RT poller + feed logger;
  daily static refresh 03:30 and planning 03:00; authorisation matrix; delete-leaves-no-rows.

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

1. **M5 monitor loop** (lead, in progress): per poll, load active outbound plans, run
   `step` with live data or `NO_LIVE` when stale, persist state + `plan`/`leave_at` in one
   transaction, then send through the notifier; restart-resume test; `POST /plans/:id/missed`.
2. Merge `feat/m5-skips` and `feat/m5-return-alert` after review; wire the return alert.
3. `pnpm rt:replay` harness; the §5.6 cases as replays once a matching static + RT pair exists
   (capture on or after 2026-11-29; also confirm the trip_id match, CLAUDE.md §4.1 item 3).
4. Cleanup (CLAUDE.md global rule 6): `departures.ts` and `live.ts` each match live data to
   static. Settle on `live.ts` once the 11-29 capture shows whether ADDED trips reuse static
   trip_ids (departures ignores ADDED/DUPLICATED; live.ts takes the first copy).
5. M1 staleness ops alert once an alert channel exists. `/status` 503 not logged (known issue).
6. Once H3 is answered: Expo skeleton with push registration (M0 part 2); the app must create
   Android channels `leave-alerts` and `digests` before the first push.
7. Once H1 is answered: deploy, HTTPS health check, uptime monitor; logger runs in production.
