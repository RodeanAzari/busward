# Services and accounts

Every outside service Busward uses or will need, who holds the account, and what must change
before the first submission to Apple or Google. Update this file in the same PR that adds,
removes or reconfigures a service. Never write passwords, tokens, keys or account emails here:
say where a secret lives, not what it is.

_Last updated: 2026-12-23_

## In use now

| Service | What for | Account / where | Secrets and where they live | State |
|---|---|---|---|---|
| GitHub `RodeanAzari/busward` | Code, PRs, CI | Founder's personal GitHub account | None in the repo; gitleaks scans every PR | Active. Old `RodeanAzari/bustle` is frozen, never touched |
| GitHub Actions | CI: typecheck, lint, tests, `pnpm audit`, gitleaks secret scan | Same repo | None | Blocked by billing since 2026-12-08: jobs do not start; merging on local checks until a founder fixes billing (DECISIONS 2026-12-08) |
| Dependabot | Dependency update PRs | Same repo | None | Active |
| Expo / EAS | Builds the app; Expo Push Service sends alerts (wraps APNs and FCM) | Expo organisation `bustle` (founder is owner); project `@bustle/bustle`, ID in `apps/mobile/app.config.ts` | Login on the dev machine (`eas login`); FCM key to be stored in EAS credentials | Project created 2026-11-27 |
| LTC open data | GTFS static zip (HTTPS) and live feeds (HTTP only) | No account, no key | None | Active (fetched by the server only) |
| Firebase (Google) | Android push channel (FCM) for Expo Push | Project `bustle-e4223` ("Bustle"), Android app `dev.rodeanazari.bustle`, Google Analytics off | `google-services.json`: git-ignored, in `apps/mobile/` locally, EAS file variable `GOOGLE_SERVICES_JSON` (sensitive, all environments); FCM V1 service account key in EAS credentials only (local copy deleted) | Set up 2026-12-03 |
| Fly.io | Hosting: one always-on machine (`shared-cpu-1x`, 1 GB) in Toronto (`yyz`) running API, poller and engine; Managed Postgres in `yyz` (backups in AWS `ca-central-1`) | Founder's Fly account, Pay As You Go, 2FA on | `DATABASE_URL`, `POLLER_CONTACT`, `EXPO_ACCESS_TOKEN` as Fly secrets only (`EXPO_ACCESS_TOKEN` is **not set yet**, seen 2026-12-24) | Deployed 2026-12-04 as app `bustle-api` (`https://bustle-api.fly.dev`), Postgres cluster `bustle-db`; deploy with `fly deploy --app bustle-api --ha=false`; config in `fly.toml` + `Dockerfile`. Postgres starts on the Developer plan (US$4, 5 GB cap, daily backup only); move to Basic (US$38, point-in-time restore) before public launch. Backups on the Developer plan go back 3 days (`fly mpg backup list --all`, 2026-12-23; Fly publishes no figure): list them again after moving to Basic, since the privacy policy promises 30 days at most |
| OpenStreetMap (Geofabrik extract) + Valhalla in Docker, local and offline | `pnpm campus:walks`: walking minutes building → campus stop, written to `data/campus/building-stop-walks.json` (DECISIONS 2026-12-07). Nothing is called at runtime and no user data is sent | No account; Geofabrik download and the `ghcr.io/valhalla/valhalla-scripted` image on the developer's machine | None | Used 2026-12-07. ODbL attribution needed in About |
| Docker + PostgreSQL (local) | Development database | Founder's machine | `.env` (git-ignored) | Active |
| ECCC open weather data (MSC GeoMet) | Weather buffer (P2-5, DECISIONS 2026-12-08): the hourly forecast for London, read by the server every 30 min from `https://api.weather.gc.ca/collections/citypageweather-realtime/items/on-137?f=json&lang=en` (JSON; collection labelled experimental). The request is one fixed URL with our User-Agent: nothing about any user is sent. Kept in memory only | No account, no key. Licence: Environment and Climate Change Canada Data Services End-use Licence (free, commercial use allowed, attribution required, no ECCC marks or implied endorsement) | None (User-Agent contact from `POLLER_CONTACT`) | Built 2026-12-08, not deployed. If the endpoint moves or its format changes, the server logs `weather poll failed` and plans without weather |
| Map tiles and fonts (self-hosted) | Map tab (P2-8): OpenStreetMap vector tiles for London (Protomaps build, ODbL) and Noto Sans glyphs (OFL), served by our API from `MAP_DATA_DIR` | No account: `pnpm map:tiles` downloads them on a developer machine from `build.protomaps.com` and `protomaps.github.io`; the app talks only to our API (DECISIONS 2026-12-07) | None | Script and routes built 2026-12-07; not on Fly yet (development builds only) |

