# Website plan

Delete this file and `docs/website-route.json` in the PR that finishes the site. Static HTML in `site/`,
no build tool, no analytics, no requests to other hosts. Assets ready: `site/fonts/` (Sora 700, Inter 400
and 600, open licence), `site/map.webp` (real London streets, 1500 x 580 units, credit "© OpenStreetMap
contributors" next to it).

**Look:** DESIGN.md "Grape" tokens. One bold element, the trip on the map; everything else quiet. No
uppercase labels, card grids, gradients, shadows, or arrows after link text.

**Home (`index.html`)**
1. Heading "Know when to leave for the bus", a short paragraph, "Coming to iPhone and Android". The app is
   in no store yet: no store badges. No email sign-up either (new personal data needs a founder).
2. Full-width map with an SVG over it (viewBox `0 0 1500 580`, points in `website-route.json`): the route
   from the home stop to campus solid, the part before it lighter, and a bus that moves along the line.
   Four moments below as a list, readable without JavaScript, each a button that moves the bus. A real
   trip, recorded Monday, November 30, 2026; keep these facts exact (`demo-data.json`):
   - 6:47 pm: alert "Leave in 5 min", "Route 2 at 7:03 from Dundas at Adelaide WB · on time · arrive NSC
     7:27". Bus 20 stops away.
   - 6:52 pm: alert "Leave now", "Route 2 in 11 min from Dundas at Adelaide WB · backup 7:26 (15 min
     late)". Bus 15 stops away.
   - 7:03 pm: the bus is due at the stop. The recording ended at 6:52, so say "due", not "arrived".
   - 7:27 pm: due at the building, 13 min before a 7:40 class.
   Motion once at load (first to second moment) and on tap; none with reduced motion. Scale the markers up
   on phones, where the map is about 390 px wide.
3. Setting up, three steps: import the timetable, pick a home stop, allow alerts.
4. When the day doesn't go to plan: late bus (an update when the leave time moves 3 min or more, or the bus
   changes), cancelled bus, "I missed it", no live data (timetable, and it says so), rain or snow (more
   walking time), no class (reading week, holidays), last bus home.
5. Screenshots from `docs/screenshots/`: map, where's my bus, stops. Don't use `today.png`: it shows the
   old "estimates for now" note.
6. What it stores and never asks for, linking to the privacy policy.

**Other pages:** `how-it-works.html` (saving the timetable, alerts, live against scheduled, limits),
`404.html`, and the three existing pages in the same header, footer and style, words unchanged. Also a
favicon and share image from the app icon, `robots.txt`, `sitemap.xml` (domain `floki.ca`).

**Facts for the copy:** defaults are 10 min before class, heads-up 10 min before leaving, 4 min walk; at
most 4 alerts a trip and 12 a day; free, no ads. Never "official"; the disclaimer goes word for word on
every page (`public-pages.test.ts` checks it).

**Checks:** extend `public-pages.test.ts` so every internal link and asset exists and nothing loads from
another host. Look at every page at 390 and 1440 px in a browser (`playwright-cli open
--browser=chromium`), with the keyboard and with JavaScript off.
