import { describe, expect, it } from 'vitest';
import { announcement, joinLabel, stackAnimation } from './a11y';

describe('joinLabel', () => {
  it('reads the parts in order as one sentence, dropping empty ones', () => {
    expect(joinLabel(['Route 2', undefined, ' ', false, null, 'Live · on time'])).toBe(
      'Route 2, Live · on time',
    );
  });
});

describe('announcement', () => {
  // Screen readers must hear a bus being cancelled without opening anything, but must not be
  // talked over every time the countdown re-renders (CLAUDE.md §8).
  it('announces a new problem', () => {
    expect(announcement(null, 'Cancelled')).toBe('Cancelled');
    expect(announcement('Stop skipped', 'Cancelled')).toBe('Cancelled');
  });

  it('stays quiet when nothing changed', () => {
    expect(announcement('Cancelled', 'Cancelled')).toBeNull();
  });

  it('stays quiet when the problem clears or the message is empty', () => {
    expect(announcement('Cancelled', null)).toBeNull();
    expect(announcement(null, '')).toBeNull();
    expect(announcement(null, '  ')).toBeNull();
  });
});

describe('stackAnimation', () => {
  it('fades instead of sliding when the system asks for less motion', () => {
    expect(stackAnimation(true)).toBe('fade');
    expect(stackAnimation(false)).toBe('default');
  });
});
