import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { weatherBuffer } from '@busward/gtfs/weather';
import { NO_LIVE } from '@busward/gtfs/live';
import { initialPollerState, nextDelayMs, pollOnce } from './poller.ts';
import {
  createWeatherSource,
  decodeWeather,
  ECCC_CITYPAGE_LONDON,
  WEATHER_DELAYS,
  type WeatherFeed,
} from './weather.ts';

// Real ECCC city pages captured 2026-12-08 21:00 Toronto from MSC GeoMet's OGC API (the same URL
// as ECCC_CITYPAGE_LONDON with another identifier), unedited: London (on-137, dry), Wunnummin
// Lake (on-158, snow from 17:00Z with "Risk of freezing drizzle" from 18:00Z), White Rock BC
// (bc-62, rain at 100 % from 10:00Z). See data/fixtures/README.md.
const fixture = (id: string) =>
  new Uint8Array(
    readFileSync(
      new URL(`../../../../data/fixtures/weather/eccc-citypage-${id}.json`, import.meta.url),
    ),
  );
const asLondon = (id: string) =>
  new TextEncoder().encode(
    new TextDecoder().decode(fixture(id)).replace(`"identifier":"${id}"`, '"identifier":"on-137"'),
  );

describe('decodeWeather (real ECCC city pages)', () => {
  it('London: 24 hours from the 20:30Z issue, none with precipitation', () => {
    const w = decodeWeather(fixture('on-137'));
    expect(w.timestamp.toString()).toBe('2026-12-08T20:30:00Z');
    expect(w.forecast.issuedAt).toBe(w.timestamp);
    expect(w.rejected).toBe(0);
    expect(w.forecast.hours).toHaveLength(24);
    expect(w.forecast.hours[0]).toEqual({
      at: Temporal.Instant.from('2026-12-09T02:00:00Z'),
      precip: null,
      chancePct: 0,
    });
    expect(w.forecast.hours.every((h) => h.precip === null)).toBe(true);
  });

  it('reads kinds and likelihoods (another station, same format)', () => {
    const w = decodeWeather(asLondon('on-158'));
    const byHour = new Map(w.forecast.hours.map((h) => [h.at.toString(), h]));
    expect(byHour.get('2026-12-09T16:00:00Z')).toMatchObject({ precip: 'snow', chancePct: 40 });
    expect(byHour.get('2026-12-09T17:00:00Z')).toMatchObject({ precip: 'snow', chancePct: 80 });
    expect(byHour.get('2026-12-09T18:00:00Z')).toMatchObject({
      precip: 'freezing',
      chancePct: 80,
    });
    const rain = decodeWeather(asLondon('bc-62')).forecast.hours;
    expect(rain.find((h) => h.at.toString() === '2026-12-09T10:00:00Z')).toMatchObject({
      precip: 'rain',
      chancePct: 100,
    });
  });

  it('refuses a page for another place (the request names London only)', () => {
    expect(() => decodeWeather(fixture('on-158'))).toThrow();
  });

  it('throws on a page without its hourly forecast, or not JSON', () => {
    const page = JSON.parse(new TextDecoder().decode(fixture('on-137'))) as {
      properties: Record<string, unknown>;
    };
    delete page.properties.hourlyForecastGroup;
    expect(() => decodeWeather(new TextEncoder().encode(JSON.stringify(page)))).toThrow();
    expect(() => decodeWeather(new TextEncoder().encode('<html>'))).toThrow();
  });

  it('drops an hour that does not parse and counts it', () => {
    const page = JSON.parse(new TextDecoder().decode(fixture('on-137'))) as {
      properties: { hourlyForecastGroup: { hourlyForecasts: Record<string, unknown>[] } };
    };
    const first = page.properties.hourlyForecastGroup.hourlyForecasts[0];
    if (first === undefined) throw new Error('no hours');
    first.timestamp = 'soon';
    const w = decodeWeather(new TextEncoder().encode(JSON.stringify(page)));
    expect(w.rejected).toBe(1);
    expect(w.forecast.hours).toHaveLength(23);
  });
});

