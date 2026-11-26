import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/errors';
import { at, outbound, todayResponse } from './fixtures';
import { todayScreenState } from './screen-state';

const data = todayResponse([outbound()]);
const offline = new ApiClientError('network', 'network', 'Could not reach the server');
const serverError = new ApiClientError('http', 'internal', 'boom', 500);

describe('todayScreenState', () => {
  it('loading before the first answer', () => {
    expect(
      todayScreenState({ data: undefined, error: null, dataUpdatedAt: 0, now: at('13:00') }),
    ).toEqual({ kind: 'loading' });
  });

  it('ready, with no "as of", while refreshes succeed', () => {
    const s = todayScreenState({ data, error: null, dataUpdatedAt: at('12:59'), now: at('13:00') });
    expect(s).toMatchObject({ kind: 'ready', asOf: null, offline: false });
  });

  it('offline keeps the last plan, saying when it was fetched (Toronto time)', () => {
    const s = todayScreenState({
      data,
      error: offline,
      dataUpdatedAt: at('13:21'),
      now: at('13:30'),
    });
    expect(s).toMatchObject({ kind: 'ready', asOf: '8:21', offline: true });
  });

  it('a server error also keeps the last plan, not called offline', () => {
    const s = todayScreenState({
      data,
      error: serverError,
      dataUpdatedAt: at('13:21'),
      now: at('13:30'),
    });
    expect(s).toMatchObject({ kind: 'ready', asOf: '8:21', offline: false });
  });

  it('never shows yesterday’s plan as today’s', () => {
    const tomorrow = Date.parse('2026-11-27T13:00:00Z');
    expect(
      todayScreenState({ data, error: offline, dataUpdatedAt: at('13:21'), now: tomorrow }),
    ).toEqual({ kind: 'error', offline: true });
    expect(
      todayScreenState({ data, error: null, dataUpdatedAt: at('13:21'), now: tomorrow }),
    ).toEqual({ kind: 'loading' });
  });

  it('just after Toronto midnight is the next day even though UTC is not', () => {
    // 2026-11-27 00:30 in Toronto is 05:30Z, still the 27th in UTC; 2026-11-26 23:30 is 04:30Z.
    expect(
      todayScreenState({
        data,
        error: null,
        dataUpdatedAt: 0,
        now: Date.parse('2026-11-27T04:30:00Z'),
      }).kind,
    ).toBe('ready');
    expect(
      todayScreenState({
        data,
        error: null,
        dataUpdatedAt: 0,
        now: Date.parse('2026-11-27T05:30:00Z'),
      }).kind,
    ).toBe('loading');
  });

  it('an error with nothing cached is an error, offline or not', () => {
    expect(
      todayScreenState({ data: undefined, error: offline, dataUpdatedAt: 0, now: at('13:00') }),
    ).toEqual({ kind: 'error', offline: true });
    expect(
      todayScreenState({ data: undefined, error: serverError, dataUpdatedAt: 0, now: at('13:00') }),
    ).toEqual({ kind: 'error', offline: false });
  });
});
