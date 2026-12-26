import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en';
import { aboutCredits, aboutLinks, aboutLinksConfig, appVersion, LTC_OPEN_DATA_URL } from './about';

describe('About text (docs/SPEC.md §11)', () => {
  it('carries the independence disclaimer word for word, as the spec (docs/SPEC.md §11) states it', () => {
    // Read from docs/SPEC.md itself, so the two can never drift apart.
    const claude = readFileSync(new URL('../../../../docs/SPEC.md', import.meta.url), 'utf8');
    const quoted = /"(Floki is not affiliated[\s\S]*?open-data\/)"/.exec(claude)?.[1];
    expect(quoted).toBeDefined();
    expect(en.about.disclaimer).toBe(quoted?.replace(/\s+/g, ' '));
  });

  it('says the data may be wrong and times are estimates', () => {
    expect(en.about.estimates).toMatch(/may be wrong/);
    expect(en.about.estimates).toMatch(/estimates/);
  });

  it('links the same LTC page the disclaimer names, over HTTPS', () => {
    expect(en.about.disclaimer.endsWith(LTC_OPEN_DATA_URL)).toBe(true);
    expect(LTC_OPEN_DATA_URL.startsWith('https://')).toBe(true);
  });
});

describe('aboutLinks', () => {
  it('shows only the LTC open data link while the privacy policy and support are unset (H7)', () => {
    expect(aboutLinks({})).toEqual([{ kind: 'openData', url: LTC_OPEN_DATA_URL }]);
  });

  it('the shipped config parses (a bad value would throw here, not on a phone)', () => {
    expect(() => aboutLinks(aboutLinksConfig)).not.toThrow();
  });

  it('ships a privacy policy and a support link, each to a page the website publishes', () => {
    const site = (file: string) =>
      readFileSync(new URL(`../../../../site/${file}`, import.meta.url), 'utf8');
    const ours = aboutLinks(aboutLinksConfig).filter((l) => l.kind !== 'openData');
    expect(ours.map((l) => l.kind)).toEqual(['privacy', 'support']);
    for (const { url } of ours) {
      // The sitemap lists exactly the published pages (public-pages.test.ts).
      expect(site('sitemap.xml')).toContain(`<loc>${url}</loc>`);
    }
    expect(site('privacy.html')).toContain('<h1>Floki privacy policy</h1>');
  });

  it('adds the privacy policy and support rows once configured, in that order', () => {
    expect(
      aboutLinks({
        privacyPolicyUrl: 'https://example.test/privacy',
        supportUrl: 'https://example.test/help',
      }).map((l) => l.kind),
    ).toEqual(['openData', 'privacy', 'support']);
  });

  it('adds only the configured row when just one is set', () => {
    expect(aboutLinks({ supportUrl: 'https://example.test/help' }).map((l) => l.kind)).toEqual([
      'openData',
      'support',
    ]);
    expect(aboutLinks({ privacyPolicyUrl: 'https://example.test/p' }).map((l) => l.kind)).toEqual([
      'openData',
      'privacy',
    ]);
  });

  it('opens a support email address as mailto:', () => {
    expect(aboutLinks({ supportUrl: 'help@example.test' })[1]).toEqual({
      kind: 'support',
      url: 'mailto:help@example.test',
    });
  });

  it('refuses links that are not HTTPS (§10.2) or not a link at all', () => {
    expect(() => aboutLinks({ privacyPolicyUrl: 'http://example.test/privacy' })).toThrow();
    expect(() => aboutLinks({ privacyPolicyUrl: 'help@example.test' })).toThrow();
    expect(() => aboutLinks({ privacyPolicyUrl: '' })).toThrow();
    expect(() => aboutLinks({ supportUrl: 'http://example.test/help' })).toThrow();
    expect(() => aboutLinks({ supportUrl: 'javascript:alert(1)' })).toThrow();
    expect(() => aboutLinks({ supportUrl: 'not an address' })).toThrow();
  });
});

describe('data credits (§11 and CLAUDE.md "Legal one-liners": attributions owed)', () => {
  it('credits OpenStreetMap in its own words, linking its copyright page', () => {
    expect(en.about.osm).toBe('© OpenStreetMap contributors');
    expect(aboutCredits.find((l) => l.kind === 'osm')?.url).toBe(
      'https://www.openstreetmap.org/copyright',
    );
  });

  it('credits ECCC with the statement its End-use Licence asks for, linking the licence', () => {
    expect(en.about.eccc).toBe('Data Source: Environment and Climate Change Canada');
    expect(aboutCredits.find((l) => l.kind === 'eccc')?.url).toBe(
      'https://eccc-msc.github.io/open-data/en/licence/',
    );
  });

  it('the About screen shows them', () => {
    const screen = readFileSync(new URL('../app/about.tsx', import.meta.url), 'utf8');
    expect(screen).toMatch(/aboutCredits\.map\(/);
  });
});

describe('full buses (docs/SPEC.md §14: "Say so in onboarding")', () => {
  it('the alerts step says we cannot see a full bus and it may drive past', () => {
    expect(en.onboarding.alerts.fullBuses).toMatch(/can’t tell when a bus is full.*drive past/);
    const screen = readFileSync(
      new URL('../app/(onboarding)/turn-on-alerts.tsx', import.meta.url),
      'utf8',
    );
    expect(screen).toContain('{s.fullBuses}');
  });
});

describe('appVersion', () => {
  it('reads the version set in app.config.ts', () => {
    expect(appVersion({ expoConfig: { version: '0.1.0' } })).toBe('0.1.0');
  });

  it('is null when there is no version, so no empty row is shown', () => {
    expect(appVersion({})).toBeNull();
    expect(appVersion({ expoConfig: null })).toBeNull();
    expect(appVersion({ expoConfig: { version: '' } })).toBeNull();
    expect(appVersion({ expoConfig: { version: '  ' } })).toBeNull();
    expect(appVersion({ expoConfig: { version: 3 } })).toBeNull();
  });
});
