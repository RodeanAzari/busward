// pnpm rt:replay <dir> --trip <id> --from <stop> --to <stop> [--walk 4] [--campus-walk 5]
//   [--class <ISO instant>] [--heads-up 10] [--until <ISO instant>] [--static <zip>]
// Replays captured Trip Updates (a fixture set, or data/captures/rt) through the live monitor
// on a fake clock and prints every notification it would send (CLAUDE.md §5.6).
// The commute is one bus from the capture itself, timed by LTC's own scheduled_time (no static
// feed matches today's live trip_ids yet: PROGRESS.md). Names come from <dir>/static.zip or
// --static when given.

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed } from '@busward/gtfs/timetable';
import { namesFrom } from '../engine/monitor-loop.ts';
import {
  formatMessage,
  loadSnapshots,
  optionFromFeed,
  pollsFrom,
  replay,
} from '../engine/replay.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    trip: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    walk: { type: 'string', default: '4' },
    'campus-walk': { type: 'string', default: '5' },
    class: { type: 'string' },
    'heads-up': { type: 'string', default: '10' },
    until: { type: 'string' },
    static: { type: 'string' },
  },
});

function fail(msg: string): never {
  console.error(msg);
  console.error(
    'usage: pnpm rt:replay <dir> --trip <id> --from <stop_id> --to <stop_id> [--walk 4]\n' +
      '  [--campus-walk 5] [--class <ISO instant>] [--heads-up 10] [--until <ISO instant>]\n' +
      '  [--static <zip>]',
  );
  process.exit(1);
}

function minutes(name: string, text: string): number {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0 || n > 120) fail(`--${name} must be whole minutes, 0 to 120`);
  return n;
}

function instant(name: string, text: string): Temporal.Instant {
  try {
    return Temporal.Instant.from(text);
  } catch {
    fail(`--${name} must be an ISO instant such as 2026-11-26T00:45:00Z`);
  }
}

const [dirArg] = positionals;
if (dirArg === undefined || positionals.length > 1) fail('give exactly one snapshot folder');
if (values.trip === undefined || values.from === undefined || values.to === undefined) {
  fail('--trip, --from and --to are required');
}
// pnpm runs this from apps/server; paths are relative to where the command was typed.
const cwd = process.env.INIT_CWD ?? process.cwd();
const dir = resolve(cwd, dirArg);

const snapshots = await loadSnapshots(dir);
const option = optionFromFeed(snapshots, {
  tripId: values.trip,
  fromStopId: values.from,
  toStopId: values.to,
  walkMin: minutes('walk', values.walk),
  campusWalkMin: minutes('campus-walk', values['campus-walk']),
});
const lastLeg = option.legs.at(-1);
if (lastLeg === undefined) fail('no legs');
// Default: arriving with the planner's default 10 min to spare (§5.1 arrive_buffer_min).
const classStartAt =
  values.class === undefined
    ? lastLeg.arriveAt.add({ minutes: option.to.walkMin + 10 })
    : instant('class', values.class);

const staticPath =
  values.static === undefined ? join(dir, 'static.zip') : resolve(cwd, values.static);
const names = namesFrom(
  existsSync(staticPath)
    ? indexFeed(parseStaticZip(new Uint8Array(await readFile(staticPath))))
    : undefined,
);

const polls = pollsFrom(
  snapshots,
  values.until === undefined ? {} : { until: instant('until', values.until) },
);
const result = replay({
  polls,
  commutes: [
    {
      id: 'replay',
      watch: { primary: option, backup: null, classStartAt },
      headsUpMin: minutes('heads-up', values['heads-up']),
      quietHours: null,
      building: 'class',
    },
  ],
  names,
});

console.log(
  `${String(snapshots.length)} snapshots, ${String(polls.length)} polls ` +
    `${polls[0]?.now.toString() ?? ''} to ${polls.at(-1)?.now.toString() ?? ''}`,
);
for (const m of result.messages) console.log(formatMessage(m));
console.log(`final state: ${result.states.get('replay')?.phase ?? 'unknown'}`);