## Being set up

| Service | What for | Account / where | Secrets | Next step |
|---|---|---|---|---|
| Sentry | Crash reports from release builds of the app (founder decision 2026-12-23). Crash details, app version, OS and phone model only: `apps/mobile/src/crash/` drops everything else, and nothing is sent from development builds | **No account yet.** A founder opens it and picks the data region, which cannot be changed later. Then set EAS environment variables for `production` and `preview`: `SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT` | `SENTRY_AUTH_TOKEN` (source map upload) as a sensitive EAS variable only. The DSN is not secret | Code is in; the app reports nothing until `SENTRY_DSN` is set. In Sentry's project settings also turn on "Prevent Storing of IP Addresses" (SPEC §9) and keep data scrubbing on. After the first release build, crash it on purpose once and check what arrives |
| Expo development build (Android) | Run the app on a real phone, receive push | EAS, profile `development` in `apps/mobile/eas.json` (`expo-dev-client`, approved 2026-12-03) | As above | First build: `eas build --profile development --platform android` (lets EAS create the Android keystore); then a server the phone can reach (H1 or a temporary tunnel) |
| Expo preview build (Android) | Let testers run the app without a dev server or this PC | EAS, profile `preview` in `apps/mobile/eas.json`: JavaScript bundled in, API `https://bustle-api.fly.dev` set in the profile (public URL, not a secret), internal distribution (an APK link) | As above | `eas build --profile preview --platform android`. Same package as the development build, so installing one replaces the other on a phone. Not yet built |
| Store build | The file each store takes (Android App Bundle; iOS once enrolled) | EAS, profile `production` in `apps/mobile/eas.json`; EAS gives each build a new number | As above | Not before the founders confirm the bundle ID (H3) and the store accounts exist (H2) |

## Needed later (not yet chosen or not yet opened)

| Service | What for | Decision | Needed by |
|---|---|---|---|
| Domain | API URL, privacy policy, support page, data deletion page, `security.txt` | H1 | Store submission |
| Uptime monitor | Alert when the server is down or a feed needs a person (§5.5). Any free monitor that alerts on a non-200 status will do; it needs no account with us and receives no user data. Set up **two** HTTP checks (DECISIONS 2026-12-08): (1) `GET https://bustle-api.fly.dev/v1/health` every 1 min, alert on non-200 or no answer for 2 checks in a row (server down); (2) `GET https://bustle-api.fly.dev/v1/health/feeds` every 5 min, alert on non-200 for 2 checks in a row. A 503 from (2) names the failing check in its body, e.g. `{"status":"unhealthy","realtime":"down","static":"ok"}`; see the table under this one. Change the host when the domain (H1) arrives | H1 | Launch |
| Apple Developer Program (US$99/year) | iOS builds, TestFlight, App Store; APNs key for push | H2 (individual or organisation) | Any iOS device build |
| Google Play Console (US$25 once) | Play closed test (14 days, 12+ testers if a personal account), production | H2 | Android store testing; start early because of the 14-day clock |
| Expo access token (enhanced push security) | Only our server can send to our push tokens (§10.4); server env `EXPO_ACCESS_TOKEN` | Turn on in Expo settings | Before real users |
| Project contact email | Poller `User-Agent` (`POLLER_CONTACT`), support, security contact | Founders | Server in production |
| Geocoding, walking directions | Phase 2 planner | Founders (cost and data terms; `docs/MAPS_PROVIDERS.md`) | Phase 2 |

