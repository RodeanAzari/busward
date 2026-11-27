# Services and accounts

Every outside service Bustle uses or will need, who holds the account, and what must change
before the first submission to Apple or Google. Update this file in the same PR that adds,
removes or reconfigures a service. Never write passwords, tokens, keys or account emails here:
say where a secret lives, not what it is.

_Last updated: 2026-11-27_

## In use now

| Service | What for | Account / where | Secrets and where they live | State |
|---|---|---|---|---|
| GitHub `RodeanAzari/bustle-v2` | Code, PRs, CI | Founder's personal GitHub account | None in the repo; gitleaks scans every PR | Active. Old `RodeanAzari/bustle` is frozen, never touched |
| GitHub Actions | CI: typecheck, lint, tests, `pnpm audit`, gitleaks secret scan | Same repo | None | Active |
| Dependabot | Dependency update PRs | Same repo | None | Active |
| Expo / EAS | Builds the app; Expo Push Service sends alerts (wraps APNs and FCM) | Founder's personal Expo account (created 2026-11-27) | Login on the dev machine (`eas login`); FCM key stored in EAS credentials | Login in progress; project not created yet (`eas init`) |
| LTC open data | GTFS static zip (HTTPS) and live feeds (HTTP only) | No account, no key | None | Active (fetched by the server only) |
| Docker + PostgreSQL (local) | Development database | Founder's machine | `.env` (git-ignored) | Active |

## Being set up

| Service | What for | Account / where | Secrets | Next step |
|---|---|---|---|---|
| Firebase (Google) | Android push channel (FCM) for Expo Push | Founder's Google account, project "Bustle", Google Analytics **off** | `google-services.json` (kept out of git, uploaded to EAS); FCM V1 service account key (uploaded to EAS only, local copy deleted) | Founder creates project and Android app `dev.rodeanazari.bustle` |
| Expo development build (Android) | Run the app on a real phone, receive push | EAS | As above | Needs `expo-dev-client` (founder approval, native code) and a server the phone can reach (H1 or a temporary tunnel) |

## Needed later (not yet chosen or not yet opened)

| Service | What for | Decision | Needed by |
|---|---|---|---|
| Hosting (one always-on container, Canadian region preferred) | API, poller, engine, Postgres | H1 | Phone testing against a real server; launch |
| Domain | API URL, privacy policy, support page, data deletion page, `security.txt` | H1 | Store submission |
| Uptime monitor | Alert when the server is down (§5.5) | H1 | Launch |
| Error tracking (Sentry or equivalent, PII scrubbing on) | Crash and error reports (§3) | Founders | Launch |
| Apple Developer Program (US$99/year) | iOS builds, TestFlight, App Store; APNs key for push | H2 (individual or organisation) | Any iOS device build |
| Google Play Console (US$25 once) | Play closed test (14 days, 12+ testers if a personal account), production | H2 | Android store testing; start early because of the 14-day clock |
| Expo access token (enhanced push security) | Only our server can send to our push tokens (§10.4); server env `EXPO_ACCESS_TOKEN` | Turn on in Expo settings | Before real users |
| Project contact email | Poller `User-Agent` (`POLLER_CONTACT`), support, security contact | Founders | Server in production |
| Maps SDK, geocoding, walking directions | Phase 2 live map and planner | Founders (cost and data terms) | Phase 2 |

## Change before sending anything to Apple or Google

Ask the founder before doing any of these registrations (bundle ID becomes permanent):

- [ ] **Bundle ID.** Interim `dev.rodeanazari.bustle` (DECISIONS 2026-11-26). Founder confirms
      or replaces it before any App Store Connect / Play Console registration, TestFlight or
      Play upload, or iOS EAS build.
- [ ] **App name.** "Bustle" pending trademark and store-name check (CLAUDE.md §11). The display
      name can change later; the bundle ID cannot.
- [ ] **Expo account owner.** Currently a personal account. If a company will own the app, move
      the project to an Expo organisation before store builds.
- [ ] **Firebase project owner.** Same question: personal Google account or a shared/company one.
- [ ] **Apple and Google developer accounts.** Individual accounts show the founder's legal name
      as the seller (H2).
- [ ] **API URL** (`BUSTLE_API_URL`): the production HTTPS address, not a tunnel or test server.
- [ ] **Temporary tunnel** (if one is used for testing): shut down and removed from any build.
- [ ] **Expo enhanced push security** on, and `EXPO_ACCESS_TOKEN` set on the production server.
- [ ] **Contact email** in the poller `User-Agent`, store listings, support URL and `security.txt`.
- [ ] **Privacy policy, support and data-deletion pages** live on the domain (§11, §12).
- [ ] **2FA** on GitHub, Expo, Firebase/Google, Apple, Play Console, hosting and the domain
      registrar (§10.4).
- [ ] **Branch protection** on `main` in bustle-v2, CI required to merge (§10.4).
- [ ] Every service above that receives user data is named in the privacy policy (§9).
