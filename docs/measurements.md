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

## Skipped stops, alerts and the overnight feed (2026-12-23)

- **Overnight feed (two snapshots, 03:32 and 03:33 Toronto, 2026-12-23):** the Trip Updates and
  Alerts headers advanced 30 s, so the feed is live at that hour (03:00 itself not captured; one
  night only). Trip Updates listed 893 trips of that service date, 05:29 to 02:00, none with a
  vehicle; 889 had `SKIPPED` stops (1,547 in all). The timetable has 3,099 trips that day: only
  changed trips are listed. All 893 matched it by `trip_id`, and 46,190 of 46,194 stops matched by
  sequence and `stop_id`. Of 29 route and stop pairs with a skip, 26 were skipped by every
  timetabled trip calling there (exceptions 02 and 10 at HIGBDUN2, 04 at OXFOHIG3).
- **Alerts are not evidence of a closed stop** (committed fixtures, 2026-11-24 to 12-02; for each
  route and stop an active alert names, trips skipping / trips serving it, summed over the ten
  sets): `NO_SERVICE` 1,222 / 106; header "STOP CLOSURE" with another effect 616 / 0; `DETOUR`
  603 / 358; `REDUCED_SERVICE` 103 / 2,102. `DETOUR` alerts name replacement stops (02 at
  HIGBDUN2, TEGEDUN2), and an open-ended closure outlives the closure: at 17:03 on 2026-12-02 all
  29 listed route 02 trips served DUNDWEL2 with alert 62235 still active.
- **Skips can end during the day.** Same trips and stops, 14:59 to 17:15 on 2026-12-02 (route
  02): 78 stayed skipped, 37 became served (DUNDWEL2, WELLDUN3). Route 13, 14:00 to 16:54: 336
  stayed skipped, none became served, 46 were newly skipped.

## Bus observations logged in production (read 2026-12-24)

`rt_observations`: 2.15 M rows, 303 MB (whole database 402 MB of 5 GB). From 2026-12-04, about
129,000 rows per weekday, 92,000 per Saturday, 69,000 per Sunday; 1,953 stops on a weekday. Only
2026-12-04 to 12-09 were class days; all of it is one static version.

- **Observations per scheduled departure** (route, direction, stop, time; 2026-12-05 to 12-23):
  weekday median 13, 94 % have 10 or more; Saturday and Sunday median 3.
- **Per hour of the day instead** (sample below): weekday median 26, 85 % have 20 or more;
  Saturday and Sunday median 6, none has 20.
- **Lateness on weekdays:** median 1.5 min, 16 % over 5 min, 4 % over 10 min, the same in the last
  class days and in exams (2026-12-23 was lower, 12 %). Over 5 min peaks at 31 % for 16:00–17:00;
  by route it runs from 42 % (90) to 2 % (28).
- **Does the past predict the future?** On a tenth of stops (204 stops, 213,842 rows), 2026-12-07 to
  12-11 against 12-14 to 12-18, for "over 5 min late" (Brier score, lower is better): same hour
  0.1265, same departure 0.1289, same route and stop 0.1364, one overall figure 0.1428. Against
  12-21 to 12-23 the order is the same. So group by route, direction, stop and hour.
- **How far off:** hours that were late 40–60 % of the time in the first week were late 41 % in the
  second; 60–80 % became 54 %; 80–100 % became 72 %. High figures overstate, more so on few
  observations, so show rough words or "about 1 in 3", not exact percentages.
- **As a time estimate** the past helps little: median error 88 s against 108 s for the timetable.
- "Late" is LTC's last prediction before the bus left, not a measured departure. January class
  weeks have not been measured; rerun after two of them.

**Wording and earlier-bus rule** (same sample, groups with 20 or more observations; 10 weekdays from
2026-12-07 to 12-18 against 12-21 to 12-23, and 7 weekdays against the next 6):

- Smoothing with 10 typical trips gave the best or near-best Brier score both times (0.1013 against
  0.1048 raw; 0.1182 against 0.1203). In the 7-day test, groups worded "1 in 10", "1 in 5", "1 in 3",
  "about half" and "more than half" were then late 8, 16, 28, 47 and 77 % of the time.
- Groups where at least 20 % of past buses were over 10 min late were 6 % of all groups. Their later
  buses were over 10 min late 17 % of the time, against 2 to 3 % for the rest.

**Nightly count at full size** (2026-12-24, this machine, Postgres 18, `work_mem` 4 MB): 5.3 M made-up
observations on the real 2026-11-11 timetable, 33 weekdays counted, took 22 s and gave 49,815 groups.
Production has not been timed yet.
