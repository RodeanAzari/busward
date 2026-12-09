// Weather buffer (CLAUDE.md §2.4 F10, BUILD_PLAN P2-5; DECISIONS 2026-12-08). When the hourly
// forecast for London expects rain, snow or freezing rain while the student walks to the stop or
// from the campus stop to class, the monitor adds minutes to that walk: an earlier leave time and
// a later arrival. Pure: the caller passes the forecast (server/src/feeds/weather.ts) and time.
//
// Rules (defaults to be signed off by the founders; no user data on walking in weather yet):
// - An hour counts when ECCC gives its likelihood of precipitation as at least MIN_CHANCE_PCT
//   (ECCC's own "Medium" and "High"; 40 % and below is "Low") and its wording names a kind.
// - Each forecast hour covers [hour, hour + 1 h). A walk counts the worst kind among the hours it
//   overlaps. The walk to the stop is [leave_at, departure]; the campus walk is the last
//   `to.walkMin` minutes before door arrival. Times are instants, so DST and service past
//   midnight need no special case.
// - Extra minutes per walk = ceil(walk × WALK_EXTRA_PCT / 100): rain 10 %, snow 25 %, freezing
//   rain 50 %. A 4 min walk gets +1 in rain or snow and +2 in freezing rain.
// - No forecast, one issued more than FORECAST_MAX_AGE_SECS (18 h) ago, or hours it does not cover:
//   no adjustment. Weather never blocks or delays an alert (§2.1).
// - Decided once per commute: the buffer follows the latest forecast until the first alert for
//   the commute goes out, then it is fixed (`told.weather`) for the rest of the commute, so a
//   forecast that changes between polls never moves a leave time the student was told (§5.4).
//
// Not done: "prefer less walking in bad weather" when choosing the bus. Plans are chosen at
// 03:00 and the monitor only switches buses when one breaks; preferring a shorter walk would
// need the forecast in daily planning and a re-plan when it changes (DECISIONS 2026-12-08).

import { forecast, type Watch, type WatchOption } from './forecast.ts';
import type { LiveIndex } from './live.ts';
import type { MonitorState, StepInput, StepResult } from './monitor-message.ts';

export type Precip = 'rain' | 'snow' | 'freezing';

export interface WeatherHour {
  /** Start of the forecast hour. */
  readonly at: Temporal.Instant;
  /** What falls, from the forecast's wording; null when none is named. */
  readonly precip: Precip | null;
  /** Likelihood of precipitation, percent; null when the forecast gives none. */
  readonly chancePct: number | null;
}

export interface WeatherForecast {
  /** When ECCC issued the hourly forecast. */
  readonly issuedAt: Temporal.Instant;
  readonly hours: readonly WeatherHour[];
}

/** Extra walking minutes for one commute, and why. Stored in `told.weather`. */
export interface WeatherBuffer {
  readonly precip: Precip;
  /** Added to the walk to the boarding stop. */
  readonly homeMin: number;
  /** Added to the walk from the campus stop to the building. */
  readonly campusMin: number;
}

/** ECCC's "Medium" likelihood starts here (its "Low" runs to 40 %). */
export const MIN_CHANCE_PCT = 60;
/**
 * A forecast issued longer ago than this is not used. ECCC issues the public forecast a few times
 * a day; the longest normal gap is overnight (London's was issued 15:30 on 2026-12-08, the next
 * is expected around 05:00), so 18 h allows that gap plus one missed issue. Older means our
 * polling has failed for hours.
 */
export const FORECAST_MAX_AGE_SECS = 18 * 3600;
export const HOUR_SECS = 3600;
/** Extra walking time, percent of the walk, rounded up to whole minutes. */
export const WALK_EXTRA_PCT: Readonly<Record<Precip, number>> = {
  rain: 10,
  snow: 25,
  freezing: 50,
};
const SEVERITY: Readonly<Record<Precip, number>> = { rain: 1, snow: 2, freezing: 3 };

/** The worse of two kinds (null: none). */
export function worse(a: Precip | null, b: Precip | null): Precip | null {
  if (a === null) return b;
  if (b === null) return a;
  return SEVERITY[b] > SEVERITY[a] ? b : a;
}

/**
 * The kind of precipitation ECCC's English condition names, worst first: "Chance of rain showers
 * or flurries" is snow, "Periods of light snow. Risk of freezing drizzle" is freezing.
 */
export function precipOf(condition: string): Precip | null {
  const c = condition.toLowerCase();
  if (/freezing|ice pellets/.test(c)) return 'freezing';
  if (/snow|flurr|blizzard/.test(c)) return 'snow';
  if (/rain|shower|drizzle|thunder|hail/.test(c)) return 'rain';
  return null;
}

/** The forecast if recent enough to use at `now`, else null. */
export function usableForecast(
  fc: WeatherForecast | null,
  now: Temporal.Instant,
): WeatherForecast | null {
  if (fc === null) return null;
  return now.since(fc.issuedAt).total('seconds') > FORECAST_MAX_AGE_SECS ? null : fc;
}

