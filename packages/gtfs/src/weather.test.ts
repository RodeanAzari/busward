import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AcademicCalendar, ScheduleItem } from './day.ts';
import { NO_LIVE } from './live.ts';
import {
  forecast,
  INITIAL_STATE,
  missed,
  step,
  type MonitorState,
  type StepInput,
  type Watch,
} from './monitor.ts';
import { alternativeFinder, planDay } from './plan.ts';
import { stepWithPosition } from './position.ts';
import { parseStaticZip } from './static.ts';
import { indexFeed, timetableOn } from './timetable.ts';
import {
  commuteBuffer,
  extraWalkMin,
  FORECAST_MAX_AGE_SECS,
  precipDuring,
  precipOf,
  stepWithWeather,
  usableForecast,
  weatherBuffer,
  type Precip,
  type WeatherBuffer,
  type WeatherForecast,
} from './weather.ts';

// The real route 2 commute of monitor.test.ts and position.test.ts (schedule in force from
// 2026-11-29, fixture ltc/2026-11-25), Monday 2026-11-30, class 9:30, home DUNDADE2 (walk 4 min),
// campus NATSCI (walk 3 min): primary 2314240 departs 8:38, so leave_at 8:33 and heads-up 8:23.
// With snow during the walk to the stop the walk is 4 + ceil(4 × 25 %) = 5 min: leave_at 8:32.
//
// Forecast hours below copy the shape and wording of the real ECCC city page fixtures in
// data/fixtures/weather (hour starts on the UTC hour, likelihood in percent).

const index = indexFeed(
  parseStaticZip(
    new Uint8Array(
      readFileSync(new URL('../../../data/fixtures/ltc/2026-11-25/static.zip', import.meta.url)),
    ),
  ),
);
const DAY = Temporal.PlainDate.from('2026-11-30');
const hm = (h: number, m = 0) => (h * 60 + m) * 60;
const calendar: AcademicCalendar = {
  terms: [
    { start: Temporal.PlainDate.from('2026-11-29'), end: Temporal.PlainDate.from('2027-02-06') },
  ],
  closures: [],
};
const HOMES = [{ stopId: 'DUNDADE2', walkMin: 4 }];
const CAMPUS = [{ stopId: 'NATSCI', walkMin: 3 }];

function plan() {
  const item: ScheduleItem = {
    id: 'c',
    buildingCode: 'NS',
    weekdays: [1],
    startSecs: hm(9, 30),
    endSecs: hm(10, 20),
    firstDate: DAY,
    lastDate: DAY,
    intervalWeeks: 1,
    exdates: [],
    kind: 'class',
  };
  const day = planDay(timetableOn(index, DAY), {
    items: [item],
    calendar,
    overrides: { skips: [], pausedUntil: null },
    homes: HOMES,
    campusStops: new Map([['NS', CAMPUS]]),
    buildings: new Map(),
    settings: { arriveBufferMin: 10, homeGapMin: 180 },
  });
  const c = day.commutes[0];
  if (c?.kind !== 'outbound' || c.status !== 'PLANNED') throw new Error('expected a plan');
  return c;
}

/** Local Toronto time on `date` (default the commute's day). */
const at = (hms: string, date = '2026-11-30') =>
  Temporal.PlainDateTime.from(`${date}T${/^\d:/.test(hms) ? `0${hms}` : hms}`)
    .toZonedDateTime('America/Toronto')
    .toInstant();
const clock = (i: Temporal.Instant | undefined) =>
  i?.toZonedDateTimeISO('America/Toronto').toPlainTime().toString() ?? null;

const p = plan();
const WATCH: Watch = {
  primary: p.primary,
  backup: p.backup?.option ?? null,
  classStartAt: at('9:30'),
};
const findAlternative = alternativeFinder(timetableOn(index, DAY), HOMES, CAMPUS);
const PLAIN = forecast(WATCH.primary, NO_LIVE);

