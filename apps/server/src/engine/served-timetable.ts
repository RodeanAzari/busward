// The timetable the planner tries first: without the stops LTC's current Trip Updates say are
// skipped (gtfs/skipped-stops.ts, CLAUDE.md §5.2 step 4). Built once per feed and timetable, so
// the nightly run shares it across students.

import type { TripUpdatesFeed } from '@busward/gtfs/rt';
import { withoutSkippedStops } from '@busward/gtfs/skipped-stops';
import type { Timetable } from '@busward/gtfs/timetable';

/** `fresh`: the latest Trip Updates, or null when there are none or they are stale (§5.5). */
export function createServedTimetable(
  fresh: () => TripUpdatesFeed | null,
): (tt: Timetable) => Timetable {
  let cache: { feed: TripUpdatesFeed; tt: Timetable; served: Timetable } | null = null;
  return (tt) => {
    const feed = fresh();
    if (feed === null) return tt;
    if (cache?.feed !== feed || cache.tt !== tt) {
      cache = { feed, tt, served: withoutSkippedStops(tt, feed) };
    }
    return cache.served;
  };
}
