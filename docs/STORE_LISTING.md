# Store listing and privacy answers (draft)

Draft for both stores, written 2026-12-23 from what the launch build does and SPEC §9, §11 and
§12. **Nothing here has been submitted or approved.** Founders approve the text and the privacy
answers; whoever submits re-checks each one against that build (SPEC §12.0) and against the
stores' current forms. Field limits and data-type definitions were read from Apple's and Google's
help pages on 2026-12-23.

Blocked until the founders have them: final name and bundle ID (Q1, H3), privacy policy, support
contact and public deletion page (H7), store accounts (H2).

## Listing text

| Field | Limit | Text |
|---|---|---|
| Name (both) | 30 | Busward: Class Bus Alerts |
| Subtitle (Apple) | 30 | Know when to leave for class |
| Short description (Google) | 80 | Get told when to leave for the bus to your Western classes. No account needed. |
| Promotional text (Apple) | 170 | New term? Import your timetable once and Busward tells you when to leave for each class, using live London bus times. |
| Keywords (Apple) | 100 bytes | london ontario,transit,commute,timetable,schedule,campus,student,university,leave,alarm,reminder |
| Category | | Navigation (second choice: Travel on Apple, Maps & Navigation on Google) |
| Price | | Free, no purchases, no ads |

**Full description** (both stores; limit 4,000)

> Busward tells you when to leave for the bus to class.
>
> Import your class timetable once and pick your home bus stop. Before each trip to campus you
> get an alert with the time to leave, the bus to take and a backup bus. You don't need to open
> the app each day.
>
> • Leave alerts: a heads-up, then "Leave now", timed to your walk to the stop
> • Live times: alerts follow London Transit's live bus data, and say so when only the timetable is available
> • A backup bus with every alert, and how late it would make you
> • "I missed it": one tap finds your next bus
> • The trip home: your next buses after your last class, and a warning before the last bus
> • More walking time when rain or snow is forecast
> • Knows term dates, reading week and holidays, so it stays quiet when you have no class
> • Skip a class, skip a day, or pause until a date
>
> For students at Western University in London, Ontario, who take the bus to campus.
>
> Your privacy: no account, name or email. Busward stores your bus stop, not your home address.
> Location is optional and used only while the app is open, to re-plan a trip from where you are.
> You can export or delete your data in the app at any time.
>
> Bus times are estimates and can be wrong. Busward can't tell when a bus is full.
>
> Busward is independent. It does not represent any government or public agency. Busward is not
> affiliated with or endorsed by London Transit Commission or Western University. Transit data
> provided by London Transit Commission under its Open Data Terms of Use:
> https://www.londontransit.ca/open-data/
> Weather data source: Environment and Climate Change Canada.

Left out on purpose: the live map (development builds only) and every unbuilt feature (Apple
2.3). Add the map if the founders turn it on for release, with "© OpenStreetMap contributors".

**Screenshots** (take from the release build in demo mode, at the sizes each store lists that
day): a leave alert on the lock screen; Today; trip detail with the backup; timetable import;
Stops with live times. Google also needs a 1024×500 feature graphic.

## What leaves the phone

The source for both forms. "Tied to the device" means stored under the random device ID.

| Data | Why | Kept | Tied to the device | Optional |
|---|---|---|---|---|
| Random device ID and hashed secret; push token | Sign requests, send alerts | Until deletion or 180 days inactive | Yes | No |
| Timetable (label, building, room, times), home stops, settings, skips | Plan trips | Same; classes 30 days past their end | Yes | No |
| Commute plans, notification log | Send each alert once | 30 days | Yes | No |
| "Was this alert right?" answers | Improve accuracy | 12 months, unlinked after 30 days | At first | Yes |
| Position during a trip, app open | Re-plan the trip | Only the latest; deleted when the trip ends, at most 24 h (nightly job) | Yes | Yes |
| Stop IDs near the student between classes | Offer a bus to the next class | For the request only, in memory | No | Yes |
| Crash reports (Sentry) | Fix crashes | Sentry's retention period | A random install ID from Sentry, not our device ID | No |

The timetable file itself never leaves the phone.

## Apple: App Privacy

**Tracking: No.** No data is used for tracking or advertising.

| Apple data type | From | Linked to the user | Purpose |
|---|---|---|---|
| Other User Content | Timetable, stops, settings, feedback | Yes | App Functionality |
| Precise Location | Position during a trip | Yes | App Functionality |
| Device ID | Random device ID, push token | Yes | App Functionality |
| Crash Data | Sentry | No | App Functionality |

- **For the founders: "linked".** SPEC §12.2 suggested "not linked to identity". Apple treats data
  as linked unless it is de-identified before collection, and ours is stored under a device ID.
  We hold no name or email, but "linked" is the safer answer, so this draft uses it.
- Location is listed even though it is optional: Apple requires it for data collected on an
  ongoing basis after one permission request.

## Google: Data safety

- Collects user data: **Yes**. Encrypted in transit: **Yes** (HTTPS only).
- Users can request deletion: **Yes**, in the app (Settings, "Delete my data"), plus the public
  page (H7).
- Shares data: **No**. Expo (push), Fly.io (hosting) and Sentry (crash reports) process it for us,
  which Google counts as service providers. A founder should confirm each one's terms say so.

| Google data type | Required | Processed only in memory | Purpose |
|---|---|---|---|
| Other user-generated content (timetable, feedback) | Yes | No | App functionality |
| Precise location | No | No (held until the trip ends) | App functionality |
| Approximate location | No | No | App functionality |
| Device or other IDs | Yes | No | App functionality |
| Crash logs | Yes | No | App functionality |

## Google: other declarations

| Form | Answer |
|---|---|
| Government apps | Not a government app. It relays public transit information from London Transit Commission's open data; the source link is in the description and in About |
| Ads | No |
| App access | No sign-in. Reviewer steps: `docs/REVIEW_NOTES.md`, "Demo mode" |
| Target audience | 18 and over (SPEC §9: not aimed at children). Founders to confirm, since some first-years are 17 |
| Content rating | Fill in the questionnaire in the console; no violence, gambling, chat or user-to-user content |
| Location | While in use only; no background location or foreground service |

## What the privacy policy must cover

Drafted 2026-12-23 in `site/privacy.html`, with `site/delete-my-data.html` and `site/support.html`.

The table above, plus: who runs Busward and how to reach them; that data is stored in Canada
(Fly.io, Toronto; backups in AWS Montreal) and by Sentry in the region chosen when the account is
opened; Expo, Apple and Google deliver the alerts; how to export and delete; and the date of the
last change.
