import type { TodayResponse } from '@busward/shared';
import { useEffect, useRef, useState } from 'react';
import { useSkips } from '../api/daily-hooks';
import { useScheduleItems, useSettings } from '../api/hooks';
import { useSkipPlan } from '../api/today';
import { buildings } from '../campus/buildings';
import { academicCalendar } from '../campus/calendar';
import { useDemoActive } from '../demo/ui';
import { currentPositionOnce, getLocationPermission, NEAR_ME_TIMEOUT_MS } from '../location/native';
import { awayFromCampus, returnToSkipWhenAway } from './next-class';
import type { CommuteView } from './view-model';

// The trip home of a student who is not on campus (founder decision 2026-12-09). Once every
// class of a block has started, a student the phone finds away from campus is not going home
// from there: the trip home is skipped with the same request as the Skip button, so its alerts
// stop and the server learns nothing a manual skip would not tell it. Only while Today is in
// front, only with location already granted (never prompts), only on a fresh position (a last
// known fix may be from before the student left), and never in demo mode. The position is used
// for this one comparison and dropped: never stored, logged or sent.

const campus = buildings.map((b) => ({ lat: b.lat, lon: b.lon }));

async function freshPosition() {
  return Promise.race([
    currentPositionOnce().catch(() => null),
    new Promise<null>((resolve) => {
      setTimeout(() => {
        resolve(null);
      }, NEAR_ME_TIMEOUT_MS);
    }),
  ]);
}

/** Whether this screen skipped a trip home just now (Today says why). */
export function useSkipReturnWhenAway(
  today: TodayResponse,
  next: CommuteView | null,
  now: number,
  active: boolean,
): boolean {
  const items = useScheduleItems().data?.items;
  const skips = useSkips().data?.skips;
  const settings = useSettings().data;
  const demo = useDemoActive();
  const skip = useSkipPlan();
  const [skipped, setSkipped] = useState(false);
  // One check per trip home each time Today comes to the front.
  const checked = useRef(new Set<string>());

  const planId = demo
    ? null
    : returnToSkipWhenAway({
        items,
        skips,
        homeGapMin: settings?.home_gap_min,
        pausedUntil: settings?.paused_until,
        calendar: academicCalendar,
        date: today.date,
        commute: next,
        now,
      });

  useEffect(() => {
    if (!active) {
      checked.current.clear();
      return;
    }
    if (planId === null || checked.current.has(planId)) return;
    checked.current.add(planId);
    void (async () => {
      if ((await getLocationPermission()) !== 'granted') return;
      const here = await freshPosition();
      if (here === null || !awayFromCampus(here, campus)) return;
      skip.mutate(planId, {
        onSuccess: () => {
          setSkipped(true);
        },
        // The trip home stays as it was: "leave now" may have gone out meanwhile (409).
        onError: (error) => {
          if (__DEV__) console.warn('Skip trip home failed', error.name);
        },
      });
    })().catch((error: unknown) => {
      if (__DEV__) console.warn('Away check failed', error instanceof Error ? error.name : '');
    });
  }, [planId, active]);

  return skipped;
}
