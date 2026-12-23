# Progress

## Start here: merge the launch gaps (2026-12-23)

The founder approved these on 2026-12-23. All are built on branches; **none is merged or
deployed**. Merge in this order, with main merged in and checks rerun each time (CLAUDE.md
"Merging"); PRs #114–#122.

| Order | Branch (worktree) | What | State |
|---|---|---|---|
| 1 | `chore/secret-scan-hook`, `docs/store-listing`, `docs/handoff-2026-12-23` (stacked, `bustle-wt-docs`) | Commit hook, store text draft, these docs | See the PRs |
| 2 | `feat/store-build-setup` (`bustle-wt-native`) | Icon, splash, iOS settings, `production` profile, Sentry | All checks pass; Android development build `efa7d4f9-662c-437b-b00d-b6874793ad13` finished |
| 3 | `feat/new-term-prompt` → `feat/feedback-notification-buttons` → `feat/about-credits` (stacked, `bustle-wt-mobile`) | Term prompt, two feedback buttons, credits and full-bus line | All checks pass; reviewed. Fix one comment: `rule.ts` says NewTermCard.tsx, the file is NewTerm.tsx |
| 4 | `feat/detour-aware-planning` → `feat/feed-swap-mid-commute` (stacked, `bustle-wt-server`) | Plans avoid stops LTC is skipping (Q34); a commute keeps live data across a feed swap | All checks pass. **Not yet reviewed.** Report and DECISIONS paragraphs (add them) are in the body of `5d93579`; on merge remove the first Known issue below. After deploying, check `liveTrips` on the "nightly planning" log line: null means no fresh feed at 03:00 |

Then: deploy the server (4 needs it), run `pnpm i` and move the main checkout, and ask the founder
to install the new build (icon and splash; the new JavaScript also runs on the old build, because
development never loads Sentry). Classes resume 2027-01-04 and the term reminder is due 2027-01-02
at 11:00, but only on a phone that has opened the app with this code, so merge 3 before then.

Traps: other projects' tests also run on this machine. At load above about 40, full runs time out
even with `--maxWorkers=4`; the same tests pass in under 2 min with `--maxWorkers=6` at load 8.

## Founders: iOS testing and the bundle ID (to decide with co-founder, 2026-12-16)

The app cannot run on an iPhone yet. Expo Go will likely crash: it lacks MapLibre (untested).
A simulator build needs a Mac and cannot test push. The real route is an EAS development build
on an iPhone, as on Android; it needs no Mac, but needs these first:

1. **Apple Developer Program as an organisation (H2, decided).** Apple requires a registered
   legal entity (not a sole proprietorship or trade name), a D-U-N-S number (free from Dun &
   Bradstreet, not instant), a public website on the company's own domain, and an enroller with
   signing authority. Google Play organisation accounts also need a D-U-N-S number and avoid
   Play's 14-day closed test.
2. **Bundle ID (H3), recommended:** the company domain reversed plus the app, e.g. `bustleapp.ca`
   → `ca.bustleapp.app` or `ca.bustleapp.bustle`. Pick the domain first (also H1, Q3). Reasons:
   the ID can never change once registered with Apple or Google, even after an account transfer;
   the interim `dev.rodeanazari.bustle` would tie a personal domain to the company app forever;
   users never see the ID, so "bustle" in it is harmless if the name changes (Q1). Use lowercase
   letters, digits and dots only (Android forbids hyphens); no "western", "uwo", "ltc" or
   "london transit" (SPEC §11).
3. **Then (Claude):** change `APP_ID` in `apps/mobile/app.config.ts`, new Android dev build,
   register the iPhone (`eas device:create`), `eas build --profile development --platform ios`
   (a founder signs in to Apple once in the terminal).

