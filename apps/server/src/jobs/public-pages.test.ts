// The public pages (site/) make promises this job has to keep (docs/SPEC.md §9): each time limit
// they state is checked against the one the job enforces, so neither can change alone.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

const pages = readdirSync(new URL('site/', root)).filter((f) => f.endsWith('.html'));
/** Kept off the live site until the founders fill their blanks. */
const heldBack = read('site/.assetsignore')
  .split('\n')
  .filter((line) => line !== '' && !line.startsWith('#'));
const published = pages.filter((f) => !heldBack.includes(f));

describe('every public page', () => {
  it.each(pages)('%s carries the independence disclaimer word for word (§11)', (file) => {
    const quoted = /"(Floki is not affiliated[\s\S]*?open-data\/)"/.exec(read('docs/SPEC.md'))?.[1];
    expect(quoted).toBeDefined();
    expect(text(read(`site/${file}`))).toContain(quoted?.replace(/\s+/g, ' '));
  });

  it.each(pages)('%s links only to pages, files and headings that exist', (file) => {
    const html = read(`site/${file}`);
    const targets = [...html.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((m) => m[1] ?? '');
    const local = targets.filter((t) => !/^(https:\/\/|mailto:)/.test(t));
    expect(local.length).toBeGreaterThan(0);
    for (const target of local) {
      // The 404 page is served at any path, so its addresses must start at the root.
      if (file === '404.html' && !target.startsWith('#')) expect(target).toMatch(/^\//);
      const [path = '', id] = target.replace(/^\//, '').split('#');
      const page = path === '' ? (target.startsWith('/') ? 'index.html' : file) : path;
      expect(existsSync(new URL(`site/${page}`, root)), `${file} -> ${target}`).toBe(true);
      if (id !== undefined) expect(read(`site/${page}`), target).toContain(`id="${id}"`);
    }
  });

  // The privacy promise: opening a page tells no other company about the reader.
  it.each(pages)('%s loads nothing from another host', (file) => {
    const html = read(`site/${file}`);
    const loaded = [
      ...html.matchAll(/\bsrc(?:set)?="([^"]*)"/g),
      ...html.matchAll(/<image\b[^>]*?href="([^"]*)"/g),
      ...html.matchAll(/<link rel="(?!canonical")[^"]*"[^>]*?href="([^"]*)"/g),
    ].map((m) => m[1] ?? '');
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((url) => /^([a-z]+:|\/\/)/i.test(url))).toEqual([]);
    expect(html).not.toMatch(/<(iframe|form|style)\b/);
  });

  // The header and footer are copied into each page, so a change to one must reach them all.
  it.each(pages)('%s has the same header and footer as the home page', (file) => {
    const frame = (page: string) =>
      (read(`site/${page}`).match(/<(header|footer)>[\s\S]*?<\/\1>/g) ?? [])
        .join('\n')
        .replace(/href="\/(#[^"]*)?"/g, 'href="index.html$1"')
        .replace(/(href|src)="\//g, '$1="')
        .replace(/\s*([<>])\s*/g, '$1'); // Prettier wraps long lines differently
    expect(frame(file)).toContain('<footer>');
    expect(frame(file)).toBe(frame('index.html'));
  });
});

describe('the site as a whole', () => {
  it('its styles and script use only files that exist and no other host', () => {
    const css = read('site/style.css');
    const urls = [...css.matchAll(/url\('?([^')]*)'?\)/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(existsSync(new URL(`site/${url}`, root)), url).toBe(true);
    expect(css + read('site/cord.js')).not.toMatch(/@import|https?:|\bfetch\(|localStorage|cookie/);
  });

  // "[LEGAL NAME]" must never reach a reader, and a finished page must not be forgotten.
  it('holds back exactly the pages that still have a blank to fill', () => {
    expect(pages.filter((f) => read(`site/${f}`).includes('<mark>')).sort()).toEqual(
      [...heldBack].sort(),
    );
  });

  it.each(published)('%s does not link to a page that is not published', (file) => {
    for (const page of heldBack) expect(read(`site/${file}`)).not.toContain(page);
  });

  it('the sitemap lists every published page except the 404 page', () => {
    const listed = [
      ...read('site/sitemap.xml').matchAll(/<loc>https:\/\/floki\.ca\/(.*?)<\/loc>/g),
    ];
    expect(listed.map((m) => (m[1] ? `${m[1]}.html` : 'index.html')).sort()).toEqual(
      published.filter((f) => f !== '404.html').sort(),
    );
  });

  // The home page says its first sign is a real alert from that evening, word for word.
  it("the home page's first sign is the leave-now alert of the recorded evening", () => {
    const { messages } = JSON.parse(read('apps/mobile/src/demo/demo-data.json')) as {
      messages: { kind: string; title: string; body: string }[];
    };
    const sign = /<div class="led"[^>]*>([\s\S]*?)<\/div>/.exec(read('site/index.html'))?.[1] ?? '';
    const alert = messages.find((m) => m.kind === 'leave_now');
    expect(alert).toBeDefined();
    expect(text(sign)).toBe(`${alert?.title ?? ''} ${alert?.body ?? ''}`);
  });
});
