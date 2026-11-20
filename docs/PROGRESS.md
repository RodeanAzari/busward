# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-11-20_

## Current state

- **Milestone:** M0, part 1 done. PR #1 (`chore/m0-scaffold`) is open with CI green and
  needs a founder to review and merge it.
- **Built:**
  - monorepo layout and strict TypeScript
  - Fastify server with `GET /v1/health` and `GET /v1/status`
  - Drizzle setup with Postgres in docker-compose
  - CI: typecheck, lint, test, `pnpm audit` (high+), gitleaks
- **Not yet run:** anything that needs Postgres (migrations, `/status` against a real database).

## Environment notes (WSL2)

- Use the Linux Node in `~/.local/node` (Node 26.13.1, pnpm 12.17.0), never the Windows Node
  under `/mnt/c`. Until it is on PATH in `~/.bashrc`, prefix commands with
  `export PATH="$HOME/.local/node/bin:$PATH"`.
- Docker and Postgres need a computer restart before they work. Then: `pnpm db:up`, copy
  `.env.example` to `.env`, `pnpm db:migrate`.

## Waiting on founders

| # | Need | Blocks |
|---|---|---|
| — | Add the Node PATH line to `~/.bashrc`; restart the computer for Docker | Database work |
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

1. **M1: feed inspection** (approved, not blocked). Fetch the four LTC feeds and answer the
   nine §4.1 VERIFY questions. Record the answers in `DECISIONS.md` and edit CLAUDE.md.
2. After the restart: verify Postgres, migrations and `/status` against a real database.
3. Once H3 is answered: the Expo skeleton with push registration (M0 part 2).
4. Once H1 is answered: deploy, HTTPS health check, uptime monitor.
