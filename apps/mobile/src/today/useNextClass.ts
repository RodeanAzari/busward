import type { ScheduleItem, TodayResponse } from '@busward/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSkips } from '../api/daily-hooks';
import { ApiClientError } from '../api/errors';
import { useScheduleItems, useSettings, useStops } from '../api/hooks';
import { api } from '../api/instance';
import { getNextTrip, nearbyRequest } from '../api/next-trip';
import type { Stop } from '../api/stop-search';
import { buildings } from '../campus/buildings';
import { academicCalendar } from '../campus/calendar';
import { useDemoActive } from '../demo/ui';
import type { LocationPermission } from '../location/consent';
import {
  currentPositionOnce,
  getLocationPermission,
  lastKnownPosition,
  NEAR_ME_TIMEOUT_MS,
  requestLocationPermission,
} from '../location/native';
import { setLocationPermission } from '../location/TripLocation';
import { locateForNearMe, nearestStops } from '../stops/near';
import {
  alreadyThere,
  awayFromCampus,
  laterClassNow,
  nextTripView,
  walkToBuilding,
  type NextTripView,
} from './next-class';

// "Next class from here" on Today (founder decisions 2026-12-08, 2026-12-09). Wires next-class.ts (tested)
// to the platform. A position is read once per check, used on the phone to decide "already
// there" and to rank nearby stops, then dropped: it is never put in state, a log or the query
// cache, and only stop ids with walk minutes are sent (api/next-trip.ts). Location is used only
// if already granted, or after the student taps "Plan from where I am" (§8: at the moment of
// need). Never in demo mode.

/** While a trip is shown, ask again this often for fresh live times. */
const REFRESH_MS = 60_000;

export type NextClassState =
  | { kind: 'idle' }
  | { kind: 'finding' }
  /** Near the class building already: nothing is shown. */
  | { kind: 'there' }
  /** `away`: off campus by position, or the student said so; Today then hides the trip home. */
  | { kind: 'trip'; view: NextTripView; away: boolean }
  | { kind: 'error' };

type Source = 'auto' | 'button' | 'ask';

const campus = buildings.map((b) => ({ lat: b.lat, lon: b.lon }));

const buildingAt = (code: string) => {
  const b = buildings.find((x) => x.code.toUpperCase() === code.toUpperCase());
  return b === undefined ? undefined : { lat: b.lat, lon: b.lon };
};

function warn(error: unknown) {
  // Never a position or a stop in a log (§8): the error's name only.
  if (__DEV__) console.warn('Next class trip failed', error instanceof Error ? error.name : '');
}

export function useNextClass(today: TodayResponse | undefined, now: number, active: boolean) {
  const items = useScheduleItems().data?.items;
  const skips = useSkips().data?.skips;
  const settings = useSettings().data;
  const stops = useStops().data?.stops;
  const demo = useDemoActive();
  const commuteItemIds = useMemo(
    () =>
      new Set((today?.commutes ?? []).filter((c) => c.kind === 'outbound').map((c) => c.item_id)),
    [today],
  );
  // Recomputed each minute with `now`; only the id is used to restart.
  const item =
    demo || today === undefined
      ? null
      : laterClassNow({
          items,
          skips,
          homeGapMin: settings?.home_gap_min,
          pausedUntil: settings?.paused_until,
          calendar: academicCalendar,
          date: today.date,
          commuteItemIds,
          now,
        });
  const [state, setState] = useState<NextClassState>({ kind: 'idle' });
  const [permission, setPermission] = useState<LocationPermission | null>(null);
  const lastSource = useRef<Source | null>(null);
  const run = useRef(0);

  const check = (cls: ScheduleItem, source: Source, list: readonly Stop[] | undefined) => {
    const token = ++run.current;
    lastSource.current = source;
    const done = (s: NextClassState) => {
      if (run.current === token) setState(s);
    };
    setState((s) => (s.kind === 'trip' ? s : { kind: 'finding' }));
    void (async () => {
      const p = await getLocationPermission();
      setPermission(p);
      // "auto" never prompts; "button" uses location only if already granted; "ask" may prompt.
      let here: { lat: number; lon: number } | null = null;
      if (list !== undefined && (p === 'granted' || source === 'ask')) {
        const found = await locateForNearMe({
          getPermission: () => Promise.resolve(p),
          requestPermission: async () => {
            const asked = await requestLocationPermission();
            setLocationPermission(asked);
            setPermission(asked);
            return asked;
          },
          currentPosition: currentPositionOnce,
          lastKnownPosition,
          timeout: () =>
            new Promise((resolve) => {
              setTimeout(resolve, NEAR_ME_TIMEOUT_MS);
            }),
        });
        if (found.kind === 'found') here = found.here;
      }
      const building = buildingAt(cls.building_code);
      const walk = here === null || building === undefined ? null : walkToBuilding(here, building);
      // Only the automatic check hides the card; a student who says they are not on campus is
      // shown the bus anyway.
      if (source === 'auto' && walk !== null && alreadyThere(walk)) {
        done({ kind: 'there' });
        return;
      }
      const body =
        here === null || list === undefined ? null : nearbyRequest(nearestStops(list, here));
      // Without a position (or a stop near it) the automatic check waits for the button.
      if (source === 'auto' && body === null) {
        done({ kind: 'idle' });
        return;
      }
      const r = await getNextTrip(api, cls.id, body ?? { from: 'home' });
      // A tap on "I'm not on campus" is taken at its word; the automatic check goes by position.
      const away = source !== 'auto' || (here !== null && awayFromCampus(here, campus));
      done({ kind: 'trip', view: nextTripView(r, body === null ? 'home' : 'nearby', walk), away });
    })().catch((error: unknown) => {
      warn(error);
      // Outside the window or no longer on today's plan: show nothing until the next check.
      const gone = error instanceof ApiClientError && error.status === 409;
      done(gone ? { kind: 'there' } : { kind: 'error' });
    });
  };

  // A new class (or none): start again, with the automatic check if location is granted. Runs
  // only when the class, focus or stop list changes, not on every render.
  const itemId = item?.id ?? null;
  const stopsReady = stops !== undefined;
  useEffect(() => {
    run.current++;
    lastSource.current = null;
    setState({ kind: 'idle' });
    if (item !== null && active && stopsReady) check(item, 'auto', stops);
  }, [itemId, active, stopsReady]);

  // Fresh live times while a trip is shown and the screen is in front.
  const showing = state.kind === 'trip';
  useEffect(() => {
    if (!showing || !active || item === null) return;
    const t = setInterval(() => {
      const source = lastSource.current;
      // A refresh never prompts.
      if (source !== null) check(item, source === 'ask' ? 'button' : source, stops);
    }, REFRESH_MS);
    return () => {
      clearInterval(t);
    };
  }, [showing, active, itemId]);

  return {
    item,
    state,
    /** Off campus while a later class's bus is shown: the trip home is hidden. */
    away: item !== null && state.kind === 'trip' && state.away,
    /** Location could still be asked for: offer "Plan from where I am". */
    canAskLocation: permission === 'undetermined' || permission === 'denied',
    notOnCampus: () => {
      if (item !== null) check(item, 'button', stops);
    },
    useLocation: () => {
      if (item !== null) check(item, 'ask', stops);
    },
  };
}
