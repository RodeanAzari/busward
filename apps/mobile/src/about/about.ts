import { z } from 'zod';

// Pure parts of the About screen (app/about.tsx).

/** CLAUDE.md §11: the LTC open data page, named in the disclaimer and linked from About. */
export const LTC_OPEN_DATA_URL = 'https://www.londontransit.ca/open-data/';

/** Data credits our sources require, always shown: OpenStreetMap (ODbL) and ECCC's weather. */
export const aboutCredits = [
  { kind: 'osm', url: 'https://www.openstreetmap.org/copyright' },
  // ECCC Data Services End-use Licence, version 2.1.1 (page found 2026-12-23; the older
  // …/open-data/licence/readme_en/ address is gone).
  { kind: 'eccc', url: 'https://eccc-msc.github.io/open-data/en/licence/' },
] as const;

export type AboutCreditKind = (typeof aboutCredits)[number]['kind'];

export interface AboutLinksConfig {
  /** HTTPS page holding the privacy policy (CLAUDE.md §9 principle 6, §11). */
  privacyPolicyUrl?: string;
  /** HTTPS support page, or an email address (§12.0 "Support URL"). */
  supportUrl?: string;
}

/** Our own pages (site/ in this repo), live since 2026-12-25. */
export const aboutLinksConfig: AboutLinksConfig = {
  privacyPolicyUrl: 'https://floki.ca/privacy',
  supportUrl: 'https://floki.ca/support',
};

export type AboutLinkKind = 'openData' | 'privacy' | 'support';
export interface AboutLink {
  kind: AboutLinkKind;
  url: string;
}

const httpsUrl = z.url({ protocol: /^https$/ });
/** Support is an HTTPS page or an email address (opened as mailto:). */
const support = z.union([httpsUrl, z.email().transform((address) => `mailto:${address}`)]);

/**
 * The link rows About shows, in order. The LTC open data link is always there; the privacy
 * policy and support rows only when configured. A configured value that is not HTTPS (or an
 * email address for support) throws: a broken link must fail the tests, not ship.
 */
export function aboutLinks(config: AboutLinksConfig): AboutLink[] {
  const links: AboutLink[] = [{ kind: 'openData', url: LTC_OPEN_DATA_URL }];
  if (config.privacyPolicyUrl !== undefined)
    links.push({ kind: 'privacy', url: httpsUrl.parse(config.privacyPolicyUrl) });
  if (config.supportUrl !== undefined)
    links.push({ kind: 'support', url: support.parse(config.supportUrl) });
  return links;
}

/** The version from app.config.ts, or null when it is missing (the row is then left out). */
export function appVersion(constants: {
  expoConfig?: { version?: unknown } | null | undefined;
}): string | null {
  const v = z.string().trim().min(1).safeParse(constants.expoConfig?.version);
  return v.success ? v.data : null;
}
