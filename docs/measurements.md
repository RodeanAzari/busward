# Measurements

Durable results measured on real data. Append-only (newest last); not loaded automatically.
Decisions taken from these live in `DECISIONS.md`.

## Server memory (#11, real 2026-11-29 zip)

The smallest container that holds two feed versions (as around a feed switch) is 352 MB; host
peaks of 500–750 MB are the GC using spare RAM. 512 MB is the estimated minimum for the whole
server; confirm on the deployed container (H1).

## Live prediction accuracy (raw capture 2026-12-02)

- Trips with a bus named but not yet started are labelled live. On 13:22–16:06 of 2026-12-02
  (about 600 such trips) they were as accurate as trips under way: 5 min ahead, median error
  44 s, 83 % within 2 min (timetable: 53 %). Trips with no bus named never differed from the
  timetable (8.5 M stop readings) and are shown as scheduled.
- LTC predictions lean early: at 30 min ahead, buses left a median 1–2 min after the
  prediction. One not-yet-started route 13 trip (2317821) was predicted 68 min late, apparently
  carried over from the bus's previous trip, and left close to on time. Reliability stats should
  measure both.

## Captures on this machine

- **Raw capture 2026-12-02** (git-ignored, 1.4 GB): the whole live feed every 30 s, 13:22–18:57
  Toronto with no gaps, `data/captures/rt/2026-12-02T18-22-03Z` … `T23-57-03Z` (plus
  23:45–01:15 the night before). Static in force: `data/captures/static/22d69ea7….zip`. A
  heavy-delay day (route 02 up to 97 min late), mid-route cancellations (13, 94, 90, 106) and a
  route 13 detour from 14:13. Cut fixtures from it with `pnpm fixtures:trim`.
- **First matched set:** fixture `ltc/2026-11-30` (routes 02 and 13, ten evening snapshots);
  every live trip (479 of 479) matched the 2026-11-29 zip.
- Overnight: captures stop at 01:15 Toronto, so whether LTC's header advances 02:00–05:30 is
  not known (feed health treats that window as quiet).

## Vehicle occupancy (committed Vehicle Positions fixtures, 2026-11-24 to 12-02)

165 snapshots, 1,532 positions, mostly midday and evening. `occupancy_status`:
MANY_SEATS_AVAILABLE 958, EMPTY 539, FEW_SEATS_AVAILABLE 18, STANDING_ROOM_ONLY 12, FULL 4,
CRUSHED_STANDING_ROOM_ONLY 1. `occupancy_percentage` comes in 20 % steps. Crowded readings
(few seats or worse) were 2.3 %; a morning-peak capture is needed before judging P2-2.

## Last-bus warning window (real 2026-11-29 zip, 87 home stops 0.8–5 km from campus)

Share of students warned (last bus leave-by 30–120 min after the last class): weekday class
ending 21:00 1 %, 22:00 22 %; Saturday 21:00 13 %, 22:00 30 %; Sunday 19:00 10 %, 21:00 67 %,
22:00 56 %. Weekday last buses leave campus 22:00–01:30; Sunday 19:00–23:59.
