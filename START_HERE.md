# Bustle handoff: start here

Everything a Claude Code session needs to build Bustle, the class-commute app for Western
students.

## What is in this folder

| Path | What it is |
|---|---|
| `CLAUDE.md` | The project rules: product, architecture, data sources, engine, coding, privacy and security standards, store requirements. Claude Code reads it automatically at the repo root |
| `docs/BUILD_PLAN.md` | Ordered milestones with tasks and "done when" checks. Launch build first, then Phase 2 and 3 |
| `docs/DESIGN.md` | Colours, type, components, navigation, and which screen ships in which phase |
| `docs/DECISIONS.md` | What has been decided so far, and by whom |
| `docs/OPEN_QUESTIONS.md` | What still needs a founder, and what must be verified during the build |
| `design/screens/` | 26 reference screens as plain HTML. Open `index.html` |
| `design/screenshots/` | The same 26 screens as PNG |

## How to use it

1. Create an empty git repository and copy the contents of this folder into its root.
2. Read `docs/OPEN_QUESTIONS.md` and answer Q1–Q4. The first milestone needs them.
3. Open Claude Code in the repository and paste the kickoff prompt below.
4. Work one milestone per session. Start each new session with: "Read CLAUDE.md and
   docs/BUILD_PLAN.md, then continue with milestone M_."

## Kickoff prompt

```
Read CLAUDE.md, docs/BUILD_PLAN.md, docs/DESIGN.md, docs/DECISIONS.md and
docs/OPEN_QUESTIONS.md in full before doing anything else.

Then:
1. Tell me in a few lines what you understand the launch build (Phase 1) to be, and what
   you will not build yet.
2. List the items under "What only a human can supply" that block milestones M0 to M2,
   and ask me for them.
3. Once I have answered, do milestone M0 only. Follow its task list, run the checks, and
   finish with the reporting template from the build plan.

Rules for this and every session: build in milestone order; never start Phase 2 or 3
work early, even where a design screen exists; never invent LTC data shapes, timetable
formats or building data; ask before adding a paid service or a native dependency; and
do not report anything as done without running the checks.
```

## What to have ready

These come from people, not from Claude, and several take calendar time:

- Apple Developer and Google Play accounts (start today; Google may require a 14-day closed
  test with 12 testers before you can publish)
- A hosting account, a domain and a support email address
- Five or more real Draft My Schedule timetables, as PDF and as screenshots, names removed
- A checked list of campus buildings with their codes, and this year's term dates
- A privacy policy

## What to expect

- The launch build (milestones M0 to M10) is about two weeks of work for two people with
  Claude Code. It is the alert loop only: import a schedule, get told when to leave.
- The map, trip planner, coffee and food stops, partner deals and ads are Phase 2. Ride mode
  is Phase 3. They are specified and designed here, but each has a gate in the build plan.
- A public listing takes longer than the code: store review, the Play test period and the
  privacy policy are the usual delays.