/** A forecast issued at `issued` (local) with the given hours (local start → wording, %). */
function fc(
  hours: readonly (readonly [string, string, number])[],
  issued = '4:00',
  date = '2026-11-30',
): WeatherForecast {
  return {
    issuedAt: at(issued, date),
    hours: hours.map(([start, condition, chance]) => ({
      at: at(start, date),
      precip: precipOf(condition),
      chancePct: chance,
    })),
  };
}
/** Every hour of the morning with the same wording. */
const allMorning = (condition: string, chance: number) =>
  fc(['5:00', '6:00', '7:00', '8:00', '9:00', '10:00'].map((h) => [h, condition, chance] as const));
const SNOW = allMorning('Periods of light snow', 80);
const CLEAR = allMorning('Mainly cloudy', 0);

describe('the fixtures used here', () => {
  it('are the real route 2 plan', () => {
    expect(WATCH.primary.legs[0]?.tripId).toBe('2314240');
    expect(WATCH.primary.from).toMatchObject({ stopId: 'DUNDADE2', walkMin: 4 });
    expect(WATCH.primary.to).toMatchObject({ stopId: 'NATSCI', walkMin: 3 });
    expect(clock(PLAIN.departAt)).toBe('08:38:00');
    expect(clock(PLAIN.leaveAt)).toBe('08:33:00');
    // The campus walk ends at door arrival, before the 9:20 target (class − 10 min buffer).
    expect(Temporal.Instant.compare(PLAIN.doorArrivalAt, at('9:20'))).toBeLessThanOrEqual(0);
    expect(Temporal.Instant.compare(PLAIN.doorArrivalAt, at('9:00'))).toBeGreaterThan(0);
  });
});

describe('precipOf: ECCC wording (from the real city page fixtures and a whole-country pull)', () => {
  const cases: [string, Precip | null][] = [
    ['Mainly cloudy', null],
    ['A mix of sun and cloud', null],
    ['Fog', null],
    ['Rain', 'rain'],
    ['Chance of showers', 'rain'],
    ['Rain at times heavy', 'rain'],
    ['Chance of flurries', 'snow'],
    ['Periods of light snow', 'snow'],
    ['Snow and blowing snow', 'snow'],
    ['Chance of rain showers or flurries', 'snow'],
    ['Periods of wet snow mixed with rain', 'snow'],
    ['Mainly cloudy. Risk of snow squalls', 'snow'],
    ['Periods of light snow. Risk of freezing drizzle', 'freezing'],
    ['Periods of rain mixed with snow. Risk of freezing rain', 'freezing'],
    ['Chance of flurries. Risk of freezing drizzle', 'freezing'],
  ];
  it.each(cases)('%s → %s', (condition, expected) => {
    expect(precipOf(condition)).toBe(expected);
  });
});

