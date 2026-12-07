# Maps, address search and walking directions: provider comparison

Written 2026-12-07 for OPEN_QUESTIONS Q9 / BUILD_PLAN H9, before P2-8 (live map) or P2-9
(planner) starts. The founders choose; nothing here is chosen and no dependency is added.
Prices are in US dollars, read from the official pages on **2026-12-07** (links in §8).
Anything marked **(unconfirmed)** could not be checked on an official page that day.

The four needs are separate and can come from different providers, with one big exception:
**Google's and Mapbox's search and routing results may only be shown on their own map** (§5).
So the map choice constrains the others.

## 1. What we already have for free

- **Straight-line walk estimate** (CLAUDE.md §4.5, `packages/gtfs/src/geo.ts`): distance × 1.3 ÷
  80 m/min, rounded up. Used for building → stop minutes (with hand corrections in
  `packages/campus`) and, since 2026-12-07, for the walk from the student's position to the stop
  during a trip.
- **Good enough** for: campus walks (short, open grounds, already hand-corrected), most walks
  under ~600 m on London's street grid, the position re-plan (it only needs minutes, and a
  routing call every 15 s would be costly and send positions to a third party).
- **Not good enough** for: arbitrary addresses (§2.7 says so), walks that cross the Thames (few
  bridges), rail lines, Highway 401/402, cul-de-sac suburbs, and **drawing** a walking path on
  the map (it has no geometry).
- **Phone's own maps app** (F5 Phase 2 says "hand off to the phone's maps app first"): opening
  Apple Maps or Google Maps with a walking destination costs nothing, needs no SDK and sends us
  nothing. The student's position goes only to Apple or Google, by the student's own action.

## 2. Usage assumptions

Per monthly active student (estimates; change them and the costs scale linearly):

- **Map:** 20 active days a month, map tab opened 2 times a day → 40 map loads. About 15 vector
  tile downloads per load after the phone's tile cache.
- **Planner (P2-9):** 3 searches a week → 13 a month. Each search types one address (From is
  usually "Current location" or a saved place): 1 autocomplete session of 5 type-ahead requests,
  then 1 place lookup.
- **Walking:** per search, a 6-element walk-time matrix (3 candidate stops at each end,
  pre-filtered by straight line) and 4 route shapes to draw (2 options × 2 walk legs).
- **Coffee and food (P2-10, later):** 1 nearby-places lookup per school day → 20 a month.

| Monthly volume                          | 500 students | 2,000 students | 10,000 students |
| --------------------------------------- | -----------: | -------------: | --------------: |
| Map loads                               |       20,000 |         80,000 |         400,000 |
| Vector tile requests                    |      300,000 |      1,200,000 |       6,000,000 |
| Autocomplete requests                   |       32,500 |        130,000 |         650,000 |
| Autocomplete sessions = place lookups   |        6,500 |         26,000 |         130,000 |
| Walking routes (with shape)             |       26,000 |        104,000 |         520,000 |
| Walking matrix elements                 |       39,000 |        156,000 |         780,000 |
| Nearby-place lookups (P2-10, if an API) |       10,000 |         40,000 |         200,000 |

For scale: Western has about 30,000+ undergraduates; 10,000 active students would be a very
large share.

## 3. The candidates in one table

| Option                                                                                  | Map in the app                                                           | Search / geocoding                                                                            | Walking routes                                  | Data                    |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------- |
| **A. Google Maps Platform**                                                             | Google map on both platforms (`react-native-maps` with Google on iOS)    | Places API (New) Autocomplete + Place Details                                                 | Routes API (Compute Routes, Route Matrix)       | Google                  |
| **B. Mapbox**                                                                           | `@rnmapbox/maps` (Mapbox Maps SDK v11)                                   | Search Box API                                                                                | Directions + Matrix APIs                        | Mapbox (OSM + licensed) |
| **C. Platform maps**                                                                    | `react-native-maps` or `expo-maps`: Apple Maps on iOS, Google on Android | Apple Maps Server API (or an OSM geocoder)                                                    | Apple Maps Server API (or self-hosted, see D)   | Apple / Google tiles    |
| **D. Open stack**                                                                       | `@maplibre/maplibre-react-native` + OSM vector tiles                     | Hosted OSM geocoder (Stadia Maps, LocationIQ, Geocode Earth) or self-hosted (Nominatim/Photon) | Self-hosted Valhalla / OSRM / GraphHopper, or hosted (Stadia, GraphHopper, openrouteservice) | OpenStreetMap (ODbL)    |
| HERE, TomTom                                                                            | Own SDKs; no maintained Expo config plugin found                         | Yes                                                                                           | Yes                                             | Own                     |

