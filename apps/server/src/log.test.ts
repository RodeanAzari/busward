import { Writable } from 'node:stream';
import pg from 'pg';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { systemClock } from '@busward/shared';
import { buildApp } from './app.ts';
import { freshTestPool, testDatabaseUrl } from './db/test-db.ts';
import { loggerOptions, safeErrorSerializer } from './log.ts';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { lines, stream, text: () => lines.join('') };
}

/** Run SQL that must fail, and return the error Postgres raised. */
async function pgError(pool: pg.Pool, sql: string, params: unknown[]): Promise<Error> {
  try {
    await pool.query(sql, params);
  } catch (err) {
    if (err instanceof Error) return err;
  }
  throw new Error('expected the query to fail');
}

const LABEL = 'PRIVATELABEL';
const ROOM = 'ROOM9Z';

describe('safeErrorSerializer', () => {
  it('keeps type, message, stack and code; drops other fields', () => {
    const err = Object.assign(new TypeError('boom'), { code: 'E_X', detail: LABEL, where: ROOM });
    const out = safeErrorSerializer(err) as Record<string, unknown>;
    expect(out).toMatchObject({ type: 'TypeError', message: 'boom', code: 'E_X' });
    expect(out.stack).toContain('boom');
    expect(JSON.stringify(out)).not.toMatch(/PRIVATELABEL|ROOM9Z/);
  });

  it('keeps the cause message but not the cause fields, and cleans aggregate errors', () => {
    const cause = Object.assign(new Error('inner'), { detail: LABEL });
    const inner = Object.assign(new Error('connect failed'), { code: 'ECONNREFUSED', where: ROOM });
    const err = new AggregateError([inner], 'outer', { cause });
    const out = safeErrorSerializer(err) as Record<string, unknown>;
    expect(out.message).toContain('inner');
    expect(out.aggregateErrors).toEqual([
      expect.objectContaining({ message: 'connect failed', code: 'ECONNREFUSED' }),
    ]);
    expect(JSON.stringify(out)).not.toMatch(/PRIVATELABEL|ROOM9Z/);
  });

  it('passes through values that are not errors', () => {
    expect(safeErrorSerializer('text')).toBe('text');
    expect(safeErrorSerializer(undefined)).toBeUndefined();
  });
});

describe.skipIf(testDatabaseUrl === undefined)(
  'error logs hold no row values (Postgres, §10.4)',
  { timeout: 30_000 },
  () => {
    it('a worker logging a not-null, check or unique violation', async () => {
      const pool = await freshTestPool();
      try {
        await pool.query(
          `create table logged (label text not null unique, room text, n int not null check (n > 0))`,
        );
        await pool.query(`insert into logged values ($1, $2, 1)`, [LABEL, ROOM]);
        const errors = [
          await pgError(pool, `insert into logged values ($1, $2, null)`, [LABEL + 'x', ROOM]),
          await pgError(pool, `insert into logged values ($1, $2, -1)`, [LABEL + 'y', ROOM]),
          await pgError(pool, `insert into logged values ($1, $2, 2)`, [LABEL, ROOM]),
        ];
        // The raw errors do carry the values, so this test can fail.
        expect(errors.map((e) => (e as pg.DatabaseError).detail).join(' ')).toContain(LABEL);
        expect(errors.map((e) => (e as pg.DatabaseError).detail).join(' ')).toContain(ROOM);

        const out = capture();
        const log = pino(loggerOptions('info'), out.stream).child({ worker: 'planner' });
        for (const err of errors) log.error({ err }, 're-plan after a change failed');

        expect(out.lines).toHaveLength(3);
        expect(out.text()).not.toMatch(/PRIVATELABEL|ROOM9Z/);
        const logged = out.lines.map(
          (l) => (JSON.parse(l) as { err: Record<string, unknown> }).err,
        );
        expect(logged.map((e) => [e.type, e.code, e.constraint ?? e.column])).toEqual([
          ['DatabaseError', '23502', 'n'],
          ['DatabaseError', '23514', 'logged_n_check'],
          ['DatabaseError', '23505', 'logged_label_key'],
        ]);
        for (const e of logged) {
          expect(e.message).toMatch(/violates/);
          expect(e.stack).toEqual(expect.any(String));
        }
      } finally {
        await pool.end();
      }
    });

    it('the API error log (Fastify uses the same serializer)', async () => {
      const pool = await freshTestPool();
      const out = capture();
      let failure: Error | undefined;
      try {
        await pool.query(`create table logged (label text, n int check (n > 0))`);
        failure = await pgError(pool, `insert into logged values ($1, -1)`, [LABEL]);
        const err = failure;
        const app = buildApp({
          pool: new pg.Pool(),
          clock: systemClock,
          timetables: { forDate: () => Promise.reject(new Error('must not be called')) },
          currentTripUpdates: () => null,
          currentVehiclePositions: () => null,
          currentAlerts: () => null,
          // GET /v1/status logs a failed database check with { err }.
          checkDatabase: () => Promise.reject(err),
          staticFeedVersion: () => Promise.resolve(null),
          realtimeFeedAgeSeconds: () => null,
          feedHealth: () => Promise.reject(new Error('feed health is not used here')),
          logger: { ...loggerOptions('info'), stream: out.stream },
        });
        expect((await app.inject({ url: '/v1/status' })).statusCode).toBe(503);
        await app.close();
      } finally {
        await pool.end();
      }
      expect((failure as pg.DatabaseError | undefined)?.detail).toContain(LABEL);
      expect(out.text()).toContain('"code":"23514"');
      expect(out.text()).not.toContain(LABEL);
    });
  },
);
