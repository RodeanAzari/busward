# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-11-24_

## Current state

- **Milestone:** M0 part 1 done; PR #1 (`chore/m0-scaffold`) open, CI green, needs a
  founder to merge. M1 started: feed inspection done on `chore/m1-feed-inspection` (stacked
  on PR #1); answers in `DECISIONS.md` 2026-11-21 and CLAUDE.md §4.1. `pnpm rt:capture`
  and `pnpm fixtures:trim` done on `feat/m1-rt-capture` (stacked on the inspection branch;
  not pushed yet). First committed fixture set: `data/fixtures/ltc/2026-11-24` (routes 02, 13). Repo is
  private on GitHub (`RodeanAzari/bustle`); `main` still holds only the first commit.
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
- **Not yet run:** anything that needs Postgres (migrations, `/status` against a real database).

## Environment notes (WSL2)

- Use the Linux Node in `~/.local/node` (Node 26.13.1, pnpm 12.17.0), never the Windows Node
  under `/mnt/c`. Until it is on PATH in `~/.bashrc`, prefix commands with
  `export PATH="$HOME/.local/node/bin:$PATH"`.
- Docker is still not reachable from WSL (2026-11-21: "command 'docker' could not be found in
  this WSL 2 distro"). Turn on WSL integration in Docker Desktop → Settings → Resources → WSL
  integration. Then: `pnpm db:up`, copy `.env.example` to `.env`, `pnpm db:migrate`.
- LTC real-time hosts are `http://` only.

## Waiting on founders

| # | Need | Blocks |
|---|---|---|
| — | Add the Node PATH line to `~/.bashrc`; enable Docker Desktop WSL integration | Database work |
| — | A project contact email for the poller's `User-Agent` (§4.1) | M1 poller in production |
| H1 | Hosting provider, region (Canadian preferred), domain | M0 deploy + uptime monitor |
| H2 | Who enrols with Apple and Google, as an individual or an organisation | M0 skeleton build, Play 14-day closed test |
| H3 | Final app name and bundle ID | M0 Expo skeleton |
| H5 | Checked list of buildings with codes | M2 |
| H6 | 2026–27 term dates, reading weeks, holidays, exam periods | M2 |

## Known issues

- `/status` returns 503 when the database is down, but the server log doesn't show it.
  Fix before the uptime monitor goes on.
- `pnpm audit` reports 2 moderate advisories, both in dev-only tools (esbuild via drizzle-kit,
  and minimatch). CI fails only on high or critical.

## Next steps

1. **M1: GTFS static loader** with multi-version selection by service date (§4.1). Reuse
   `parseCsv` and `fflate`. Parser and service-day logic test against
   `data/fixtures/ltc/2026-11-24/static.zip`; loading needs Docker.
2. **M1: poller + logger**, keyed on route, stop_id and RT `scheduled_time`.
3. **On or after 2026-11-29:** `pnpm rt:capture` again, then `pnpm fixtures:trim` into a new
   set, for a matching static + RT pair; confirm the trip_id match (CLAUDE.md §4.1 item 3
   VERIFY).
4. Once H3 is answered: Expo skeleton with push registration (M0 part 2).
5. Once H1 is answered: deploy, HTTPS health check, uptime monitor; logger runs in production.