HERE and TomTom are not worth pursuing for us: no React Native / Expo path we could confirm, and
nothing they offer that A or D lacks. TomTom's free tier is generous (200,000 vector tiles,
20,000 geocodes and 20,000 routes a month, no card) but paid prices are not published; HERE's
pricing page refused automated access **(unconfirmed)**.

## 4. Each need

### 4.1 Map display (live map tab: the student's bus, route, stops, campus building)

| Option                                                                       | Free tier                                         | 500        | 2,000      | 10,000     |
| ---------------------------------------------------------------------------- | ------------------------------------------------- | ---------- | ---------- | ---------- |
| Google Maps SDK (Android, iOS)                                               | "Maps SDK": unlimited, US$0 (billing account needed) | $0         | $0         | $0         |
| Apple MapKit (iOS, native)                                                   | No charge for native MapKit **(unconfirmed)**     | $0         | $0         | $0         |
| Mapbox Mobile Maps SDK                                                       | 25,000 MAU                                        | $0         | $0         | $0         |
| MapLibre + self-hosted OSM tiles (Protomaps PMTiles file, London area)       | Static file on Cloudflare R2 or our Fly server     | ~$0–5      | ~$0–5      | ~$0–5      |
| MapLibre + Stadia Maps tiles (1 credit per tile; free plan not commercial)   | Starter $20 = 1M credits, then $0.03/1k            | $20        | $26        | $80 (Standard) |
| MapLibre + MapTiler (Flex $30 = 25k sessions, then $2.50/1k sessions)        | Free plan "non-commercial, testing"               | $30        | ~$168      | ~$968      |

Self-hosted tiles: a London-area extract is small (tens of MB, **unconfirmed** until cut). On R2
the egress is free and 6M reads fit its free operations tier **(R2 prices from memory,
unconfirmed)**; on Fly, ~150 GB/month egress at 10,000 students. MapTiler's "session" for a
native MapLibre app is **(unconfirmed)**; costed as one per map load.

### 4.2 Address and place search (planner From/To, London Ontario only)

All options are called **from our server** (§10.5: keys server-side, quotas, caching, London
bounding box, no query logging). The provider sees our server's IP and the typed text, never a
device identifier.

| Option                                                              | Free tier                                    | 500                | 2,000             | 10,000            |
| ------------------------------------------------------------------- | -------------------------------------------- | ------------------ | ----------------- | ----------------- |
| Google Autocomplete ($2.83/1k, first 12 per session billed) + Place Details Essentials ($5/1k) | 10,000 each | $64                | $420              | ≤ $2,411          |
| Mapbox Search Box (sessions, $3/1k)                                 | 500 sessions                                 | $18                | $77               | $381              |
| Apple Maps Server API (autocomplete, search, geocode)               | 25,000 calls/day per team, shared with MapKit JS | $0              | $0                | over quota; price on request |
| Stadia Maps (autocomplete 1 credit, forward geocode 20 credits)      | Free plan not commercial                     | $20 ($80 to cache) | $20 ($80 to cache)| $80               |
| LocationIQ (per request; free 5,000/day with a visible link)        | 5,000/day, commercial OK, cache ≤ 48 h       | $0                 | $100              | $200              |
| Geocode Earth (Pelias)                                              | Prices not published now **(unconfirmed)**   | ?                  | ?                 | ?                 |
| Self-hosted Nominatim or Photon (Ontario extract)                   | Server cost only                             | ~$15–40 **(unconfirmed sizing)** | same | same |
| Public Nominatim (openstreetmap.org)                                | **Not usable:** autocomplete forbidden, 1 req/s, may be withdrawn | — | — | — |

"≤": Google bills lower rates above 100,000 a month; costs here use the first paid tier.
"$80 to cache": Stadia forbids server-side caching except stored geocoding results on Standard
and above; §10.5 asks for cached results. Each assumes the place lookup is a forward geocode
(20 credits) **(unconfirmed for Stadia place details)**. OSM address coverage in London is
**(unconfirmed)**: test 30 real student addresses and 20 place names before choosing.

### 4.3 Walking directions and times (street network: stop → building, address → stop)