describe('precipDuring: each forecast hour covers [hour, hour + 1 h)', () => {
  const snowAt = (start: string, chance = 80) => fc([[start, 'Snow', chance]]);
  it('a walk inside the snowy hour counts', () => {
    expect(precipDuring(snowAt('8:00'), at('8:33'), at('8:38'))).toBe('snow');
  });
  it('the next hour does not cover an earlier walk, nor the previous hour a later one', () => {
    expect(precipDuring(snowAt('9:00'), at('8:33'), at('8:38'))).toBeNull();
    expect(precipDuring(snowAt('7:00'), at('8:33'), at('8:38'))).toBeNull();
  });
  it('precipitation starting mid-walk counts (the walk spans the hour boundary)', () => {
    expect(precipDuring(snowAt('9:00'), at('8:55'), at('9:05'))).toBe('snow');
    expect(precipDuring(snowAt('8:00'), at('8:55'), at('9:05'))).toBe('snow');
  });
  it('a walk ending exactly on the hour does not reach the next hour; one starting on it does', () => {
    expect(precipDuring(snowAt('9:00'), at('8:50'), at('9:00'))).toBeNull();
    expect(precipDuring(snowAt('9:00'), at('9:00'), at('9:05'))).toBe('snow');
    expect(precipDuring(snowAt('8:00'), at('9:00'), at('9:05'))).toBeNull();
  });
  it('a zero-length walk is the instant itself', () => {
    expect(precipDuring(snowAt('8:00'), at('8:59:59'), at('8:59:59'))).toBe('snow');
    expect(precipDuring(snowAt('8:00'), at('9:00'), at('9:00'))).toBeNull();
  });
  it('needs at least 60 % (ECCC "Medium"); 40 % "Low" does not count', () => {
    expect(precipDuring(snowAt('8:00', 40), at('8:33'), at('8:38'))).toBeNull();
    expect(precipDuring(snowAt('8:00', 59), at('8:33'), at('8:38'))).toBeNull();
    expect(precipDuring(snowAt('8:00', 60), at('8:33'), at('8:38'))).toBe('snow');
  });
  it('takes the worst kind across the hours of the walk', () => {
    const f = fc([
      ['8:00', 'Rain', 90],
      ['9:00', 'Chance of flurries. Risk of freezing drizzle', 60],
    ]);
    expect(precipDuring(f, at('8:50'), at('9:10'))).toBe('freezing');
    expect(precipDuring(f, at('8:50'), at('8:59'))).toBe('rain');
  });
  it('an hour without a likelihood does not count', () => {
    const f: WeatherForecast = {
      issuedAt: at('4:00'),
      hours: [{ at: at('8:00'), precip: 'snow', chancePct: null }],
    };
    expect(precipDuring(f, at('8:33'), at('8:38'))).toBeNull();
  });
  it('after midnight: the forecast hour on the next calendar date covers the walk', () => {
    const f = fc([['0:00', 'Snow', 90]], '20:00', '2026-12-01');
    expect(precipDuring(f, at('0:10', '2026-12-01'), at('0:20', '2026-12-01'))).toBe('snow');
    expect(precipDuring(f, at('23:50'), at('23:59'))).toBeNull();
  });
  it('DST days: hours are instants, so 3:00 EDT on 2027-03-14 is the 07:00 UTC hour', () => {
    const utcHour = (iso: string): WeatherForecast => ({
      issuedAt: Temporal.Instant.from('2027-03-14T00:00:00Z'),
      hours: [{ at: Temporal.Instant.from(iso), precip: 'snow', chancePct: 80 }],
    });
    // Spring forward: local 3:10–3:20 EDT = 07:10–07:20 UTC.
    const from = at('3:10', '2027-03-14');
    expect(from.toString()).toBe('2027-03-14T07:10:00Z');
    expect(precipDuring(utcHour('2027-03-14T07:00:00Z'), from, at('3:20', '2027-03-14'))).toBe(
      'snow',
    );
    expect(
      precipDuring(utcHour('2027-03-14T08:00:00Z'), from, at('3:20', '2027-03-14')),
    ).toBeNull();
    // Fall back: the second 1:30 (EST) on 2027-11-07 is 06:30 UTC, not the first (05:30 UTC).
    const second = Temporal.ZonedDateTime.from(
      '2027-11-07T01:30:00-05:00[America/Toronto]',
    ).toInstant();
    expect(precipDuring(utcHour('2027-11-07T06:00:00Z'), second, second)).toBe('snow');
    expect(precipDuring(utcHour('2027-11-07T05:00:00Z'), second, second)).toBeNull();
  });
});

describe('extraWalkMin: rain 10 %, snow 25 %, freezing 50 % of the walk, rounded up', () => {
  it.each([
    [4, 'rain', 1],
    [4, 'snow', 1],
    [4, 'freezing', 2],
    [10, 'snow', 3],
    [10, 'rain', 1],
    [30, 'rain', 3],
    [7, 'freezing', 4],
    [0, 'snow', 0],
  ] as const)('%i min in %s → +%i', (walk, precip, extra) => {
    expect(extraWalkMin(walk, precip)).toBe(extra);
  });
  it('no precipitation, no extra', () => {
    expect(extraWalkMin(12, null)).toBe(0);
  });
});

describe('usableForecast: a forecast more than 18 h old is not used', () => {
  const f = fc([], '4:00');
  it('up to the limit it is', () => {
    expect(usableForecast(f, at('4:00').add({ seconds: FORECAST_MAX_AGE_SECS }))).toBe(f);
  });
  it('past it, or with none, there is no forecast', () => {
    expect(usableForecast(f, at('4:00').add({ seconds: FORECAST_MAX_AGE_SECS + 1 }))).toBeNull();
    expect(usableForecast(null, at('8:00'))).toBeNull();
  });
});

