import { AlertsResponse } from '@bustle/shared';
import { describe, expect, it } from 'vitest';
import { alertsForRoutes, MAX_ALERT_ROUTES, routesToWatch } from './alerts';
import { at, item, outbound, returnTrip, transfer } from './fixtures';
import { viewCommute } from './view-model';

// §2.4 item 7: LTC alerts filtered to the user's routes only.

const view = (c: Parameters<typeof viewCommute>[0], now = at('13:00')) =>
  viewCommute(c, [item], now);

describe('routesToWatch', () => {
  it('every leg of the planned bus, including after a transfer, and the backup', () => {
    const v = view(outbound({ primary: transfer }));
    expect(routesToWatch([v])).toEqual(['02', '06', '13']);
  });

  it('the buses home and the last bus', () => {
    expect(routesToWatch([view(returnTrip())])).toEqual(['02']);
  });

  it('leaves out skipped and finished commutes', () => {
    expect(routesToWatch([view(outbound({ state: 'SKIPPED', primary: transfer }))])).toEqual([]);
    expect(routesToWatch([view(outbound({ primary: transfer }), at('15:00'))])).toEqual([]);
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
    const routes = routesToWatch(many);
    expect(routes).toHaveLength(MAX_ALERT_ROUTES);
    expect(routes).toEqual([...routes].sort());
    expect(new Set(routes).size).toBe(routes.length);
  });
});

describe('alertsForRoutes', () => {
  const alerts = AlertsResponse.parse({
    as_of: '2026-11-26T13:29:45Z',
    alerts: [
      {
        id: 'a1',
        header: 'Detour on Richmond',
        description: 'Buses use Wellington.',
        cause: 'CONSTRUCTION',
        effect: 'DETOUR',
        severity: 'WARNING',
        starts_at: null,
        ends_at: null,
        route_ids: ['02', '13'],
        stop_ids: [],
      },
      {
        id: 'a2',
        header: 'Stop closed',
        description: '',
        cause: 'UNKNOWN_CAUSE',
        effect: 'NO_SERVICE',
        severity: 'INFO',
        starts_at: null,
        ends_at: null,
        route_ids: ['90'],
        stop_ids: ['ADELOSG1'],
      },
    ],
  });

  it('shows only alerts on a route the student rides', () => {
    expect(alertsForRoutes(alerts, ['02']).map((a) => a.id)).toEqual(['a1']);
    expect(alertsForRoutes(alerts, ['06'])).toEqual([]);
  });

  it('nothing when there is no answer', () => {
    expect(alertsForRoutes(undefined, ['02'])).toEqual([]);
  });
});
