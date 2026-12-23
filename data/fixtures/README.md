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

A founder's own Western timetable (founder permission 2026-12-04), for the schedule import
(CLAUDE.md §6). Unlike the LTC sets, these are whole files, not trimmed.

| File | What it is |
|---|---|
| `draft-my-schedule-2026.pdf` | Draft My Schedule "Printer Friendly" PDF, Fall/Winter 2026, saved 2026-07-22. Byte-for-byte as downloaded. No name or student number. |
| `draft-my-schedule-current-2026.htm` | The "My Current Schedule" page saved from a browser on 2026-12-03 (page only; its `timetable_files/` stylesheets were not kept). **Two edits:** the student's name in "Class List for …" is replaced with "Student  Example", and the draft's `version_id` (twice) with `000000`. Nothing else changed. |
| `draft-my-schedule-firefox-android-2026.pdf` | The same "My Current Schedule" page printed to PDF by Firefox for Android (Print → Save as PDF) on 2026-12-04, the day after the `.htm` was saved: `Producer (Skia/PDF m149)`, 7 pages (weekly grids on 1–3, class list on 4–7). **One edit:** the student's name in "Class List for …" on page 4 is replaced with "First Last". The title is drawn in a subset Type3 font that has no glyphs for "Student Example", so the placeholder uses glyphs the font already has. The page's content stream (object 126) was inflated, the name's twelve `Td`/`Tj` pairs replaced with ten for "First Last" (advances from the font's `/Widths`), the stream deflated again, its `/Length` fixed, and every later offset in the xref table and `startxref` shifted by the size change. Nothing else changed (the font keeps glyphs for single letters the name used, which spell nothing). Checked afterwards: every xref offset points at its object, the reader finds "Class List for First Last - Fall/Winter 2026", and no trace of the name is left in the raw file, in any decompressed stream (as Latin-1 or UTF-16), in the text of any page or form, in the metadata, or in the images (logos and the chat button only). |
| `draft-my-schedule-chrome-android-2026.mht` | The same page saved as a web page by Chrome for Android on 2026-12-05. MHTML from Blink: the page's HTML first, unencoded (`Content-Transfer-Encoding: binary`), then its stylesheets and three images (the Draft My Schedule and Western logos and the chat button). **One edit:** the student's name in "Class List for …" is replaced with "Student  Example". The page has no `version_id`. Checked afterwards: no trace of the name anywhere in the file. |

The `.pdf` from the site and the `.htm` were saved months apart, so they differ slightly; all
three list the same sections. The Firefox PDF, the Chrome page and the `.htm` were saved within two days and give the
same classes.
