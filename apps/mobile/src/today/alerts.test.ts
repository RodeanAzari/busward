import { AlertsResponse } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { alertsForTrips, MAX_ALERT_ROUTES, pageAt, routesToWatch, stopsToWatch } from './alerts';
import { at, CAMPUS, HOME, item, outbound, returnTrip, transfer, TRANSFER } from './fixtures';
import { viewCommute } from './view-model';

// §2.4 item 7: LTC alerts filtered to the user's routes only, and (founder 2026-12-04) to the
// stops where they get on or off.

const view = (c: Parameters<typeof viewCommute>[0], now = at('13:00')) =>
  viewCommute(c, [item], now);

describe('routesToWatch', () => {
  it('every leg of the planned bus, including after a transfer, and the backup', () => {
    const v = view(outbound({ primary: transfer }));
    expect(routesToWatch(stopsToWatch([v]))).toEqual(['02', '06', '13']);
  });

  it('the buses home and the last bus', () => {
    expect(routesToWatch(stopsToWatch([view(returnTrip())]))).toEqual(['02']);
  });

  it('leaves out skipped and finished commutes', () => {
    expect(stopsToWatch([view(outbound({ state: 'SKIPPED', primary: transfer }))]).size).toBe(0);
    expect(stopsToWatch([view(outbound({ primary: transfer }), at('15:00'))]).size).toBe(0);
  });

  it('the stops where the student gets on or off each route, not the ones in between', () => {
    const trips = stopsToWatch([view(outbound({ primary: transfer, backup: null }))]);
    expect(trips.get('13')).toEqual(new Set([HOME, TRANSFER]));
    expect(trips.get('06')).toEqual(new Set([TRANSFER, CAMPUS]));
  });

  it('each route once, sorted, at most the API limit', () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      view(
        outbound({
          backup: null,
          primary: {
            ...transfer,
            legs: transfer.legs.map((l) => ({ ...l, route_id: String(i + 10) })),
          },
        }),
      ),
    );
    const routes = routesToWatch(stopsToWatch(many));
    expect(routes).toHaveLength(MAX_ALERT_ROUTES);
    expect(routes).toEqual([...routes].sort());
    expect(new Set(routes).size).toBe(routes.length);
  });
});

describe('alertsForTrips', () => {
  const alert = (id: string, route_ids: string[], stop_ids: string[]) => ({
    id,
    header: 'STOP CLOSURE',
    description: '',
    cause: 'CONSTRUCTION',
    effect: 'NO_SERVICE',
    severity: 'INFO',
    starts_at: null,
    ends_at: null,
    route_ids,
    stop_ids,
  });
  const alerts = AlertsResponse.parse({
    as_of: '2026-11-26T13:29:45Z',
    alerts: [
      alert('route-wide', ['02', '13'], []),
      alert('my-home-stop', ['02'], [HOME]),
      alert('my-transfer', ['06'], [TRANSFER]),
      alert('elsewhere-on-my-route', ['02'], ['BASEWEL3', 'OXFOWHA2']),
      alert('my-stop-other-route', ['90'], [HOME]),
      alert('other-route', ['90'], []),
    ],
  });
  const ids = (trips: Parameters<typeof alertsForTrips>[1]) =>
    alertsForTrips(alerts, trips).map((a) => a.id);

  it('a whole-route alert, or one at a stop where the student gets on or off that route', () => {
    const trips = new Map([
      ['02', new Set([HOME, CAMPUS])],
      ['06', new Set([TRANSFER, CAMPUS])],
    ]);
    expect(ids(trips)).toEqual(['route-wide', 'my-home-stop', 'my-transfer']);
  });

  it('nothing for stops elsewhere on the route, or for routes the student does not ride', () => {
    expect(ids(new Map([['02', new Set(['NOWHERE'])]]))).toEqual(['route-wide']);
    expect(ids(new Map([['17', new Set([HOME])]]))).toEqual([]);
  });

  it('from the Today screen data: a transfer trip sees its transfer stop alert', () => {
    const trips = stopsToWatch([view(outbound({ primary: transfer, backup: null }))]);
    expect(ids(trips)).toEqual(['route-wide', 'my-transfer']);
  });

  it('nothing when there is no answer', () => {
    expect(alertsForTrips(undefined, new Map([['02', new Set([HOME])]]))).toEqual([]);
  });
});

describe('pageAt', () => {
  it('the page nearest the swipe position', () => {
    expect(pageAt(0, 300, 3)).toBe(0);
    expect(pageAt(149, 300, 3)).toBe(0);
    expect(pageAt(151, 300, 3)).toBe(1);
    expect(pageAt(600, 300, 3)).toBe(2);
  });

  it('stays on a real page when overscrolled or before layout', () => {
    expect(pageAt(-40, 300, 3)).toBe(0);
    expect(pageAt(2000, 300, 3)).toBe(2);
    expect(pageAt(500, 0, 3)).toBe(0);
    expect(pageAt(0, 300, 0)).toBe(0);
  });
});