Where the build stands and what to do next. Keep it ≤ 150 lines (CLAUDE.md "Keep always-loaded
docs lean"); rewrite at the end of every session. History lives in git and `DECISIONS.md`;
measurements in `docs/measurements.md`.

_Last updated: 2026-12-23_

## Current state

- **Phase 1 (launch build):** M1, M3, M4, M5 done; M6 code complete; M7 code merged (its
  done-check still needs Maestro flows); M8 timetable import built and confirmed on the
  founder's Android phone; M9 export, retention, demo mode, About and accessibility pass built
  (on-device accessibility checks still to run). M2 campus data is wired in but
  `/today` reports `campus_data: "stand_in"` until a founder verifies the buildings (H5).
- **On the phone (Android development build `e9989f68…`, with expo-location and MapLibre):**
  onboarding, classes, Today with alerts, test push, timetable import all confirmed by the
  founder. Not yet tried on a real trip: "I missed it" on a leave-now, the feedback card, live
  re-planning from position, stops near me, the planned bus on the Map tab, "Where's my bus".
- **Phase 2 built (2026-12-07/08, all deployed):**
  - P2-8 map (dev-only tab): the one trip taken next (next-class bus, else the next commute,
    including the bus home; DECISIONS 2026-12-09), its GTFS-shape route all day, the live bus
    from 20 min before leaving, zoom to the student, bus and stop, "Bus is 1.4 km from you · 3
    stops from your stop"; `POST /v1/trips/vehicle`; "Where's my bus" for trips to campus.
  - P2-4 last-bus warning (night-before summary dropped by the founder).
  - P2-5 weather buffer from ECCC (GeoMet collection is labelled experimental; on failure the
    server plans without weather).
  - Feed ops check `GET /v1/health/feeds` for the uptime monitor (15 min down, quiet
    02:00–05:30, founder sign-off).
- **"Next class from where you are"** (#103; widened 2026-12-09 after the founder was shown
  the trip home while at home): once a block's first class has started, Today offers the bus to
  the block's next class from nearby stops (computed on the phone; only stop IDs sent, nothing
  stored) or "I'm not on campus", and hides the trip home while the student is away. After the
  block's last class starts, a fresh position away from campus skips the trip home (ordinary
  skip). Rules in DECISIONS 2026-12-08 and 2026-12-09. No native change. Founders review the
  wording.
- **Blocked on founders:** P2-1 reliability stats (needs ~3 weeks of logged data, about end of
  December), P2-3 exam mode (sample exam timetable), P2-9 planner (hosting, budget, 30-address
  test), Maestro flows (the user must be added to the `kvm` group for an Android emulator).

## Operating notes

- **Server:** Fly.io `bustle-api` (`https://bustle-api.fly.dev`), Managed Postgres
  `bustle-db` (Developer plan). Deploys are manual (CLAUDE.md "Build targets"). Reading Fly
  logs is blocked in auto mode: ask the founder or check behaviour through the API.
- **Static feed in force:** "2026 November_20261111". LTC's next zip is expected before
  2027-02-07; the server archives every zip it downloads.
- **GitHub Actions** won't start jobs (billing, since 2026-12-08): merge on local checks.
- **Dependabot:** #42–#44 (dev tools) open; #3 must not be merged.
- Retention runs nightly at 04:00 in the polling process (needs `POLLER_CONTACT`).

## Waiting on founders

