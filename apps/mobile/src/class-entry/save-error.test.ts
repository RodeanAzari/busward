import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/errors';
import { en } from '../strings/en';
import { saveErrorMessage } from './save-error';

const s = en.classEntry.serverErrors;

describe('saveErrorMessage', () => {
  it('no answer: check the connection', () => {
    expect(saveErrorMessage(new ApiClientError('network', 'network', 'x'), 'save')).toBe(s.offline);
    expect(saveErrorMessage(new ApiClientError('timeout', 'timeout', 'x'), 'delete')).toBe(
      s.offline,
    );
  });

  it('the 60-class limit is named, with the number', () => {
    const e = new ApiClientError('http', 'limit_reached', 'x', 409);
    expect(saveErrorMessage(e, 'save')).toBe(
      'You already have 60 classes, the most Busward can hold.',
    );
  });

  it('a class deleted elsewhere, and rate limits', () => {
    expect(saveErrorMessage(new ApiClientError('http', 'not_found', 'x', 404), 'save')).toBe(
      s.gone,
    );
    expect(saveErrorMessage(new ApiClientError('http', 'rate_limited', 'x', 429), 'save')).toBe(
      s.rateLimited,
    );
  });

  it('anything else says the action did not happen', () => {
    const e = new ApiClientError('http', 'http_500', 'x', 500);
    expect(saveErrorMessage(e, 'save')).toBe(s.other);
    expect(saveErrorMessage(e, 'delete')).toBe(s.deleteOther);
    expect(
      saveErrorMessage(new ApiClientError('bad_response', 'bad_response', 'x', 200), 'save'),
    ).toBe(s.other);
    expect(saveErrorMessage(new Error('boom'), 'save')).toBe(s.other);
  });
});
