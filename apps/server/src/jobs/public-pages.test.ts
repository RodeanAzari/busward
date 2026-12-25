// The public pages (site/) make promises this job has to keep (docs/SPEC.md §9): each time limit
// they state is checked against the one the job enforces, so neither can change alone.

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RETENTION } from './retention.ts';

const limit = {
  inactiveDeviceDays: String(RETENTION.inactiveDeviceDays),
  endedScheduleItemDays: String(RETENTION.endedScheduleItemDays),
  commutePlanDays: String(RETENTION.commutePlanDays),
  notificationLogDays: String(RETENTION.notificationLogDays),
  feedbackLinkedDays: String(RETENTION.feedbackLinkedDays),
  feedbackMonths: String(RETENTION.feedbackMonths),
  tripPositionHours: String(RETENTION.tripPositionHours),
};

const root = new URL('../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
/** Visible text on one line, as a reader sees it. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/** The "How long" cell of the policy's table row whose first cell starts with `what`. */
function howLong(what: string): string {
  const rows = read('site/privacy.html').match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  const cells = rows
    .map((row) => (row.match(/<td>[\s\S]*?<\/td>/g) ?? []).map(text))
    .filter((c) => c[0]?.startsWith(what));
  expect(cells, `rows starting "${what}"`).toHaveLength(1);
  return cells[0]?.[2] ?? '';
}

describe('privacy policy time limits', () => {
  it.each([
    ['Random device ID', `${limit.inactiveDeviceDays} days after`],
    ['Your classes', `${limit.endedScheduleItemDays} days after the class's last date`],
    ['Your home bus stops', `${limit.inactiveDeviceDays} days after`],
    ['Your planned trips', `${limit.commutePlanDays} days`],
    ['Your planned trips', `${limit.notificationLogDays} days`],
    ['Your answers', `${limit.feedbackMonths} months. After ${limit.feedbackLinkedDays} days`],
    ['Your latest position', `older than ${limit.tripPositionHours} hours`],
  ])('%s: %s', (what, stated) => {
    // A word boundary, so "80 days" cannot match "180 days".
    expect(` ${howLong(what)}`).toContain(` ${stated}`);
  });

  it('the deletion page states the same limits', () => {
    const page = text(read('site/delete-my-data.html'));
    expect(page).toContain(`automatically ${limit.inactiveDeviceDays} days after`);
    expect(page).toContain(`more than ${limit.feedbackLinkedDays} days old`);
    expect(page).toContain(`deleted after ${limit.feedbackMonths} months`);
  });
});

describe('every public page', () => {
  const pages = readdirSync(new URL('site/', root)).filter((f) => f.endsWith('.html'));
  it.each(pages)('%s carries the independence disclaimer word for word (§11)', (file) => {
    const quoted = /"(Busward is not affiliated[\s\S]*?open-data\/)"/.exec(
      read('docs/SPEC.md'),
    )?.[1];
    expect(quoted).toBeDefined();
    expect(text(read(`site/${file}`))).toContain(quoted?.replace(/\s+/g, ' '));
  });
});
