import { describe, expect, it } from 'vitest';
import { loadDemoData } from './bundle';
import { demoRecording, HEADS_UP } from './fixtures';

// A bundle the app cannot run a demo from is refused, so the demo entries stay hidden (§12.0:
// nothing unfinished is reachable).

describe('loadDemoData', () => {
  it('accepts a recording with a leave alert to send', () => {
    const data = demoRecording();
    expect(loadDemoData(JSON.parse(JSON.stringify(data)))).toEqual(data);
    expect(loadDemoData(demoRecording({ messages: [HEADS_UP] }))).not.toBeNull();
  });

  it('refuses the placeholder file and anything else that does not parse', () => {
    expect(loadDemoData({ placeholder: 'Replaced by the generated demo data' })).toBeNull();
    expect(loadDemoData(null)).toBeNull();
    expect(loadDemoData({ ...demoRecording(), version: 2 })).toBeNull();
  });

  it('refuses a recording with no leave alert or heads-up (the demo could not send one)', () => {
    expect(loadDemoData({ ...demoRecording(), messages: [] })).toBeNull();
  });
});