describe('from the real feed to a buffer', () => {
  // A walk to the stop at 12:10–12:15 Toronto (17:10–17:15Z) in the on-158 snow, from the
  // forecast issued 21:00Z the evening before.
  const option = {
    legs: [
      {
        tripId: 't',
        routeId: 'r',
        serviceDate: Temporal.PlainDate.from('2026-12-09'),
        fromStopId: 'A',
        toStopId: 'B',
        fromSeq: 1,
        toSeq: 2,
        departAt: Temporal.Instant.from('2026-12-09T17:15:00Z'),
        arriveAt: Temporal.Instant.from('2026-12-09T17:40:00Z'),
      },
    ],
    from: { stopId: 'A', walkMin: 4 },
    to: { stopId: 'B', walkMin: 3 },
  };
  const fc = decodeWeather(asLondon('on-158')).forecast;
  it('fresh enough: snow on both walks, freezing drizzle risk not reached until 18:00Z', () => {
    expect(
      weatherBuffer(fc, option, NO_LIVE, Temporal.Instant.from('2026-12-09T08:00:00Z')),
    ).toEqual({ precip: 'snow', homeMin: 1, campusMin: 1 });
  });
  it('more than 18 h after issue: nothing', () => {
    expect(
      weatherBuffer(fc, option, NO_LIVE, Temporal.Instant.from('2026-12-09T15:00:01Z')),
    ).toBeNull();
  });
});

describe('polling ECCC', () => {
  it('every 30 min; after errors 1 h, then at most 2 h', () => {
    expect(nextDelayMs(0, WEATHER_DELAYS)).toBe(30 * 60_000);
    expect(nextDelayMs(1, WEATHER_DELAYS)).toBe(60 * 60_000);
    expect(nextDelayMs(2, WEATHER_DELAYS)).toBe(120 * 60_000);
    expect(nextDelayMs(9, WEATHER_DELAYS)).toBe(120 * 60_000);
  });
  it('the LTC feeds keep 30 s and a 5 min cap', () => {
    expect(nextDelayMs(0)).toBe(30_000);
    expect(nextDelayMs(9)).toBe(5 * 60_000);
  });

  it('one plain GET of the London page with the poller User-Agent; a bad page keeps the last', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let body: Uint8Array = fixture('on-137');
    const state = initialPollerState<WeatherFeed>();
    const warnings: string[] = [];
    const deps = {
      name: 'weather',
      url: ECCC_CITYPAGE_LONDON,
      decode: decodeWeather,
      fetcher: (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return Promise.resolve(new Response(body, { status: 200 }));
      },
      clock: () => Temporal.Instant.from('2026-12-09T02:00:00Z'),
      userAgent: 'Busward/0.1 (test)',
      log: { info: () => undefined, warn: (_o: object, msg: string) => warnings.push(msg) },
      onFeed: () => Promise.resolve(),
      delays: WEATHER_DELAYS,
    };
    expect(await pollOnce(state, deps)).toBe(30 * 60_000);
    expect(calls[0]?.url).toBe(
      'https://api.weather.gc.ca/collections/citypageweather-realtime/items/on-137?f=json&lang=en',
    );
    expect(calls[0]?.init.headers).toEqual({ 'User-Agent': 'Busward/0.1 (test)' });
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
    const held = state.latest;
    expect(held?.forecast.hours).toHaveLength(24);

    body = new TextEncoder().encode('{"type":"Feature"}');
    expect(await pollOnce(state, deps)).toBe(60 * 60_000);
    expect(state.latest).toBe(held);
    expect(warnings).toEqual(['weather poll failed']);
  });
});

describe('createWeatherSource', () => {
  const feed = decodeWeather(fixture('on-137')); // issued 2026-12-08T20:30Z
  function source(latest: WeatherFeed | null, now: string) {
    const logs: string[] = [];
    let clockNow = Temporal.Instant.from(now);
    let held = latest;
    const get = createWeatherSource({
      latest: () => held,
      clock: () => clockNow,
      log: {
        info: (_o, msg) => logs.push(`info ${msg}`),
        warn: (_o, msg) => logs.push(`warn ${msg}`),
      },
    });
    return {
      get,
      logs,
      set: (f: WeatherFeed | null, t: string) => {
        held = f;
        clockNow = Temporal.Instant.from(t);
      },
    };
  }

  it('nothing polled yet: null, and no warning at start-up', () => {
    const s = source(null, '2026-12-08T21:00:00Z');
    expect(s.get()).toBeNull();
    expect(s.logs).toEqual([]);
  });

  it('fresh: the forecast; past 18 h: null, warned once; fresh again: said once', () => {
    const s = source(feed, '2026-12-08T21:00:00Z');
    expect(s.get()).toBe(feed.forecast);
    s.set(feed, '2026-12-09T14:30:01Z');
    expect(s.get()).toBeNull();
    expect(s.get()).toBeNull();
    s.set(feed, '2026-12-08T22:00:00Z');
    expect(s.get()).toBe(feed.forecast);
    expect(s.logs).toEqual([
      'info weather: forecast in use',
      'warn weather: no usable forecast; walks get no weather buffer',
      'info weather: forecast in use',
    ]);
  });
});