| # | Need | Blocks |
|---|---|---|
| — | Fix GitHub billing (Actions jobs don't start since 2026-12-08) | Green CI on PRs |
| — | A project contact email for the poller's `User-Agent` (a founder's Gmail is in use) | Public launch |
| — | Sign off the last-bus warning defaults (DECISIONS 2026-12-08): 30–120 min window, sent 15 min before leave-by, Android "Leave alerts" / iOS not time-sensitive, wording "Still on campus? …", no off switch | P2-4 done |
| — | Sign off the weather buffer defaults (DECISIONS 2026-12-08): ≥ 60 % likelihood; +10/25/50 % of each walk for rain/snow/freezing; fixed after first alert; 18 h staleness; wording. Optional: on/off setting, "prefer less walking" | P2-5 done |
| — | Open a Sentry account: choose the data region (permanent), turn on "Prevent Storing of IP Addresses", give Claude the DSN, organisation and project names (SERVICES) | Crash reports in release builds |
| — | Confirm the app icon; review the new wording (new-term card, "Bus was full", "Bus never came", credits, full-bus line: DECISIONS 2026-12-23) and whether summer term should prompt | Next store build |
| — | Approve `docs/STORE_LISTING.md`, above all calling data "linked to the user" on Apple's form | Store submission |
| — | Privacy policy and both store privacy forms: live re-planning sends position to our server (DECISIONS 2026-12-07), location is checked between classes and can skip the trip home (2026-12-08, 2026-12-09) | Any store submission |
| H1 | Domain; uptime monitor (two checks, SERVICES "Uptime monitor"); Postgres Developer → Basic before launch | Ops alerts, store URLs |
| H2 | Enrol with Apple and Google as an organisation (decided 2026-12-16): legal entity, D-U-N-S, website (see top) | Store accounts, iOS builds |
| H3 | Confirm the bundle ID before any store registration (interim `dev.rodeanazari.bustle`; recommendation at top); iOS waits on Apple enrolment | iOS builds, TestFlight |
| H4 | More timetable samples: Chrome's PDF, Safari on iPhone, other students | M8 robustness |
| H5 | Check every row of `data/campus/buildings.json` (41, unverified), then rerun `pnpm campus:walks`; walk the biggest path-vs-estimate gaps (DECISIONS 2026-12-07) and add overrides | M2 |
| — | Security review founder items (`docs/SECURITY_REVIEW.md`): 2FA on GitHub, Expo, Firebase; Expo enhanced push security; a backup restore test; database TLS and role rights | Store submission |
| — | Wording reviews: Today calendar reasons (#71), manual form building row (#70), feedback card (#75), "Where's my bus" rows; sign off the M5 defaults, the `skips` table and intent-send-save ordering | Launch polish |
| Q | Remaining open questions (`OPEN_QUESTIONS.md`) | Various |

## Known issues

- A commute already being monitored when a new feed version comes into force keeps its old
  trip_ids, so it runs on the timetable (labelled) until it ends (`feed-swap.test.ts`).
- After a crash between send and save, the `state` column lags by one tick; a skip or re-plan
  landing between load and send delays that alert one tick.
- One-snapshot glitches need a second poll before a re-plan, but can still move a heads-up,
  leave-now or "moved" update (they act on one poll). Watch the next captures.
- Q37: uncapped switches still count toward the 12/day total.
- Q24: after a reinstall the old device's rows stay until the 180-day purge; the "alerts off"
  dismissed flag survives in the Keychain.
- Daily planning runs at 03:00 for that date, so a class starting 00:00–03:00 is planned only
  after it starts (unlikely on Western's timetable).
- A skipped return trip has no undo; it is planned again if its block changes.
- `apps/server/src/engine/monitor-store.ts` (444 lines) is over the ~300-line guideline; split
  when next changed.
- Mobile, still unchecked on a device: permission prompts, channels, keyboard over the stop
  search, large text, screen readers, Hermes `Intl` time zones, tab icons and the 16 KB
  page-size check. `SYSTEM_ALERT_WINDOW` and storage permissions are blocked in config but no
  build has them blocked yet; `VIBRATE` stays until a build shows leave alerts vibrate without it.
- `pnpm audit`: 3 moderate advisories in dev-only tools; CI fails only on high or critical.

## Next steps

1. Founder to try on the phone: at home between classes (bus to the next class, no trip home
   shown), and at home after the last class started (trip home skipped, with the note). Map
   tab: the next trip's route, then the bus and the distance line from 20 min before leaving.
2. Watch on real days: a last-bus warning on a late evening, the weather note on a wet morning,
   the planned bus and "Where's my bus" during a trip, overnight `feed-health` log lines.
3. §5.6 cases still needing live data (`replay.test.ts` todos): DST days 2027-03-14 and 2027-11-07, a swap between two real zips.
4. Maestro flows (onboarding, add class, delete data) once the emulator can run.
5. Preview build only when the founders ask: check import, push, and leave-alert vibration.
6. Reliability stats (P2-1) next, once launch gaps are merged and about 3 weeks are logged.
7. Later: About links (H7); M8 robustness with new samples; P2-2 full-bus warnings after a
   morning-peak occupancy capture.
