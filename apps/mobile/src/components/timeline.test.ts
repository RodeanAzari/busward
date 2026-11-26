import { describe, expect, it } from 'vitest';
import { joinLabel } from './a11y';
import { timelineDot, timelineRowLabel } from './timeline';

describe('timelineDot', () => {
  // DESIGN.md: hollow = walking or waiting, filled = on the bus, pink = added stop.
  it('walking is a hollow accent ring', () => {
    expect(timelineDot('walk')).toEqual({ fill: null, ring: 'accent' });
  });
  it('on the bus is a filled accent dot', () => {
    expect(timelineDot('bus')).toEqual({ fill: 'accent', ring: null });
  });
  it('an added stop is pink with a dark ring', () => {
    expect(timelineDot('stop')).toEqual({ fill: 'tagBg', ring: 'tagInk' });
  });
});

describe('timelineRowLabel', () => {
  it('reads time, title and detail in visual order', () => {
    expect(
      timelineRowLabel({
        time: '8:40',
        title: 'Board Route 2',
        detail: 'Richmond at Cheapside',
        kind: 'bus',
      }),
    ).toBe('8:40, Board Route 2, Richmond at Cheapside');
  });

  it('says "Added stop" for a pink dot, since the colour carries that meaning', () => {
    expect(timelineRowLabel({ time: '9:02', title: 'Café', kind: 'stop' })).toBe(
      '9:02, Added stop, Café',
    );
  });

  it('leaves out a missing detail without a dangling comma', () => {
    expect(timelineRowLabel({ time: '9:05', title: 'Arrive', kind: 'walk' })).toBe('9:05, Arrive');
  });
});

describe('joinLabel', () => {
  it('drops empty, blank and missing parts and trims the rest', () => {
    expect(joinLabel(['  Leave in 12 min ', '', '   ', null, undefined, false, 'Route 2'])).toBe(
      'Leave in 12 min, Route 2',
    );
  });

  it('is empty when nothing is visible', () => {
    expect(joinLabel([])).toBe('');
  });
});
