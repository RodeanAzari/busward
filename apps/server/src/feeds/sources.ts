// LTC open data feeds (CLAUDE.md §4.1). Real-time hosts are HTTP only; the static zip is HTTPS.

export const LTC_FEEDS = {
  static: 'https://www.londontransit.ca/gtfsfeed/google_transit.zip',
  tripUpdates: 'http://gtfs.ltconline.ca/TripUpdate/TripUpdates.pb',
  vehiclePositions: 'http://gtfs.ltconline.ca/Vehicle/VehiclePositions.pb',
  alerts: 'http://gtfs.ltconline.ca/Alert/Alerts.pb',
} as const;

export type RealtimeFeed = 'tripUpdates' | 'vehiclePositions' | 'alerts';
export const REALTIME_FEEDS: readonly RealtimeFeed[] = [
  'tripUpdates',
  'vehiclePositions',
  'alerts',
];

/** The feeds refresh every 30 s (§4.1); never poll faster. */
export const MIN_POLL_INTERVAL_MS = 30_000;

// TODO(founders): add the project contact email once chosen (PROGRESS.md "Waiting on founders").
export const USER_AGENT = 'Busward/0.1 (independent student transit app; contact pending)';

/** User-Agent for the production poller: names the app and a contact, as §4.1 asks. */
export const pollerUserAgent = (contact: string): string =>
  `Busward/0.1 (independent student transit app; contact ${contact})`;
