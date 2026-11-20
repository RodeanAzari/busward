# Decisions

Dated, one entry each, newest last. Add to this file whenever a founder decides something or a
**VERIFY** item in `CLAUDE.md` is resolved. "Founder decision" means a founder chose it;
"Default" means it was proposed during planning and nobody has objected yet (these are also
listed in `OPEN_QUESTIONS.md` for confirmation).

## 2026-11-13

- **Product shape (founder decision).** A phone app for Western students that takes a class
  schedule and tells the student when to leave for the bus, using London Transit open data.
  The centre of the product is alerts that arrive without opening the app.
- **No accounts (default).** A device gets a random ID and secret. No name, email or Western
  login. Reason: less personal data, simpler store review.
- **Stack (default).** Expo and React Native in TypeScript; Node and Fastify; Postgres;
  Expo push. Reason: one codebase for both stores, fast for a small team. Founders may change it.
- **Server does the watching (default).** One always-on server polls LTC and schedules pushes,
  because phones cannot poll reliably in the background.
- **Log the live feed from day one (default).** Reliability statistics need history that cannot
  be backfilled.

## 2026-11-14

- **Name: "Bustle" (founder decision, provisional).** Bustle is also an established online
  media brand; a trademark and store-name check is outstanding.
- **Schedule import (founder decision).** Students save a PDF or screenshot of their Draft My
  Schedule timetable and upload it in onboarding. Manual entry stays as the fallback. No use of
  Western's login and no scraping. (Western has no schedule API.)
- **Fifteen features, three phases (founder decision on scope; phasing is a default).** All of
  the co-founder's 14 features plus coffee and food stops are in scope. Launch covers the alert
  loop; Phase 2 adds map, planner, insights, reports, food; Phase 3 adds location-based features.
- **Coffee and food stops (founder decision).** "Want to grab a coffee?" / "a bite?" prompts
  with nearby places ranked by added time. Shown in the app by default; a push only on opt-in.
  Time estimates include the wait to order (default rule).
- **Revenue (founder decision).** Partner cafés and restaurants with paid placement, partner
  deals with promo codes, and paid banner ads. Banners only, never pop-ups.
- **Ad guardrails (default).** Everything paid is labelled; a paid place is never shown if it
  is closed or would make the student late; ads are sold directly with no ad network; ads match
  the screen and time, not the person; no alcohol, cannabis, vaping or gambling ads.
- **Visual style (founder decision).** "Grape (original)", chosen from ten styles and ten
  variations. See `docs/DESIGN.md`.

## 2026-11-16

- **Live map is a main tab (founder decision).**
- **Trip planner takes any address (founder decision).** With leave now, leave at or arrive
  by, reached from a "Where to?" bar on the home screen. Limited to LTC buses and walking (default).
- **Ride mode is automatic (founder decision).** The app asks for location for the map and
  planner; Ride mode starts by itself when it detects the student has boarded, with manual
  start and end buttons kept.
- **Two location levels (default).** Everything works at "While using". "Always" is an optional
  upgrade, shipped as a later release, because store approval for background location is not
  certain. Location is collected only inside a window around a trip, and never used for ads.
- **Deferred for now (founder decision).** Exam mode and friends features are not being
  designed yet. Exam mode stays in Phase 2 scope; friends needs its own privacy design first.

## 2026-11-18

- **Launch tab bar has four tabs (default).** Today, Schedule, Stops, Settings. Map joins in
  Phase 2 with the map itself.
- **Light theme only at launch (default).** Only a light design exists. Build on tokens so a
  dark theme can follow.
- **Security baseline (default).** OWASP MASVS for the app and the OWASP API Security Top 10 for
  the server, applied in `CLAUDE.md` §10, with a release gate in §12.0.

## 2026-11-20

- **Git host: GitHub, private repo (founder decision).** `RodeanAzari/bustle`.
- **Toolchain versions (default).** Node 26.13 LTS, pnpm 12.17, TypeScript 6.0. TypeScript 7
  (the Go-native compiler) was skipped because typescript-eslint supports only `<6.1`. Every
  dependency and CI action is pinned to a release at least two weeks old, and Dependabot waits
  14 days before proposing an update, so a compromised release has time to be caught (§10.6).
- **No build step on the server (default).** Node 26 runs TypeScript directly (type stripping),
  so the server and packages ship as `.ts` with no bundler or `tsx`. The cost: TypeScript-only
  runtime syntax (enums, namespaces) is not allowed; `erasableSyntaxOnly` enforces this.
- **esbuild install script denied (default).** pnpm blocks dependency install scripts by
  default; esbuild (pulled in by drizzle-kit and Vitest) works without its script, so it stays
  denied in `pnpm-workspace.yaml`.
- **API paths are under `/v1` including health and status (default).** `/v1/health` is the
  liveness check for the uptime monitor; `/v1/status` returns 503 when the database is
  unreachable so monitors can also watch it.
