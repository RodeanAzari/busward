import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import type { Stop } from '../api/stop-search';
import { Button } from '../components/Button';
import { ListGroup, ListRow } from '../components/ListRow';
import {
  currentPositionOnce,
  getLocationPermission,
  lastKnownPosition,
  NEAR_ME_TIMEOUT_MS,
  requestLocationPermission,
} from '../location/native';
import { setLocationPermission } from '../location/TripLocation';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { locateForNearMe, nearestStops, type NearStop } from './near';

const s = strings.nearMe;

export type NearMeState =
  | { kind: 'idle' }
  | { kind: 'finding' }
  | { kind: 'found'; near: NearStop[] }
  | { kind: 'denied' }
  | { kind: 'unavailable' };

/** Never a position in a log (CLAUDE.md §8): the error's name only. */
function warn(error: unknown) {
  if (__DEV__)
    console.warn('Stops near me failed', error instanceof Error ? error.name : typeof error);
}

/**
 * "Stops near me" (CLAUDE.md §2.3 step 2), on the home-stop screen and the Stops tab's add-a-stop
 * flow. The tap is the moment of need (§8), so the system prompt may follow it. It does not
 * touch the "Use my location on trips" choice. The position is read once, used to rank the
 * cached stop list on the phone and dropped: only the ranked stops are kept, never coordinates.
 * `exclude`: stops not to offer (already home stops).
 */
export function useNearMe(
  stops: readonly Stop[] | undefined,
  exclude?: ReadonlySet<string>,
): { state: NearMeState; find: () => void } {
  const [state, setState] = useState<NearMeState>({ kind: 'idle' });

  const find = () => {
    if (stops === undefined) return;
    setState({ kind: 'finding' });
    locateForNearMe({
      getPermission: getLocationPermission,
      requestPermission: async () => {
        const p = await requestLocationPermission();
        setLocationPermission(p);
        return p;
      },
      currentPosition: currentPositionOnce,
      lastKnownPosition,
      timeout: () =>
        new Promise((resolve) => {
          setTimeout(resolve, NEAR_ME_TIMEOUT_MS);
        }),
    }).then(
      (r) => {
        if (r.kind !== 'found') {
          setState(r);
          return;
        }
        const candidates =
          exclude === undefined ? stops : stops.filter((st) => !exclude.has(st.stop_id));
        setState({ kind: 'found', near: nearestStops(candidates, r.here) });
      },
      (error: unknown) => {
        warn(error);
        setState({ kind: 'unavailable' });
      },
    );
  };

  return { state, find };
}

/** The button, the privacy line, a status line and the nearest stops with walk estimates. */
export function NearMeStops(props: {
  state: NearMeState;
  onFind: () => void;
  /** False until the cached stop list is loaded. */
  ready: boolean;
  selectedId?: string | null;
  /** Hide the list (the student is typing a search). The status line stays. */
  hideList?: boolean;
  busy?: boolean;
  onPick: (stopId: string, walkMin: number) => void;
}) {
  const state = props.state;
  const finding = state.kind === 'finding';
  const message =
    state.kind === 'finding'
      ? s.finding
      : state.kind === 'denied'
        ? s.denied
        : state.kind === 'unavailable'
          ? s.unavailable
          : state.kind === 'found' && state.near.length === 0
            ? s.none
            : null;

  return (
    <>
      <Button
        label={s.button}
        variant="secondary"
        accessibilityHint={s.buttonHint}
        disabled={!props.ready || finding}
        busy={finding}
        onPress={props.onFind}
      />
      <Text style={styles.note}>{s.privacy}</Text>
      {message !== null && (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {state.kind === 'found' && state.near.length > 0 && props.hideList !== true && (
        <ListGroup>
          {state.near.map(({ stop, walkMin }) => (
            <ListRow
              key={stop.stop_id}
              title={stop.name}
              detail={fill(s.walk, { min: walkMin })}
              {...(stop.stop_id === props.selectedId && { value: s.selected })}
              accessibilityHint={s.pickHint}
              {...(props.busy !== undefined && { busy: props.busy })}
              onPress={() => {
                if (props.busy !== true) props.onPick(stop.stop_id, walkMin);
              }}
            />
          ))}
        </ListGroup>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  note: { ...theme.type.secondary, color: theme.colours.muted },
});
