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

## Making a new set

```
pnpm rt:capture --snapshots 3                    # raw files into data/captures/ (gitignored)
pnpm fixtures:trim --routes 02,13 \
  --static data/captures/static/<sha256>.zip \
  --rt data/captures/rt/<stamp> [--rt …] \
  --out data/fixtures/ltc/<date>
```

The trim is deterministic: the same inputs give identical bytes.
