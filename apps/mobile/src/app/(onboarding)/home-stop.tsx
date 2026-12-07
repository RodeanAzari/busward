import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSavePlaces, useStopIndex, useStops } from '../../api/hooks';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ListGroup, ListRow } from '../../components/ListRow';
import { Stepper } from '../../components/Stepper';
import { walkMinutes } from '../../components/stepper';
import { TextField } from '../../components/TextField';
import { canContinueHomeStop, stopRows } from '../../onboarding/home-stop';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { routes } from '../../onboarding/steps';
import { prefillWalk } from '../../stops/near';
import { NearMeStops, useNearMe } from '../../stops/NearMeStops';
import { useOnboarding } from '../../state/onboarding';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.onboarding.homeStop;

/**
 * 02-home-stop, step 1 of 4: search the stop list on the phone, pick a stop, set the walk to it,
 * save with PUT /v1/places. "Stops near me" ranks the same list by straight-line distance on the
 * phone and pre-fills the walk from the picked stop's estimate (DECISIONS.md 2026-12-07).
 */
export default function HomeStop() {
  const stops = useStops();
  const index = useStopIndex();
  const save = useSavePlaces();
  const draft = useOnboarding((st) => st.homeStop);
  const setDraft = useOnboarding((st) => st.setHomeStop);

  const [query, setQuery] = useState('');
  const selectedId = draft?.stop_id ?? null;
  // The walk can be set before a stop is picked; it applies to whichever stop is chosen.
  const [walk, setWalk] = useState<number>(draft?.walk_minutes ?? walkMinutes.initial);

  const near = useNearMe(stops.data?.stops);
  const typing = query.trim() !== '';
  // With the nearby list on screen and the chosen stop in it, that list already marks it.
  const shownNearby =
    !typing &&
    near.state.kind === 'found' &&
    near.state.near.some((n) => n.stop.stop_id === selectedId);

  const rows = useMemo(
    () => (index === undefined || shownNearby ? [] : stopRows(index, query, selectedId)),
    [index, query, selectedId, shownNearby],
  );

  const pick = (stop_id: string) => {
    save.reset();
    setDraft({ stop_id, walk_minutes: walk });
  };

  const pickNear = (stop_id: string, walkMin: number) => {
    const walk_minutes = prefillWalk(walkMin);
    save.reset();
    setWalk(walk_minutes);
    setDraft({ stop_id, walk_minutes });
  };

  const onContinue = () => {
    if (selectedId === null || !canContinueHomeStop(selectedId, walk)) return;
    save.mutate(
      { places: [{ stop_id: selectedId, walk_minutes: walk }] },
      {
        onSuccess: () => {
          router.push(routes.addClasses);
        },
      },
    );
  };

  return (
    <OnboardingScreen
      step={1}
      title={s.title}
      subtitle={s.subtitle}
      footer={
        <>
          {save.isError && (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {s.saveFailed}
            </Text>
          )}
          <Button
            label={save.isPending ? s.saving : s.continue}
            disabled={save.isPending || !canContinueHomeStop(selectedId, walk)}
            busy={save.isPending}
            onPress={onContinue}
          />
        </>
      }
    >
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
        selectedId={selectedId}
        hideList={typing}
        onPick={pickNear}
      />

      {stops.isPending && <Text style={styles.note}>{s.loadingStops}</Text>}
      {stops.isError && (
        <View style={styles.block}>
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {s.stopsFailed}
          </Text>
          <Button
            label={s.retry}
            variant="secondary"
            onPress={() => {
              void stops.refetch();
            }}
          />
        </View>
      )}
      {index !== undefined && typing && rows.every((r) => r.selected) && (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {s.noMatches}
        </Text>
      )}
      {rows.length > 0 && (
        <ListGroup>
          {/* LTC stop names already end in the sign number ("… SB - #1465"). */}
          {rows.map(({ stop, selected }) => (
            <ListRow
              key={stop.stop_id}
              title={stop.name}
              {...(selected && { value: s.selected })}
              accessibilityHint={s.selectHint}
              onPress={() => {
                pick(stop.stop_id);
              }}
            />
          ))}
        </ListGroup>
      )}

      <Card style={styles.walk}>
        <View style={styles.walkText}>
          <Text style={styles.walkTitle}>{s.walkTitle}</Text>
          <Text style={styles.note}>{s.walkDetail}</Text>
        </View>
        <Stepper
          value={walk}
          bounds={walkMinutes}
          accessibilityLabel={s.walkTitle}
          onChange={(walk_minutes) => {
            save.reset();
            setWalk(walk_minutes);
            if (selectedId !== null) setDraft({ stop_id: selectedId, walk_minutes });
          }}
        />
      </Card>
    </OnboardingScreen>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  block: { gap: theme.spacing.blockGap },
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.body, color: c.warn },
  walk: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  walkText: { flexGrow: 1, flexShrink: 1, minWidth: 120 },
  walkTitle: { ...theme.type.body, color: c.ink },
});
