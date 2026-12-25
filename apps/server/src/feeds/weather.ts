// Weather for the walk buffer (CLAUDE.md §2.4 F10, P2-5; DECISIONS 2026-12-08). The server
// fetches Environment and Climate Change Canada's city page for London from MSC GeoMet's OGC API
// (JSON) every 30 min; the app never calls ECCC. Nothing about any user is sent: the request is
// one fixed URL. Only the hourly forecast is kept, in memory. Weather is optional: when it is
// missing, stale or unreadable the engine plans without it (gtfs/weather.ts).
//
// ECCC's page says the city page data is updated at least hourly. The endpoint sends no ETag or
// Last-Modified (checked 2026-12-08), so polls are plain GETs; a forecast with the same issue
// time as the one held is skipped by the poller.

import {
  precipOf,
  usableForecast,
  type WeatherForecast,
  type WeatherHour,
} from '@busward/gtfs/weather';
import type { Clock } from '@busward/shared';
import { z } from 'zod';
import type { PollDelays, PolledFeed } from './poller.ts';

/** London (on-137) in the city page collection, English, as GeoJSON. Labelled experimental. */
export const ECCC_CITYPAGE_LONDON =
  'https://api.weather.gc.ca/collections/citypageweather-realtime/items/on-137?f=json&lang=en';

/** Twice per hourly update; 48 requests a day (ECCC asks to talk to them past one a second). */
export const WEATHER_DELAYS: PollDelays = { intervalMs: 30 * 60_000, maxBackoffMs: 2 * 3600_000 };

const instant = z.iso.datetime().transform((s) => Temporal.Instant.from(s));

const Hour = z.looseObject({
  timestamp: instant,
  condition: z.looseObject({ en: z.string() }),
  lop: z.looseObject({ value: z.looseObject({ en: z.number().min(0).max(100) }) }).optional(),
});

const CityPage = z.looseObject({
  properties: z.looseObject({
    identifier: z.literal('on-137'),
    hourlyForecastGroup: z.looseObject({
      timestamp: z.looseObject({ en: instant }),
      hourlyForecasts: z.array(z.unknown()).min(1),
    }),
  }),
});

export interface WeatherFeed extends PolledFeed {
  forecast: WeatherForecast;
}

/**
 * ECCC's city page Feature → the hourly forecast. Throws when the page or its hourly group is
 * not as expected; an hour that does not parse is dropped and counted in `rejected`.
 */
export function decodeWeather(bytes: Uint8Array): WeatherFeed {
  const page = CityPage.parse(JSON.parse(new TextDecoder().decode(bytes)));
  const group = page.properties.hourlyForecastGroup;
  const hours: WeatherHour[] = [];
  let rejected = 0;
  for (const raw of group.hourlyForecasts) {
    const h = Hour.safeParse(raw);
    if (!h.success) {
      rejected++;
      continue;
    }
    hours.push({
      at: h.data.timestamp,
      precip: precipOf(h.data.condition.en),
      chancePct: h.data.lop?.value.en ?? null,
    });
  }
  const issuedAt = group.timestamp.en;
  return { timestamp: issuedAt, rejected, forecast: { issuedAt, hours } };
}

export interface WeatherLog {
  warn(obj: object, msg: string): void;
  info(obj: object, msg: string): void;
}

/**
 * The forecast the engine may use now (null: none, or too old), from the poller's latest. Logs
 * once when it stops being usable and once when it is usable again, not on every call.
 */
export function createWeatherSource(deps: {
  latest: () => WeatherFeed | null;
  clock: Clock;
  log: WeatherLog;
}): () => WeatherForecast | null {
  let usable: boolean | null = null;
  return () => {
    const feed = deps.latest();
    const now = deps.clock();
    const fc = feed === null ? null : usableForecast(feed.forecast, now);
    const ok = fc !== null;
    if (ok !== usable) {
      const ageSecs =
        feed === null ? null : Math.floor(now.since(feed.forecast.issuedAt).total('seconds'));
      if (!ok && usable !== null) {
        deps.log.warn({ ageSecs }, 'weather: no usable forecast; walks get no weather buffer');
      } else if (ok) {
        deps.log.info({ ageSecs, hours: fc.hours.length }, 'weather: forecast in use');
      }
      usable = ok;
    }
    return fc;
  };
}
