import type { Place } from '@busward/shared';
import { useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { usePlaces, useSavePlaces, useStopIndex, useStops } from '../../api/hooks';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Chip } from '../../components/Chip';
import { ListGroup, ListRow } from '../../components/ListRow';
import { Stepper } from '../../components/Stepper';
import { walkMinutes } from '../../components/stepper';
import { TabScreen } from '../../components/TabScreen';
import { TextField } from '../../components/TextField';
import { stopRows } from '../../onboarding/home-stop';
import { DepartureList } from '../../stops/DepartureList';
import { prefillWalk } from '../../stops/near';
import { NearMeStops, useNearMe } from '../../stops/NearMeStops';
import {
  canAddStop,
  MAX_HOME_STOPS,
  withStopAdded,
  withStopRemoved,
  withWalk,
} from '../../stops/places';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.stops;

/**
 * 10-stops (Phase 1 parts): the student's home stops (up to three, CLAUDE.md §5.1), the walk to
 * each, next departures and service alerts. "Campus stop" is left out: campus stops come from
 * the building data (M2), not from the student.
 */
export default function Stops() {
  const places = usePlaces();
  const stops = useStops();
  const save = useSavePlaces();
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const names = useMemo(
    () => new Map((stops.data?.stops ?? []).map((st) => [st.stop_id, st.name])),
    [stops.data],
  );
  const nameOf = (id: string) => names.get(id) ?? fill(s.unknownStop, { id });

  if (places.data === undefined) {
    return (
      <TabScreen title={s.title}>
        {places.isError ? (
          <>
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {s.loadFailed}
            </Text>
            <Button label={s.retry} variant="secondary" onPress={() => void places.refetch()} />
          </>
        ) : (
          <Text style={styles.note}>{s.loading}</Text>
        )}
      </TabScreen>
    );
  }

  const list = places.data.places;
  const selected = list.find((p) => p.stop_id === chosen) ?? list[0];

  const saveList = (next: Place[] | null, then?: () => void) => {
    if (next === null) return;
    save.mutate({ places: next }, { onSuccess: () => then?.() });
  };

  return (
    <TabScreen title={s.title}>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {list.map((p) => (
          <Chip
            key={p.stop_id}
            role="radio"
            label={p.label ?? nameOf(p.stop_id)}
            accessibilityLabel={fill(s.chipA11y, { name: p.label ?? nameOf(p.stop_id) })}
            selected={!adding && p.stop_id === selected?.stop_id}
            onPress={() => {
              setAdding(false);
              setChosen(p.stop_id);
            }}
          />
        ))}
        {canAddStop(list) && (
          <Chip
            role="radio"
            label={s.add}
            accessibilityLabel={s.addA11y}
            selected={adding}
            onPress={() => {
              save.reset();
              setAdding(true);
            }}
          />
        )}
      </View>

      {save.isError && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.saveFailed}
        </Text>
      )}

      {adding || selected === undefined ? (
        <AddStop
          existing={list}
          saving={save.isPending}
          onPick={(stopId, walk) => {
            saveList(withStopAdded(list, stopId, walk), () => {
              setChosen(stopId);
              setAdding(false);
            });
          }}
          onCancel={
            selected === undefined
              ? undefined
              : () => {
                  setAdding(false);
                }
          }
        />
      ) : (
        <>
          <Text style={styles.stopName} accessibilityRole="header">
            {nameOf(selected.stop_id)}
          </Text>
          <WalkCard
            key={selected.stop_id}
            place={selected}
            saving={save.isPending}
            onSave={(walk) => {
              saveList(withWalk(list, selected.stop_id, walk));
            }}
          />
          {list.length > 1 && (
            <Button
              label={s.remove}
              variant="text"
              disabled={save.isPending}
              onPress={() => {
                Alert.alert(
                  s.removeConfirmTitle,
                  fill(s.removeConfirmBody, { name: nameOf(selected.stop_id) }),
                  [
                    { text: s.removeCancel, style: 'cancel' },
                    {
                      text: s.removeConfirm,
                      style: 'destructive',
                      onPress: () => {
                        saveList(withStopRemoved(list, selected.stop_id), () => {
                          setChosen(null);
                        });
                      },
                    },
                  ],
                );
              }}
            />
          )}
          <DepartureList stopId={selected.stop_id} />
        </>
      )}
    </TabScreen>
  );
}