| Option                                                                  | Free tier                       | 500                  | 2,000          | 10,000               |
| ----------------------------------------------------------------------- | ------------------------------- | -------------------- | -------------- | -------------------- |
| Google Routes: Compute Routes + Route Matrix Essentials ($5/1k each)    | 10,000 each                     | $225                 | $1,200         | ≤ $6,400             |
| Mapbox Directions + Matrix ($2/1k, cheaper above 500k)                  | 100,000 each                    | $0                   | $120           | $2,080               |
| Apple Maps Server API (Directions, ETA with walking)                    | Same 25,000 calls/day as search | $0                   | $0             | over quota           |
| Self-hosted Valhalla or OSRM (foot) on a London-area extract, one Fly machine | Server cost only          | ~$7–10               | ~$7–10         | ~$7–10               |
| Stadia Maps routing (20 credits/route, 10/matrix element)               | Free plan not commercial        | $20 (Starter)        | $80 (Standard) | $250 (Professional)  |
| GraphHopper hosted (free plan non-commercial; Basic €69 = 5,000 credits/day) | —                          | €69 **(credits per route unconfirmed)** | €69–199 | €199–479 |
| openrouteservice (HeiGIT) hosted                                        | Plans page did not load **(unconfirmed)** | ?          | ?              | ?                    |

Self-hosted routing costs the same at every size and its results are ours: stop → building walks
can be computed once per feed version and stored, which Google and Mapbox terms forbid (§5).
Fly price is for a 1 GB shared machine ($6.70 in the cheapest regions; Toronto **unconfirmed**)
plus a small volume ($0.15/GB-month). Valhalla also does the matrix and returns route shapes.

### 4.4 Off-campus coffee and food places (§2.5, P2-10, later; see Q10)

| Option                                                      | 500               | 2,000          | 10,000           | Notes                                                                                   |
| ----------------------------------------------------------- | ----------------- | -------------- | ---------------- | --------------------------------------------------------------------------------------- |
| OSM extract (Overpass/Geofabrik) into `places.json`         | $0                | $0             | $0               | ODbL attribution; we may store it; opening hours often missing, so a founder checks them |
| Google Places Nearby Search Pro ($32/1k after 5,000)        | $160              | $1,120         | $6,240           | Opening hours may need the Enterprise SKU ($35/1k) **(unconfirmed)**; no storing; Google map only |
| Mapbox Search Box category search                           | in 4.2 sessions   |                |                  | Results only on a Mapbox map; no storing                                                 |

§2.5 already plans a hand-checked list; an OSM extract is a free starting point for it.

## 5. Terms that bite

- **Google, "No use with non-Google maps"** (Platform Terms 3.2.3(e); Service Specific Terms
  6.2 Geocoding, 15.2 Places, 20.2 Routes): Google content must not be used "with or near a
  non-Google Map". Apple Maps on iOS is a non-Google map, so options A and C cannot be mixed: to
  use Google search or routes, the iOS map must also be Google (`react-native-maps` with its
  Google provider; `expo-maps` cannot show Google on iOS). Use **without** any map is allowed.
- **Google caching:** lat/lng at most 30 days; place IDs forever; route results may not be
  stored. Geocoding API 6.3.2 allows keeping a formatted address and coordinates only for the
  user who asked. Attribution: the Google Maps logo near any Google content.
- **Mapbox:** geocoding responses "only … in conjunction with a Mapbox map"; temporary geocodes
  may not be stored or cached (permanent geocodes: $5/1k, no free tier, internal use only);
  default rule 1.9(v) "not export, download, cache or store … results". Rule 2.9.1: the Mobile
  SDKs "will periodically send location and usage data to Mapbox" and we may not limit it
  (except an end-user opt-out), and the Mobile SDKs must be "the exclusive means of accessing the
  Service Offerings in mobile applications" — a server-side search proxy may not fit
  **(ask Mapbox)**. Attribution: Mapbox logo, © Mapbox, © OpenStreetMap, "Improve this map".
- **Apple Maps Server API:** whether its results may be shown on a Google map on Android is
  **(unconfirmed)**; read the Apple Developer Program licence's MapKit terms before relying on it.
  Needs the Apple Developer Program (Q2 / H2).
- **OSM-based (D):** ODbL; show "© OpenStreetMap contributors" (and the tile/geocoder host's
  credit). No rule tying results to a particular map. Stadia: no server-side caching except
  stored geocodes on Standard+; client cache ≤ 7 days. LocationIQ free: a visible link, cache
  ≤ 48 h; paid: cache while a customer. Nominatim public: no autocomplete, ≤ 1 request/s.

