# Progress

Where the build stands and what to do next. Keep it short: only what the next session needs.
Update it at the end of every session (CLAUDE.md §1). History lives in git and `DECISIONS.md`.

_Last updated: 2026-11-30_

## Current state

- **Milestone:** M7 (Today, Schedule, Stops, Settings) code merged; its "Done when" still needs
  Maestro flows and a device run. M6 code complete; its "Done when" needs a device run (blocked
  on H3: EAS project exists, but no development build or push token yet). M5 built; M1 done except the
  staleness ops alert; M3 done; M4 done on stand-in campus data; M9 export and retention built.
- **Repo (2026-11-26):** development moved to the private GitHub repo
  `RodeanAzari/bustle-v2`; its `main` holds all work to date. The old `RodeanAzari/bustle`
  repo and its PR #1 are frozen: never push or open PRs there (founder decision). New work
  branches off `main` (agent worktrees: `git checkout -b <branch> main`).
- **Open PRs (2026-11-30), merge in this order:** #17 `fix/layover-departures` (matched
  fixture, layover rule, these docs), then #18 `refactor/one-live-matcher` (one live matcher;
  `LiveIndex.at` takes the static stop_id) and #19 `test/replay-matched` (7 §5.6 cases as real
  replays). #18 and #19 are both branched from #17 and touch different files except
  `replay.test.ts` (#18 changes line 130, #19 only the todo block): expect a trivial or no
  conflict (checked 2026-11-30: #17+#18+#19 merge cleanly; typecheck and 1,165 tests pass).
- **Parallel sessions (CLAUDE.md §1):** none running. Older Dependabot PRs: Dependabot #2 and #4 need a rebase on the new `main`
  (comment `@dependabot rebase`; auto mode blocks the lead from commenting), then merge. Do
  NOT merge #3 (react 19.3.1; Expo SDK 58 pins 19.3.0). Give each agent its own test base
  database (`bustle_<name>_test`).
- **Feed (2026-11-30):** live trip_ids now match the downloadable zip (the 2026-11-29
  schedule); fixture `ltc/2026-11-30` (routes 02, 13, ten snapshots, evening) is the first
  matched set. At timed waits LTC predicts an untracked trip's departure as the timetabled
  arrival; all live departures go through `expectedDeparture` (DECISIONS 2026-11-30).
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

## Waiting on founders

| # | Need | Blocks |
|---|---|---|
| — | Add the Node PATH line to `~/.bashrc` | Convenience only |
| — | A project contact email for the poller's `User-Agent` (§4.1) | Poller and retention job in production |
| H1 | Hosting provider, region (Canadian preferred), domain | M0 deploy + uptime monitor |
| H2 | Who enrols with Apple and Google, as an individual or an organisation | Store accounts, Play 14-day closed test |
| H3 | Name stays "Bustle" (display name can change before launch). Interim bundle ID `dev.rodeanazari.bustle`: **ask the founder before any Apple/Google registration or store upload**, they may switch it first. EAS project `@bustle/bustle` exists (2026-11-27). Still needed: Firebase for Android push, approval to add `expo-dev-client` (native code), a server the phone can reach (H1 or a tunnel), Apple enrolment (H2) for iOS. See `SERVICES.md` | Device builds, push tokens, M6 sign-off |
| H5 | Checked list of buildings with codes | M2 (building picker list, walk hint) |
| H6 | 2026–27 term dates, reading weeks, holidays, exam periods | M2 (class date defaults, closures) |
| Q20–Q31 | Open questions added 2026-11-25/26 (OPEN_QUESTIONS.md). Most urgent: Q20 (180-day inactivity deletes zero-touch users), Q24 (iOS reinstall keeps the device), Q27 (Temporal on the phone) | Launch, M6 |

## Known issues

- Planning memory (#11, measured on the real 2026-11-29 zip): the smallest container that
  holds two feed versions (as around a feed switch) is 352 MB; host peaks of 500–750 MB are the
  GC using spare RAM. 512 MB is the estimated minimum for the whole server; confirm on the
  deployed container (H1).
- Database test suites need `hookTimeout` 60 s under parallel load (set in vitest.config.ts).
- After a crash between send and save, the `state` column (read by `/today` and skips) lags
  by one tick; a skip or re-plan landing between load and send delays that alert one tick.
- Mobile: nothing run on a device. Unchecked: permission prompts, channels, keyboard cover on
  the stop search, large text, screen readers, Hermes `Intl` time zones and Temporal (Q27).
- Mobile: Expo's template declares Android `SYSTEM_ALERT_WINDOW`, `VIBRATE`,
  `READ/WRITE_EXTERNAL_STORAGE`, unused by the app; §12.0 forbids unused permissions. Block
  them (`android.blockedPermissions`) after checking a device build still works.
- 223 of 472 live trips (2026-11-30 snapshot) carry predictions but no vehicle, likely
  propagated from the bus's previous trip. We label any prediction "live" (§5.5: never present
  a scheduled time as live). Check whether these move like tracked trips before relying on it.
- Feed logger stores LTC's `scheduled_time` as `scheduled_departure_secs`. At timed waits that
  is the arrival on untracked trips; probably corrected by the time the bus passes (tracked),
  unchecked. Check on a logged day, or take the scheduled time from the static feed.
- A skipped return trip has no undo yet; it is planned again if its block changes.
- `pnpm audit` reports 2 moderate advisories, both in dev-only tools. CI fails only on high
  or critical.

## Next steps

1. **Founders:** sign off the M5 defaults, the `skips` table (new data field) and the
   intent-send-save ordering; review the undesigned screens (class entry, onboarding wording,
   active-tab marker, Today's new "Transfer won’t connect" / "Already left your stop" wording)
   in a development build once H3 allows one; answer Q20–Q34 (Q32–Q34 are alert behaviour
   seen in the 2026-11-30 replays) (Q30 decides whether the app
   parses responses loosely; until then a new server field breaks older app builds).
2. **Next build work:** Maestro flows for onboarding, add a class, skip today (M7 "Done when";
   they can only be run once a development build exists, H3). If Q30 is approved, loosen
   response parsing in the app.
3. **Merge #17, #18, #19** (order above), after founder review.
4. **More matched captures** for the §5.6 cases still `it.todo` in `replay.test.ts` (each
   todo names what it needs): a weekday morning 07:00–09:30 (`pnpm rt:capture --snapshots
   240`, ~2 h) for cancelled trips, a stop skipped mid-commute, late ≥ 20 min, early ≥ 3 min,
   a whole commute from 60 min before leave time, and a timed wait inside the window; trim with
   routes 02, 13 plus any cancelled campus route. Later: after midnight, a holiday, DST days.
5. **Blocked on founders:** a phone receiving heads-up + leave now (H3); the monitor against
   live LTC (`POLLER_CONTACT`); M1 staleness ops alert (H1).
6. Once H1 is answered: deploy, HTTPS health check, uptime monitor; logger runs in production.
