import { loadAcademicCalendar, loadBuildings } from '@busward/campus';
import type { ScheduleItemInput } from '@busward/shared';
import { describe, expect, it } from 'vitest';
import { saveRows } from './save';
import { setIncluded, toPreview, type PreviewRow } from './to-items';

const t = (h: number) => h * 3600;

function rows(n: number): PreviewRow[] {
  const classes = Array.from({ length: n }, (_, i) => ({
    subject: 'ECE',
    number: `22${String(i).padStart(2, '0')}A`,
    component: 'LEC',
    section: '001',
    status: 'ENROLLED',
    weekdays: [1],
    startSecs: t(9),
    endSecs: t(10),
    building: 'SEB',
    room: '100',
    session: 'fall' as const,
  }));
  return [
    ...toPreview(
      { academicYear: 2026, classes, skipped: [] },
      {
        buildings: loadBuildings(),
        calendar: loadAcademicCalendar(),
        today: '2026-09-01',
        existing: [],
      },
    ).rows,
  ];
}

describe('saveRows', () => {
  it('sends each included row once, in order, and skips rows left out', async () => {
    const sent: string[] = [];
    const all = rows(3).map((r, i) => (i === 1 ? setIncluded(r, false) : r));
    const out = await saveRows(all, (item: ScheduleItemInput) => {
      sent.push(item.label);
      return Promise.resolve();
    });
    expect(sent).toEqual(['ECE 2200A LEC', 'ECE 2202A LEC']);
    expect(out).toEqual({ savedKeys: ['0', '2'], error: null, failed: false });
  });

  it('stops at the first failure and reports what was saved before it', async () => {
    const boom = new Error('limit');
    let calls = 0;
    const out = await saveRows(rows(4), () => {
      calls += 1;
      return calls === 3 ? Promise.reject(boom) : Promise.resolve();
    });
    expect(calls).toBe(3);
    expect(out).toEqual({ savedKeys: ['0', '1'], error: boom, failed: true });
  });

  it('a retry with only the unsaved rows saves the rest', async () => {
    const all = rows(4);
    const first = await saveRows(all, (i) =>
      i.label === 'ECE 2202A LEC' ? Promise.reject(new Error('offline')) : Promise.resolve(),
    );
    const left = all.filter((r) => !first.savedKeys.includes(r.key));
    const sent: string[] = [];
    const second = await saveRows(left, (i) => {
      sent.push(i.label);
      return Promise.resolve();
    });
    expect(sent).toEqual(['ECE 2202A LEC', 'ECE 2203A LEC']);
    expect(second.failed).toBe(false);
  });
});
