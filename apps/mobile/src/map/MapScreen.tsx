import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  NativeUserLocation,
} from '@maplibre/maplibre-react-native';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePlaces, useStops } from '../api/hooks';
import { useToday } from '../api/today';
import { buildings } from '../campus/buildings';
import { Button } from '../components/Button';
import { appConfig } from '../config';
import { useDemoActive } from '../demo/ui';
import { getLocationPermission } from '../location/native';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { useNow, useScreenActive } from '../today/useActive';
import { busGeoJson } from './bus';
import { CAMPUS_ZOOM, initialView, MAP_BOUNDS, MAX_ZOOM, MIN_ZOOM, type LngLat } from './area';
import { mapStops, stopsGeoJson } from './markers';
import { buildMapStyle } from './style';
import { useMapTrip } from './useMapTrip';
import { wheresMyBusRoute } from './wheres-my-bus';

const s = strings.map;
const c = theme.colours;
const campusPoints: LngLat[] = buildings.map((b) => [b.lon, b.lat]);

/**
 * 19-map (P2-8): a self-hosted OpenStreetMap map of London around
 * campus with the student's home stops and today's campus stops. It also shows the one trip the
 * student takes next (founder decision 2026-12-09; next-trip.ts): its route whenever there is
 * one, and from 20 min before leaving until arrival LTC's live position, refreshed every 30 s
 * while the tab is on screen, or "No live position" in words, with how far the bus is. The
 * phone's own position is shown and used (on the phone only) only if location is already
 * allowed; this screen never asks (CLAUDE.md §8), and demo mode never uses it.
 */