/** Worst precipitation expected in [from, to) (a point when equal); null if none or unknown. */
export function precipDuring(
  fc: WeatherForecast,
  from: Temporal.Instant,
  to: Temporal.Instant,
): Precip | null {
  const end = Temporal.Instant.compare(to, from) > 0 ? to : from.add({ seconds: 1 });
  let worst: Precip | null = null;
  for (const h of fc.hours) {
    if (h.precip === null || h.chancePct === null || h.chancePct < MIN_CHANCE_PCT) continue;
    const overlaps =
      Temporal.Instant.compare(h.at, end) < 0 &&
      Temporal.Instant.compare(h.at.add({ seconds: HOUR_SECS }), from) > 0;
    if (overlaps) worst = worse(worst, h.precip);
  }
  return worst;
}

/** Extra minutes for a walk of `walkMin` in `precip`. */
export function extraWalkMin(walkMin: number, precip: Precip | null): number {
  if (precip === null || walkMin <= 0) return 0;
  return Math.ceil((walkMin * WALK_EXTRA_PCT[precip]) / 100);
}

/** The buffer for walking `option` as forecast now; null when no walk needs one. */
export function weatherBuffer(
  fc: WeatherForecast | null,
  option: WatchOption,
  live: LiveIndex,
  now: Temporal.Instant,
): WeatherBuffer | null {
  const usable = usableForecast(fc, now);
  if (usable === null) return null;
  const f = forecast(option, live);
  const home = precipDuring(usable, f.leaveAt, f.departAt);
  const campus = precipDuring(
    usable,
    f.doorArrivalAt.subtract({ seconds: option.to.walkMin * 60 }),
    f.doorArrivalAt,
  );
  const homeMin = extraWalkMin(option.from.walkMin, home);
  const campusMin = extraWalkMin(option.to.walkMin, campus);
  const precip = worse(homeMin > 0 ? home : null, campusMin > 0 ? campus : null);
  return precip === null ? null : { precip, homeMin, campusMin };
}

/**
 * The buffer for this commute now: fixed once the student has been told about it, else from the
 * latest forecast (see the rules at the top).
 */
export function commuteBuffer(
  state: MonitorState,
  watch: Pick<Watch, 'primary'>,
  fc: WeatherForecast | null,
  live: LiveIndex,
  now: Temporal.Instant,
): WeatherBuffer | null {
  if (state.told !== null) return state.told.weather ?? null;
  return weatherBuffer(fc, watch.primary, live, now);
}

/** The option with the buffer added to its walks. */
export function withBuffer(o: WatchOption, b: WeatherBuffer | null): WatchOption {
  if (b === null) return o;
  return {
    ...o,
    from: { ...o.from, walkMin: o.from.walkMin + b.homeMin },
    to: { ...o.to, walkMin: o.to.walkMin + b.campusMin },
  };
}

/** The watch with the buffer added to every option's walks (for GET /v1/today). */
export function bufferedWatch<W extends Pick<Watch, 'primary' | 'backup'>>(
  watch: W,
  b: WeatherBuffer | null,
): W {
  if (b === null) return watch;
  return {
    ...watch,
    primary: withBuffer(watch.primary, b),
    backup: watch.backup && withBuffer(watch.backup, b),
  };
}

/**
 * Run one monitor step (`run`: step, stepWithPosition or missed) with the buffer added to every
 * option's walks, alternatives included. Returns the watch with the stored walks (the buffer
 * never rewrites the plan) and records the buffer behind a new alert in `told.weather`.
 */
export function stepWithWeather(
  state: MonitorState,
  watch: Watch,
  input: StepInput,
  buffer: WeatherBuffer | null,
  run: (state: MonitorState, watch: Watch, input: StepInput) => StepResult,
): StepResult {
  let r: StepResult;
  if (buffer === null) {
    r = run(state, watch, input);
  } else {
    const originals = new Map<WatchOption, WatchOption>();
    const add = (o: WatchOption): WatchOption => {
      const a = withBuffer(o, buffer);
      originals.set(a, o);
      return a;
    };
    const finder = input.findAlternative;
    const buffered: Watch = {
      ...watch,
      primary: add(watch.primary),
      backup: watch.backup && add(watch.backup),
    };
    r = run(state, buffered, {
      ...input,
      ...(finder === undefined
        ? {}
        : {
            findAlternative: (after, exclude) => {
              const o = finder(after, exclude);
              return o === null ? null : add(o);
            },
          }),
    });
    const restore = (o: WatchOption) => originals.get(o) ?? o;
    r = {
      ...r,
      watch:
        r.watch === buffered
          ? watch
          : {
              ...r.watch,
              primary: restore(r.watch.primary),
              backup: r.watch.backup && restore(r.watch.backup),
            },
    };
  }
  const told = r.state.told;
  if (told === null || told === state.told) return r;
  return { ...r, state: { ...r.state, told: { ...told, weather: buffer } } };
}