## 6. Privacy and app impact

**What each provider receives** (CLAUDE.md §9 allows "map tiles for the viewed area; typed
addresses, sent from our server without any device identifier"):

| Option                 | Map tiles (from the phone)                                                    | Search and routing (from our server)                    | Where                                      |
| ---------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------ |
| Google                 | Phone IP and viewed area via the Maps SDK / Play services                     | Typed text, coordinates; no device ID                   | US (Google)                                |
| Mapbox                 | Viewed area **plus SDK telemetry: location and usage data we may not switch off** (opt-out only) | Typed text, coordinates                 | US (Mapbox)                                |
| Apple / platform maps  | Phone IP and viewed area to Apple (iOS) and Google (Android)                  | Apple: typed text, coordinates                          | US                                         |
| D, self-hosted         | Our own tile file (Cloudflare or Fly sees the IP)                              | Nothing leaves our server for routing                   | Fly `yyz` (Canada) for routing             |
| D, Stadia / LocationIQ | Stadia sees phone IP and viewed area if its tiles are used                    | Typed text, coordinates                                 | **(unconfirmed)**                          |

Mapbox's mandatory telemetry conflicts with CLAUDE.md §8 ("No dependency that phones home") and
would add location to the store privacy answers; it needs an explicit founder decision.

**In the app** (versions from npm on 2026-12-07; React Native 0.88 runs only the New
Architecture):

| Library                           | Version                           | Expo SDK 58 / config plugin                           | New Architecture                  | Android 16 KB pages (§12.3)                                                                 | Key in the app                  |
| --------------------------------- | --------------------------------- | ----------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------- |
| `react-native-maps`               | 1.29.11 (Expo's recommended)      | Yes, in Expo docs; also in Expo Go                    | Yes (Fabric since 1.21)           | Map renderer comes from Google Play services, so likely no map `.so` in our APK **(verify with the bundle check)** | Google key, restricted to our app |
| `expo-maps` (Expo first-party)    | 58.0.11                           | Yes; development build                                | Yes (Expo module)                 | As above (Google Maps on Android)                                                            | Google key on Android            |
| `@maplibre/maplibre-react-native` | 11.5.2 (2026-12-01)               | Peer `expo >= 54`; Expo setup guide; development build | v11 supports **only** the New Architecture | MapLibre Native Android 13.6.1; 16 KB support since Android 11.5.0                          | None for self-hosted tiles       |
| `@rnmapbox/maps`                  | 10.3.19 (Mapbox Maps SDK v11)     | `app.plugin.js`; not in Expo Go                       | **(unconfirmed)**                 | Only the `-ndk27` Mapbox artifacts (11.7.0+) support 16 KB; whether the plugin selects them is **(unconfirmed)** | Mapbox public token              |

All four add native code (founder approval, §1/§10.6). Added app size was not measured: do one
EAS development build with the chosen library and compare before committing. Google and
Mapbox keys that ship in the app must be restricted to our bundle IDs (§10.2); self-hosted tiles
need no key.

**Lock-in:** Google — high (results tied to its map, nothing storable). Mapbox — high (same,
plus styles). Platform maps — medium (two map engines to style). Open stack — low: standard
vector tiles, OSM data, and Valhalla/Pelias run either hosted or on our own machine with the
same API, so switching host is a URL change.

## 7. Recommendation (founders decide)

One primary and one fallback per need. The fallback for each is chosen so it can be swapped in
without rewriting the app.

| Need                        | Primary                                                                    | 500   | 2,000 | 10,000 | Fallback                                                       | 500   | 2,000 | 10,000 |
| --------------------------- | -------------------------------------------------------------------------- | ----- | ----- | ------ | -------------------------------------------------------------- | ----- | ----- | ------ |
| 1. Map display              | MapLibre + self-hosted OSM tiles (Protomaps file for London)               | ~$0–5 | ~$0–5 | ~$0–5  | MapLibre + Stadia Maps tiles (same app code, new URL)          | $20   | $26   | $80    |
| 2. Address search           | Stadia Maps geocoding via our server (Standard, so results may be cached)  | $80   | $80   | $80    | LocationIQ via our server                                      | $0    | $100  | $200   |
| 3. Walking routes and times | Self-hosted Valhalla on one small Fly machine in Toronto                   | ~$7–10 | ~$7–10 | ~$7–10 | Stadia Maps routing (hosted Valhalla, same API)               | $20   | $80   | $250   |
| 4. Coffee and food places   | OSM extract into `places.json`, hours checked by a founder                 | $0    | $0    | $0     | Hand-entered list only (already planned in §2.5)               | $0    | $0    | $0     |
| **Total**                   |                                                                            | **~$90** | **~$90** | **~$95** |                                                    |       |       |        |

If needs 1–3 all use Stadia (one account, one bill): Standard $80 at 500 and 2,000 students,
about $290 at 10,000. For comparison, all-Google (A): about $289 / $1,620 / $8,811 a month for
needs 1–3, plus $160 / $1,120 / $6,240 for places later. All-Mapbox (B): about $18 / $197 /
$2,461, but with mandatory SDK telemetry.

Why this primary: lowest cost at every size and flat as usage grows; the only option that lets us
store walk times and geocodes (§10.5 caching, precomputed stop → building walks); positions and
routing stay on our Canadian server (§9); no SDK that phones home (§8); low lock-in. What it
costs us instead: more engineering (cutting and refreshing an OSM extract, styling the map to
look "like Google Maps", running one more small service), and OSM's address and business data in
London may be weaker than Google's, which the 30-address test should settle.

**Decisions for the founders**

1. Data source: OSM-based (cheap, storable, privacy-friendly) or Google (best place data, a
   Google look, but expensive at scale and every result must sit on a Google map on both
   platforms)? "Works like Google Maps" can be met with either; the trip re-planning is ours.
2. Self-host tiles and routing on Fly/R2 (cheapest, more ops) or use a hosted service (Stadia)?
3. Monthly budget ceiling for maps, and the quota at which the kill switch (§10.8) turns the
   planner proxy off.
4. Is Mapbox's mandatory telemetry acceptable? (If no, option B is out.)
5. Approve the native map library and each new third party for the privacy policy and store
   answers (§9, §12.4), and decide whether Cloudflare R2 is acceptable for tile hosting.
6. Run the address-quality test (30 real addresses, 20 place names in London) before signing.

## 8. Sources (all read 2026-12-07)

- Google Maps Platform pricing: https://developers.google.com/maps/billing-and-pricing/pricing
- Google session pricing: https://developers.google.com/maps/documentation/places/web-service/session-pricing
- Google Platform Terms 3.2.3: https://cloud.google.com/maps-platform/terms
- Google Service Specific Terms: https://cloud.google.com/maps-platform/terms/maps-service-terms
- Google Routes and Places policies: https://developers.google.com/maps/documentation/routes/policies,
  https://developers.google.com/maps/documentation/places/web-service/policies
- Mapbox pricing: https://www.mapbox.com/pricing
- Mapbox Product Terms (2026-10-20), linked from https://www.mapbox.com/legal/product-terms
- Mapbox geocoding storage: https://docs.mapbox.com/api/search/geocoding/
- Mapbox Android 16 KB (`-ndk27` artifacts): https://docs.mapbox.com/android/maps/guides
- Apple Maps Server API (25,000 calls/day): https://developer.apple.com/documentation/applemapsserverapi
- Stadia Maps pricing and terms: https://stadiamaps.com/pricing/, https://stadiamaps.com/terms-of-service/
- MapTiler pricing and terms: https://www.maptiler.com/cloud/pricing/, https://www.maptiler.com/terms/
- LocationIQ pricing: https://locationiq.com/pricing
- GraphHopper pricing: https://www.graphhopper.com/pricing/
- TomTom pricing: https://docs.tomtom.com/pricing
- Nominatim usage policy: https://operations.osmfoundation.org/policies/nominatim/
- Protomaps: https://protomaps.com/
- MapLibre React Native: https://maplibre.org/maplibre-react-native/docs/setup/getting-started;
  MapLibre Native Android 11.5.0 (16 KB): https://github.com/maplibre/maplibre-native/releases
- Expo SDK 58 docs: https://docs.expo.dev/versions/latest/sdk/map-view/,
  https://docs.expo.dev/versions/latest/sdk/maps/
- Fly.io pricing: https://docs.fly.io/about/pricing
- Not loaded: HERE pricing (403), openrouteservice plans (empty page), Geocode Earth pricing
  (404; only a 2022 blog post found).