export function MapScreen() {
  const active = useScreenActive();
  const places = usePlaces();
  const stops = useStops();
  const today = useToday(active);
  // Ticks the bus's "updated … ago" and opens or closes the trip window.
  const now = useNow(active, 10_000);
  const demo = useDemoActive();
  const [showMe, setShowMe] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!active) return;
    if (demo) {
      setShowMe(false);
      return;
    }
    let live = true;
    // MapLibre's own location layer would ask on iOS if not yet decided, so it is drawn only
    // after the platform says "granted".
    getLocationPermission().then(
      (p) => {
        if (live) setShowMe(p === 'granted');
      },
      () => {
        if (live) setShowMe(false);
      },
    );
    return () => {
      live = false;
    };
  }, [active, demo]);

  const apiBaseUrl = appConfig.apiBaseUrl;
  const style = useMemo(
    () => (apiBaseUrl === undefined ? null : buildMapStyle(apiBaseUrl)),
    [apiBaseUrl],
  );
  const marked = useMemo(
    () => mapStops(places.data?.places ?? [], today.data, stops.data?.stops ?? []),
    [places.data, today.data, stops.data],
  );
  // Applied when the camera mounts; it is remounted (keyed) only when the marked stops change,
  // so a /today refresh with the same stops does not move the map.
  const start = useMemo(
    () =>
      initialView(
        campusPoints,
        marked.map((m) => m.at),
      ),
    [marked],
  );

  const { planId, busLines, distance, bus, route, fit, fitKey } = useMapTrip(
    today.data,
    now,
    active,
    showMe,
  );

  const stopsLabel =
    marked.length === 0
      ? s.mapLabel
      : fill(s.mapLabelStops, {
          count: String(marked.length),
          names: marked.map((m) => m.name).join(', '),
        });
  const busLabel =
    busLines === null
      ? null
      : `${busLines.title}: ${busLines.detail}${distance === null ? '' : `. ${distance}`}`;
  const label = busLabel === null ? stopsLabel : `${stopsLabel}. ${busLabel}`;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          {s.title}
        </Text>
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, styles.dotHome]} />
            <Text style={styles.legendText}>{s.legendHome}</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, styles.dotCampus]} />
            <Text style={styles.legendText}>{s.legendCampus}</Text>
          </View>
          {busLines !== null && (
            <View style={styles.legendItem}>
              <View style={[styles.dot, styles.dotBus]} />
              <Text style={styles.legendText}>{s.legendBus}</Text>
            </View>
          )}
        </View>
      </View>
      {style === null || failed ? (
        <Text style={styles.unavailable} accessibilityLiveRegion="polite">
          {s.unavailable}
        </Text>
      ) : (
        <View style={styles.mapWrap}>
          <Map
            style={styles.map}
            mapStyle={style}
            accessible
            accessibilityLabel={label}
            attribution={false}
            logo={false}
            compass={false}
            onDidFailLoadingMap={() => {
              setFailed(true);
            }}
          >
            <Camera
              key={
                fit !== null && fitKey !== null
                  ? fitKey
                  : start.kind === 'bounds'
                    ? start.bounds.join(',')
                    : 'campus'
              }
              initialViewState={
                fit !== null
                  ? { bounds: [...fit], padding: PADDING }
                  : start.kind === 'centre'
                    ? { center: [...start.centre], zoom: CAMPUS_ZOOM }
                    : { bounds: [...start.bounds], padding: PADDING }
              }
              minZoom={MIN_ZOOM}
              maxZoom={MAX_ZOOM}
              maxBounds={[...MAP_BOUNDS]}
            />
            <GeoJSONSource id="my-route" data={route}>
              <Layer
                type="line"
                id="my-route-line"
                layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                paint={{ 'line-color': c.accent, 'line-width': 5 }}
              />
            </GeoJSONSource>
            <GeoJSONSource id="my-stops" data={stopsGeoJson(marked)}>
              <Layer
                type="circle"
                id="my-stops-dot"
                paint={{
                  'circle-radius': 9,
                  'circle-stroke-width': 4,
                  'circle-color': ['match', ['get', 'kind'], 'home', c.card, c.tagBg],
                  'circle-stroke-color': ['match', ['get', 'kind'], 'home', c.accent, c.tagInk],
                }}
              />
              <Layer
                type="symbol"
                id="my-stops-name"
                layout={{
                  'text-field': ['get', 'name'],
                  'text-font': ['Noto Sans Medium'],
                  'text-size': 13,
                  'text-offset': [0, 1.4],
                  'text-anchor': 'top',
                  'text-max-width': 10,
                }}
                paint={{ 'text-color': c.ink, 'text-halo-color': c.card, 'text-halo-width': 1.5 }}
              />
            </GeoJSONSource>
            <GeoJSONSource id="my-bus" data={busGeoJson(bus)}>
              <Layer
                type="circle"
                id="my-bus-dot"
                paint={{
                  'circle-radius': 14,
                  'circle-color': c.accent,
                  'circle-stroke-width': 3,
                  'circle-stroke-color': c.card,
                }}
              />
              <Layer
                type="symbol"
                id="my-bus-route"
                layout={{
                  'text-field': ['get', 'route'],
                  'text-font': ['Noto Sans Medium'],
                  'text-size': 13,
                  'text-allow-overlap': true,
                }}
                paint={{ 'text-color': c.onAccent }}
              />
              <Layer
                type="symbol"
                id="my-bus-name"
                layout={{
                  'text-field': ['get', 'label'],
                  'text-font': ['Noto Sans Medium'],
                  'text-size': 13,
                  'text-offset': [0, -1.6],
                  'text-anchor': 'bottom',
                }}
                paint={{ 'text-color': c.ink, 'text-halo-color': c.card, 'text-halo-width': 1.5 }}
              />
            </GeoJSONSource>
            {showMe && <NativeUserLocation />}
          </Map>
          <View style={styles.credit} pointerEvents="none">
            <Text style={styles.creditText}>{s.attribution}</Text>
          </View>
        </View>
      )}
      {busLines !== null && (
        <View style={styles.busCard}>
          <View style={styles.busText} accessible accessibilityLiveRegion="polite">
            <Text style={styles.busTitle}>{busLines.title}</Text>
            <Text style={styles.busDetail}>{busLines.detail}</Text>
            {distance !== null && <Text style={styles.busDistance}>{distance}</Text>}
          </View>
          {planId !== null && (
            <Button
              label={s.wheresMyBusLink}
              accessibilityHint={s.wheresMyBusLinkHint}
              variant="secondary"
              size="compact"
              onPress={() => {
                router.push(wheresMyBusRoute(planId));
              }}
            />
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

const PADDING = { top: 60, bottom: 60, left: 40, right: 40 };

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  header: {
    paddingHorizontal: theme.spacing.screen,
    paddingBottom: theme.spacing.blockGap,
    gap: theme.spacing.blockGap / 2,
  },
  title: { ...theme.type.screenTitle, color: c.ink },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.blockGap },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 14, height: 14, borderRadius: theme.radii.pill, borderWidth: 3 },
  dotHome: { backgroundColor: c.card, borderColor: c.accent },
  dotCampus: { backgroundColor: c.tagBg, borderColor: c.tagInk },
  dotBus: { backgroundColor: c.accent, borderColor: c.card },
  legendText: { ...theme.type.secondary, color: c.muted },
  unavailable: { ...theme.type.body, color: c.ink, padding: theme.spacing.screen },
  mapWrap: { flex: 1 },
  map: { flex: 1 },
  credit: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    backgroundColor: c.card,
    borderRadius: theme.radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  creditText: { ...theme.type.label, color: c.muted },
  busCard: {
    margin: theme.spacing.blockGap,
    padding: theme.spacing.cardPadding,
    backgroundColor: c.card,
    borderColor: c.border,
    borderWidth: theme.borders.card,
    borderRadius: theme.radii.card,
    gap: theme.spacing.blockGap,
  },
  busText: { gap: 2 },
  busTitle: { ...theme.type.rowTitle, color: c.ink },
  busDetail: { ...theme.type.secondary, color: c.muted },
  busDistance: { ...theme.type.bodyMedium, color: c.ink },
});