describe('weatherBuffer for the route 2 commute', () => {
  const now = at('8:00');
  it('snow all morning: +1 to the 4 min walk, +1 to the 3 min campus walk', () => {
    expect(weatherBuffer(SNOW, WATCH.primary, NO_LIVE, now)).toEqual({
      precip: 'snow',
      homeMin: 1,
      campusMin: 1,
    });
  });
  it('snow only while walking to the stop (the 8:00 hour): home walk only', () => {
    const f = fc([['8:00', 'Snow', 90]]);
    expect(weatherBuffer(f, WATCH.primary, NO_LIVE, now)).toEqual({
      precip: 'snow',
      homeMin: 1,
      campusMin: 0,
    });
  });
  it('rain starting at 9:00, during the ride: campus walk only', () => {
    const f = fc([['9:00', 'Rain', 100]]);
    expect(weatherBuffer(f, WATCH.primary, NO_LIVE, now)).toEqual({
      precip: 'rain',
      homeMin: 0,
      campusMin: 1,
    });
  });
  it('no precipitation, a stale forecast or none: no buffer', () => {
    expect(weatherBuffer(CLEAR, WATCH.primary, NO_LIVE, now)).toBeNull();
    expect(weatherBuffer(SNOW, WATCH.primary, NO_LIVE, at('22:00:01'))).toBeNull();
    expect(weatherBuffer(null, WATCH.primary, NO_LIVE, now)).toBeNull();
  });
  it('hours the forecast does not cover give nothing', () => {
    const f = fc([['5:00', 'Snow', 90]]);
    expect(weatherBuffer(f, WATCH.primary, NO_LIVE, now)).toBeNull();
  });
});

/** Tick every 30 s from `from` to `to`; `weather(now)` is the forecast held at that moment. */
function run(
  from: string,
  to: string,
  weather: (now: Temporal.Instant) => WeatherForecast | null,
  opts: { state?: MonitorState; withPosition?: boolean } = {},
) {
  let state = opts.state ?? INITIAL_STATE;
  let watch = WATCH;
  const sent: string[] = [];
  for (
    let now = at(from);
    Temporal.Instant.compare(now, at(to)) <= 0;
    now = now.add({ seconds: 30 })
  ) {
    const input: StepInput = {
      now,
      live: NO_LIVE,
      headsUpMin: 10,
      quietHours: null,
      sentToday: 0,
      findAlternative,
    };
    const buffer = commuteBuffer(state, watch, weather(now), NO_LIVE, now);
    const r = stepWithWeather(
      state,
      watch,
      input,
      buffer,
      opts.withPosition === true
        ? (s, w, i) => stepWithPosition(s, w, i, { position: null, stopAt: () => undefined })
        : step,
    );
    // The stored plan never carries the buffer.
    expect(r.watch.primary.from.walkMin).toBe(4);
    state = r.state;
    watch = r.watch;
    const m = r.message;
    if (m !== null) {
      const w = r.state.told?.weather;
      sent.push(
        `${clock(now) ?? ''} ${m.kind} leave ${clock(m.trip?.leaveAt) ?? '-'}${w ? ` +${String(w.homeMin + w.campusMin)} ${w.precip}` : ''}`,
      );
    }
  }
  return { sent, state, watch };
}

