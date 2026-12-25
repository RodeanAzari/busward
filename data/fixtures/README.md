# Fixtures

Real LTC data cut down to a few routes. Never hand-written or hand-edited (CLAUDE.md §5.6).

## `ltc/<capture date>/`

- `static.zip`: the GTFS static feed reduced to the listed routes (their trips, stop times,
  stops with parent stations, shapes, transfers between kept stops; calendars, agency and
  feed info whole). Kept lines are byte-for-byte copies of the original.
- `rt/<UTC stamp>/{tripUpdates,vehiclePositions,alerts}.pb`: real-time snapshots reduced to
  entities on the listed routes. Kept entities and the header are byte-for-byte copies.
- `SOURCE.json`: routes, sha256 of each source capture and each output, row and entity counts.

### Sets

| Set | Routes | Notes |
|---|---|---|
| `ltc/2026-11-24` | 02, 13 (both serve campus) | Static is the schedule **from 2026-11-29**; RT is from 2026-11-24 evening (Toronto). Trip IDs do **not** match: use it for parsing and the "no matching static" case, not for joins. Includes past-midnight trips and `SKIPPED` stops. |
| `ltc/2026-11-25` | 02, 04, 10, 17 | 10 consecutive snapshots (30 s apart) from 2026-11-25 19:33 Toronto, for the feed logger. Has a `CANCELED` trip (17), `ADDED`+`DUPLICATED` pairs (04), `direction_id` 11 (10). Static is the same 2026-11-29 schedule, so trip IDs do **not** match. |
| `ltc/2026-11-30` | 02, 13 | 10 consecutive snapshots from Monday 2026-11-30 18:47 Toronto. **Trip IDs match** the static (the 2026-11-29 schedule, now in force): use it for joins and replays. Has timed waits (layovers) where LTC sets an untracked trip's departure to the timetabled arrival (02 at ARGYMAL1/ARGYMAL2), and early predictions at ordinary stops. |
| `ltc/2026-12-01-late` | 02 | 72 consecutive snapshots (about 30 s apart) from Tuesday 2026-12-01 23:44:57 to Wednesday 00:20:57 Toronto. **Trip IDs match** the static (the 2026-11-29 schedule). Every live trip has `start_date` 20261201 (the Tuesday service day), before and after midnight; trips starting after midnight have `start_time` past 24:00:00. Has trips crossing midnight (2314270) and timed wholly past 24:00:00 (2314235, 5–9 min late), and stale updates left at the start of a trip after the bus has passed (2314270, seqs 1–8). |
| `ltc/2026-12-23-night` | 02, 13 | One snapshot from Wednesday 2026-12-23 03:32:39 Toronto, while no bus runs (winter break, weekday timetable). **Trip IDs match** the static (the 2026-11-29 schedule). The feed is fresh and lists the day ahead (05:29 to 02:00), but only the trips LTC has changed: all 202 kept trips have `SKIPPED` stops and none has a vehicle. Vehicle Positions is empty. |

## `weather/`

ECCC city pages (`eccc-citypage-<identifier>.json`) fetched 2026-12-08 21:00 Toronto from MSC
GeoMet's OGC API (`https://api.weather.gc.ca/collections/citypageweather-realtime/items/<id>?f=json&lang=en`),
saved unedited. `on-137` is London (dry). `on-158` (Wunnummin Lake: snow from 17:00Z, "Risk of
freezing drizzle" from 18:00Z) and `bc-62` (White Rock: rain at 100 %) have the same format and
give real precipitation wording. sha256: `de9779a6…` on-137, `181ca4b8…` on-158, `190e5c4c…`
bc-62. The endpoint has no history: capture new pages on a day with the weather you need.

## Making a new set

```
pnpm rt:capture --snapshots 3                    # raw files into data/captures/ (gitignored)
pnpm fixtures:trim --routes 02,13 \
  --static data/captures/static/<sha256>.zip \
  --rt data/captures/rt/<stamp> [--rt …] \
  --out data/fixtures/ltc/<date>
```

The trim is deterministic: the same inputs give identical bytes.

## `timetables/`

Not in the repo. The schedule import is tested against a real student's timetable, which stays
private along with the tests that spell it out.