/** The walk to a stop, saved with its own button so each press of the stepper is not a request. */
function WalkCard(props: { place: Place; saving: boolean; onSave: (walk: number) => void }) {
  const [walk, setWalk] = useState(props.place.walk_minutes);
  const changed = walk !== props.place.walk_minutes;
  return (
    <Card>
      <View style={styles.walk}>
        <View style={styles.walkText}>
          <Text style={styles.walkTitle}>{s.walkTitle}</Text>
          <Text style={styles.note}>{s.walkDetail}</Text>
        </View>
        <Stepper
          value={walk}
          bounds={walkMinutes}
          accessibilityLabel={s.walkTitle}
          onChange={setWalk}
        />
      </View>
      {changed && (
        <Button
          label={props.saving ? s.saving : s.saveWalk}
          size="compact"
          disabled={props.saving}
          busy={props.saving}
          onPress={() => {
            props.onSave(walk);
          }}
        />
      )}
    </Card>
  );
}

function AddStop(props: {
  existing: readonly Place[];
  saving: boolean;
  /** `walk` is set only for a stop picked from "Stops near me" (its estimate). */
  onPick: (stopId: string, walk?: number) => void;
  onCancel: (() => void) | undefined;
}) {
  const stops = useStops();
  const index = useStopIndex();
  const [query, setQuery] = useState('');
  const taken = useMemo(() => new Set(props.existing.map((p) => p.stop_id)), [props.existing]);
  const near = useNearMe(stops.data?.stops, taken);
  const rows = useMemo(() => {
    if (index === undefined) return [];
    return stopRows(index, query, null).filter((r) => !taken.has(r.stop.stop_id));
  }, [index, query, taken]);

  if (props.existing.length >= MAX_HOME_STOPS) {
    return <Text style={styles.note}>{fill(s.full, { max: MAX_HOME_STOPS })}</Text>;
  }
  return (
    <>
      <Text style={styles.stopName} accessibilityRole="header">
        {props.existing.length === 0 ? s.noStops : s.addTitle}
      </Text>
      <TextField
        variant="search"
        label={s.searchLabel}
        placeholder={s.searchPlaceholder}
        value={query}
        onChangeText={setQuery}
      />
      <NearMeStops
        state={near.state}
        onFind={near.find}
        ready={stops.data !== undefined}
        hideList={query.trim() !== ''}
        busy={props.saving}
        onPick={(stopId, walkMin) => {
          if (!props.saving) props.onPick(stopId, prefillWalk(walkMin));
        }}
      />
      {stops.isPending && <Text style={styles.note}>{s.stopsLoading}</Text>}
      {stops.isError && (
        <>
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {s.stopsFailed}
          </Text>
          <Button label={s.retry} variant="secondary" onPress={() => void stops.refetch()} />
        </>
      )}
      {index !== undefined && query.trim() !== '' && rows.length === 0 && (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {s.noMatches}
        </Text>
      )}
      {props.saving && <Text style={styles.note}>{s.saving}</Text>}
      {rows.length > 0 && (
        <ListGroup>
          {rows.map(({ stop }) => (
            <ListRow
              key={stop.stop_id}
              title={stop.name}
              accessibilityHint={s.pickHint}
              busy={props.saving}
              onPress={() => {
                if (!props.saving) props.onPick(stop.stop_id);
              }}
            />
          ))}
        </ListGroup>
      )}
      {props.onCancel !== undefined && (
        <Button label={s.cancel} variant="text" onPress={props.onCancel} />
      )}
    </>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stopName: { ...theme.type.cardHeadline, color: c.ink },
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.body, color: c.warn },
  walk: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.blockGap,
  },
  walkText: { flexGrow: 1, flexShrink: 1, minWidth: 120 },
  walkTitle: { ...theme.type.body, color: c.ink },
});