describe('the monitor with the weather buffer', () => {
  it('without a forecast it is exactly the plain monitor', () => {
    expect(run('7:30', '8:45', () => null).sent).toEqual([
      '08:23:00 heads_up leave 08:33:00',
      '08:33:00 leave_now leave 08:33:00',
    ]);
  });

  it('a stale forecast is ignored (issued more than 18 h before)', () => {
    const stale = fc([...SNOW.hours.map((h) => [clock(h.at) ?? '', 'Snow', 90] as const)], '20:00');
    const old: WeatherForecast = { ...stale, issuedAt: at('12:00', '2026-11-29') };
    expect(run('7:30', '8:45', () => old).sent).toEqual([
      '08:23:00 heads_up leave 08:33:00',
      '08:33:00 leave_now leave 08:33:00',
    ]);
  });

  it('snow: alerts a minute earlier and says why; the buffer is applied once', () => {
    const r = run('7:30', '8:45', () => SNOW);
    expect(r.sent).toEqual([
      '08:22:00 heads_up leave 08:32:00 +2 snow',
      '08:32:00 leave_now leave 08:32:00 +2 snow',
    ]);
    expect(r.state.told?.weather).toEqual({ precip: 'snow', homeMin: 1, campusMin: 1 });
  });

  it('with the position step in between (no position), the same', () => {
    expect(run('7:30', '8:45', () => SNOW, { withPosition: true }).sent).toEqual([
      '08:22:00 heads_up leave 08:32:00 +2 snow',
      '08:32:00 leave_now leave 08:32:00 +2 snow',
    ]);
  });

  it('snow forecast after the heads-up went out: no update, leave time as told', () => {
    const r = run('7:30', '8:45', (now) =>
      Temporal.Instant.compare(now, at('8:25')) < 0 ? CLEAR : SNOW,
    );
    expect(r.sent).toEqual([
      '08:23:00 heads_up leave 08:33:00',
      '08:33:00 leave_now leave 08:33:00',
    ]);
  });

  it('snow forecast dropped after the heads-up: the buffer stays, no update', () => {
    const r = run('7:30', '8:45', (now) =>
      Temporal.Instant.compare(now, at('8:25')) < 0 ? SNOW : CLEAR,
    );
    expect(r.sent).toEqual([
      '08:22:00 heads_up leave 08:32:00 +2 snow',
      '08:32:00 leave_now leave 08:32:00 +2 snow',
    ]);
  });

  it('a forecast flipping on every poll before the heads-up sends nothing extra', () => {
    let flip = false;
    const r = run('7:30', '8:45', () => {
      flip = !flip;
      return flip ? SNOW : CLEAR;
    });
    expect(r.sent).toHaveLength(2);
    expect(r.sent[0]).toMatch(/heads_up/);
    expect(r.sent[1]).toMatch(/leave_now/);
  });

  it('a commute told before weather existed (no told.weather) gets no buffer', () => {
    const before = run('7:30', '8:24', () => null).state;
    expect(before.phase).toBe('HEADS_UP_SENT');
    const legacy: MonitorState = {
      ...before,
      told: before.told && {
        leaveAt: before.told.leaveAt,
        tripId: before.told.tripId,
        departAt: before.told.departAt,
      },
    };
    expect(run('8:24', '8:45', () => SNOW, { state: legacy }).sent).toEqual([
      '08:33:00 leave_now leave 08:33:00',
    ]);
  });

  it('"I missed it": the new bus keeps the buffer; the stored plan keeps the set walks', () => {
    const told = run('7:30', '8:24', () => SNOW).state;
    const buffer: WeatherBuffer | null = commuteBuffer(told, WATCH, CLEAR, NO_LIVE, at('8:24'));
    expect(buffer).toEqual({ precip: 'snow', homeMin: 1, campusMin: 1 });
    const input: StepInput = {
      now: at('8:24'),
      live: NO_LIVE,
      headsUpMin: 10,
      quietHours: null,
      sentToday: 1,
      findAlternative,
    };
    const r = stepWithWeather(told, WATCH, input, buffer, missed);
    const m = r.message;
    expect(m?.kind).toBe('update');
    const trip = m?.trip;
    if (!trip) throw new Error('expected a bus');
    // Leave time from the buffered walk: departure − (4 + 1) − 1 min.
    expect(trip.departAt.since(trip.leaveAt).total('minutes')).toBe(6);
    expect(r.watch.primary.legs[0]?.tripId).not.toBe('2314240');
    expect(r.watch.primary.from.walkMin).toBe(4);
    expect(r.watch.primary.to.walkMin).toBe(3);
    expect(r.state.told?.weather).toEqual(buffer);

    // With no stored backup the replacement comes from the alternative finder: buffered too.
    const found = stepWithWeather(told, { ...WATCH, backup: null }, input, buffer, missed);
    const next = found.message?.trip;
    if (!next) throw new Error('expected a bus');
    expect(next.option.legs[0]?.tripId).not.toBe('2314240');
    expect(next.departAt.since(next.leaveAt).total('minutes')).toBe(6);
    expect(found.watch.primary.from.walkMin).toBe(4);
  });
});
