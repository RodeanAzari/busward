<p align="center">
  <img src="apps/mobile/assets/icon.png" alt="Busward app icon" width="96">
</p>

<h1 align="center">Busward</h1>

<p align="center">
  A commute alarm for students who take the bus to Western University in London, Ontario.<br>
  Add your classes once. Your phone tells you when to leave.
</p>

---

Before each trip to campus, Busward sends an alert such as "Leave in 10 min · Route 2 at 8:49". The
time follows London Transit's live data: if the bus is late the alert moves, and if it is cancelled
Busward picks another one. You don't need to open the app or start a trip.

| Today | Map | Where's my bus |
|---|---|---|
| <img src="docs/screenshots/today.png" alt="Today: leave in 4 minutes for Route 2 at 7:03, with a backup bus and the trip home" width="240"> | <img src="docs/screenshots/map.png" alt="Map: the live bus, the home stop and the route to campus" width="240"> | <img src="docs/screenshots/wheres-my-bus.png" alt="Where's my bus: 15 minutes and 20 stops away, with the stops in between" width="240"> |

| Your trip | Stops | Schedule |
|---|---|---|
| <img src="docs/screenshots/trip.png" alt="A trip step by step: leave home, board, get off, arrive 10 minutes before class" width="240"> | <img src="docs/screenshots/stops.png" alt="The next buses from the home stop, live and scheduled" width="240"> | <img src="docs/screenshots/schedule.png" alt="Classes by day, with the bus to campus and the bus home" width="240"> |

_The app's own screens, rendered in a browser with a made-up student and bus data recorded on
30 November 2026. The Map and "Where's my bus" are only in development builds for now._

## Status

Not in the app stores yet. The app runs as an Android development build, and the server is live. An
iPhone build waits on an Apple Developer account. [`docs/PROGRESS.md`](docs/PROGRESS.md) has the
current state, and [`docs/FOUNDER_TODO.md`](docs/FOUNDER_TODO.md) lists what is left before launch.

## What it does

- **Reads your timetable** from a PDF of Draft My Schedule, or you type your classes in.
- **Plans each trip** from your stop to the right stop for your building, including the walk at both
  ends and one transfer if needed. It knows term dates, reading weeks and holidays.
- **Watches the bus** every 30 seconds and sends a heads-up, a "leave now", and an update only when
  something changes.
- **Recovers** when you miss the bus: tap "I missed it" and it plans the next one.
- **Gets you home**, with the buses after your last class and a warning before the last one.
- **Allows for weather** by adding walking time for rain, snow and freezing rain.
- **Shows how often a bus runs late**, once it has seen enough trips to say so.

When there is no live data, alerts use the timetable and say so.

## How it works

```mermaid
flowchart LR
  LTC["London Transit<br>timetable + live feeds"] --> Poller
  ECCC["Environment Canada<br>forecast"] --> Poller
  subgraph Server["Server (one Node process)"]
    Poller --> Monitor
    Planner["Planner<br>nightly, and when classes change"] --> Monitor["Monitor<br>every 30 s"]
    Monitor --> Notifier
    API
  end
  Server <--> DB[(PostgreSQL)]
  Notifier --> Expo["Expo Push"] --> App["Mobile app"]
  App <--> API
```

1. The **planner** works out the day's trips from each student's classes and the timetable.
2. The **poller** fetches London Transit's live feeds once for everyone.
3. The **monitor** compares each planned trip with the live data and decides whether to send
   anything. Its state is in the database, so a restart does not repeat or lose an alert.

The transit logic in `packages/gtfs` is pure functions, tested by replaying recorded London Transit
data.

## Repository

| Path | Contents |
|---|---|
| `apps/mobile` | The app: Expo, React Native, Expo Router |
| `apps/server` | The API and background workers: Fastify, PostgreSQL, Drizzle |
| `packages/gtfs` | Timetable loading, trip search, live data, alert logic |
| `packages/campus` | Buildings, the stops that serve them, the academic calendar |
| `packages/shared` | API types and time utilities |
| `data` | Campus data and recorded transit data for tests |
| `design` | Design reference screens |
| `site` | Privacy policy, support and data deletion pages (drafts) |
| `docs` | Spec, decisions and plans |

## Getting started

You need [Node](https://nodejs.org) 26.13 or later, [pnpm](https://pnpm.io) 12, Docker, and
[gitleaks](https://github.com/gitleaks/gitleaks/releases) 8.19 or later (a commit hook uses it to
block secrets). On Windows, work inside WSL.

**Server**

```sh
pnpm i
cp .env.example .env
pnpm db:up          # PostgreSQL in Docker, on port 5433
pnpm db:migrate
pnpm gtfs:refresh   # downloads and loads the London Transit timetable; takes a minute or so
pnpm dev:server     # http://localhost:3000/v1/status
```

The local server does not poll live data unless you set `POLLER_ENABLED=true` and `POLLER_CONTACT`
in `.env`. Leave it off for ordinary work, because only one process should poll London Transit.

**App**

```sh
pnpm dev:mobile     # scan the code with Expo Go
```

Expo Go runs the demo only: tap "See a demo" on the first screen to replay a recorded trip. Push
alerts and the map need a development build; see [`CLAUDE.md`](CLAUDE.md).

## Checks

Run these before every commit:

```sh
pnpm typecheck && pnpm lint && pnpm test
```

The database tests use `TEST_DATABASE_URL` from `.env` and are skipped without it. Before a merge,
`pnpm audit --audit-level high` and a gitleaks scan must pass too.

## Privacy

There is no account, and Busward does not ask for your name, email or student number. It stores your
bus stop, not your address. Location is optional, is used only while the app is open, and the last
position is deleted when the trip ends. You can export or delete your data from the app. There are no
analytics or advertising trackers. The full rules are in [`docs/SPEC.md`](docs/SPEC.md) §9 and §10,
and the latest review is in [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md).

## Documentation

| Read | For |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Working rules, commands, and known traps. Start here to contribute |
| [`docs/SPEC.md`](docs/SPEC.md) | The full product and engineering spec |
| [`docs/BUILD_PLAN.md`](docs/BUILD_PLAN.md) | Milestones and what counts as done |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | What was decided, when and why |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Colours, type and components |
| [`docs/SERVICES.md`](docs/SERVICES.md) | Outside services and who holds each account |

## Data and credits

- Transit data provided by London Transit Commission under its
  [Open Data Terms of Use](https://www.londontransit.ca/open-data/).
- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the ODbL.
- Weather data from Environment and Climate Change Canada.

Busward is not affiliated with or endorsed by London Transit Commission or Western University.

## Licence

No licence has been granted. All rights reserved.
