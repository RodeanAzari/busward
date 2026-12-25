// Timetables for the planner (CLAUDE.md §5.2). Built from the archived zip of the feed version
// in force on a date (the same bytes and validation as the loader), cached per version, so a
// day's timetable is built once and shared by every student.

import { versionFor } from '@busward/gtfs/service';
import { parseStaticZip } from '@busward/gtfs/static';
import { indexFeed, timetableOn, type FeedIndex, type Timetable } from '@busward/gtfs/timetable';
import type { Db } from '../db/insert-rows.ts';
import { listFeedVersions, type LoadedVersion } from '../feeds/static-loader.ts';

export interface DayTimetable {
  version: LoadedVersion;
  timetable: Timetable;
}

export interface Timetables {
  /** The timetable for `date` from the version in force; null if no loaded version covers it. */
  forDate(date: Temporal.PlainDate): Promise<DayTimetable | null>;
}

/** Keep the indexes of this many versions (today's and the next one, around a switch). */
const MAX_VERSIONS = 2;

export function createTimetables(db: Db): Timetables {
  const indexes = new Map<number, FeedIndex>();
  const days = new Map<string, Timetable>();

  async function indexFor(version: LoadedVersion & { sha256: string }): Promise<FeedIndex> {
    const cached = indexes.get(version.id);
    if (cached !== undefined) return cached;
    const res = await db.query<{ zip: Buffer }>(
      'select zip from static_feed_archive where sha256 = $1',
      [version.sha256],
    );
    const zip = res.rows[0]?.zip;
    if (zip === undefined) {
      throw new Error(`static feed version ${String(version.id)} is loaded but not archived`);
    }
    const index = indexFeed(parseStaticZip(new Uint8Array(zip)));
    indexes.set(version.id, index);
    while (indexes.size > MAX_VERSIONS) {
      const oldest = indexes.keys().next().value;
      if (oldest === undefined) break;
      indexes.delete(oldest);
      for (const k of days.keys()) if (k.startsWith(`${String(oldest)}|`)) days.delete(k);
    }
    return index;
  }

  return {
    async forDate(date) {
      const versions = await listFeedVersions(db);
      const version = versionFor(versions, date);
      if (version === null) return null;
      const key = `${String(version.id)}|${date.toString()}`;
      let timetable = days.get(key);
      if (timetable === undefined) {
        const sha = await db.query<{ sha256: string }>(
          'select sha256 from feed_versions where id = $1',
          [version.id],
        );
        const sha256 = sha.rows[0]?.sha256;
        if (sha256 === undefined) return null; // deleted between the two queries
        timetable = timetableOn(await indexFor({ ...version, sha256 }), date);
        // Only a few dates are ever in use (today, maybe tomorrow); drop the rest.
        if (days.size >= 4) days.clear();
        days.set(key, timetable);
      }
      return { version, timetable };
    },
  };
}