### What a `/v1/health/feeds` alert means

| Body | Meaning | What to do |
|---|---|---|
| `realtime: down` | No new LTC real-time feed for over 15 min outside quiet hours (02:00–05:30 Toronto), or none at all 15 min after a restart. Alerts are going out on schedule times, labelled as such (§5.5) | Check `http://gtfs.ltconline.ca/TripUpdate/TripUpdates.json` in a browser; if LTC is fine, read the Fly logs (`poll failed`) |
| `realtime: not_polling` | This machine is not polling (`POLLER_ENABLED` off) | Check `fly.toml` and the secrets |
| `static: invalid` | The 03:30 refresh downloaded a zip that failed validation; the previous version is still in use. Clears after a later refresh loads | Read the Fly logs (`static feed failed validation`); the zip is archived by its sha256 |
| `static: not_covering_today` | No loaded schedule covers today: no plans can be made | Urgent. Check the static refresh logs and LTC's open data page |
| `static: unknown` | The database could not be asked | Check `/v1/status` and the Fly Postgres cluster |

`realtime: starting` and `realtime: quiet` are healthy (200). A failed download of the static
zip is logged but does not make the check fail on its own; repeated failures show up as
`not_covering_today` once the version in force runs out.

## Change before sending anything to Apple or Google

Ask the founder before doing any of these registrations (bundle ID becomes permanent):

- [ ] **Bundle ID.** Interim `dev.rodeanazari.bustle` (DECISIONS 2026-11-26). Founder confirms
      or replaces it before any App Store Connect / Play Console registration, TestFlight or
      Play upload, or iOS EAS build.
- [ ] **App name.** "Busward" pending trademark and store-name check (CLAUDE.md §11). The display
      name can change later; the bundle ID cannot.
- [x] **Expo account owner.** Project owned by the Expo organisation `bustle` (2026-11-27). Add
      co-founders as members.
- [ ] **Firebase project owner.** Same question: personal Google account or a shared/company one.
- [ ] **Apple and Google developer accounts.** Individual accounts show the founder's legal name
      as the seller (H2).
- [ ] **API URL** (`BUSTLE_API_URL`): the production HTTPS address, not a tunnel or test server.
- [ ] **Temporary tunnel** (if one is used for testing): shut down and removed from any build.
- [ ] **Expo enhanced push security** on, and `EXPO_ACCESS_TOKEN` set on the production server.
      Set the token first: without it, Expo refuses every push once this is on.
- [ ] **Contact email** in the poller `User-Agent`, store listings, support URL and `security.txt`.
      **Temporary (2026-12-04):** the Fly secret `POLLER_CONTACT` is a founder's personal Gmail, so
      the poller could start. Replace it with a project address before public launch
      (`fly secrets set POLLER_CONTACT=… --app bustle-api`).
- [ ] **Privacy policy, support and data-deletion pages** live on the domain (§11, §12). Drafts in
      `site/`; no `<mark>` blank left, then set both links in `apps/mobile/src/about/about.ts`.
- [ ] **2FA** on GitHub, Expo, Firebase/Google, Apple, Play Console, hosting and the domain
      registrar (§10.4).
- [ ] **Branch protection** on `main` in bustle-v2, CI required to merge (§10.4).
- [ ] Every service above that receives user data is named in the privacy policy (§9).
- [x] **ECCC attribution** in About (licence requirement): "Data Source: Environment and Climate
      Change Canada", linking the licence (https://eccc-msc.github.io/open-data/en/licence/; the
      older …/licence/readme_en/ address is gone, seen 2026-12-23). No ECCC logo, nothing implying
      endorsement. ECCC receives no user data, so the privacy policy needs no new recipient; it
      may say that weather comes from ECCC.
