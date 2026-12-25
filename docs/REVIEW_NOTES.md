# Review notes

Notes for App Review and Google Play review (CLAUDE.md §12.1). Paste the "Demo mode" steps
into App Store Connect's review notes and Play Console's app access instructions. Re-check them
against the build before each submission and record each §12.0 release-gate run below.

## What the app does

Busward tells a student at Western University in London, Ontario, when to leave home for the bus
to their next class, using London Transit's open data. After setup it sends alerts without the
app being opened. No account or sign-in exists.

## Demo mode (no sign-in, works anywhere, any time)

A reviewer is not in London at class time, so the app includes a demo. It replays a real
recorded commute on the phone, moved to the reviewer's current time. It needs no network
connection, registers nothing and sends nothing to our server.

1. Install and open the app. The first screen is "Your bus, timed to your classes."
2. Tap **See a demo** (text link under "Get started").
3. The Today screen opens with a **Demo** label and a demo card at the top. Below it is the
   recorded commute: when to leave, the bus (Route 2), its live status and a backup bus.
4. Tap **Send test alert now**.
   - The first time, the app explains why it needs notifications. Tap **Continue**, then
     **Allow** in the system prompt.
   - A "Leave now" alert arrives within a few seconds, as it would on a real morning, e.g.
     "Leave now · Route 2 in 11 min from Dundas at Adelaide WB · backup 7:26 (17 min late)"
     (times differ: they follow your clock).
   - If you decline notifications, the same alert text is shown in the demo card instead.
5. The other tabs (Schedule, Stops, Settings) show the demo class, stop departures and settings.
   Changes you make there are kept only until you leave the demo.
6. To leave, tap **Leave demo** on the demo card, or **Leave demo** in Settings. The app returns
   to its normal start. Closing the app also ends the demo.

Times in the app are London, Ontario (Eastern) time, so they may differ from the clock on your
phone.

Demo mode can also be opened later from **Settings → Demo mode**.

Screen recording (30 s): TODO, add the link once a development build exists.

## Permissions

- Notifications: asked for only when the student turns on alerts in setup, or taps "Send test
  alert now" in the demo. The app works without them.
- Location: while the app is open only ("While using"), asked for after an explanation screen,
  either the first time a trip is about to start with the app open or from Settings, "Use my
  location on trips". Used to re-plan the leave time from where the student is. The app works
  without it. The demo never uses location.
- Photos: not used in this build.

## Contact

TODO: phone and email for the review team (founders, H2/H7).

## Release-gate runs (§12.0)

None yet.
