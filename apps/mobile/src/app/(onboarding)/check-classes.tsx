import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSaveSettings, useScheduleItems, useSettings } from '../../api/hooks';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ListGroup, ListRow } from '../../components/ListRow';
import { Stepper } from '../../components/Stepper';
import { arriveBufferMinutes, settingsWithBuffer } from '../../onboarding/arrive-buffer';
import { classDetail, sortClasses } from '../../onboarding/class-summary';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { canConfirmClasses, editClassRoute, routes } from '../../onboarding/steps';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.onboarding.checkClasses;

/**
 * 04-check-classes, step 3 of 4: the classes saved on the server, each opening the edit screen,
 * plus "Arrive early by" (arrive_buffer_min). The design's "building unclear" row belongs to
 * timetable recognition (M8) and does not appear for classes typed in by hand.
 */
export default function CheckClasses() {
  const items = useScheduleItems();
  const settings = useSettings();
  const saveSettings = useSaveSettings();
  // null until the student touches the stepper: the server's value is shown until then.
  const [buffer, setBuffer] = useState<number | null>(null);

  const list = items.data === undefined ? undefined : sortClasses(items.data.items);
  const shownBuffer = buffer ?? settings.data?.arrive_buffer_min;

  const onConfirm = () => {
    const next = () => {
      router.push(routes.alerts);
    };
    const body =
      settings.data === undefined || buffer === null
        ? null
        : settingsWithBuffer(settings.data, buffer);
    if (body === null) {
      next();
      return;
    }
    saveSettings.mutate(body, { onSuccess: next });
  };

  return (
    <OnboardingScreen
      step={3}
      title={s.title}
      subtitle={s.subtitle}
      footer={
        <>
          {saveSettings.isError && (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {s.saveFailed}
            </Text>
          )}
          <Button
            label={saveSettings.isPending ? s.saving : s.confirm}
            disabled={saveSettings.isPending || !canConfirmClasses(list?.length)}
            busy={saveSettings.isPending}
            onPress={onConfirm}
          />
        </>
      }
    >
      {items.isError && (
        <View style={styles.block}>
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {s.loadFailed}
          </Text>
          <Button
            label={s.retry}
            variant="secondary"
            onPress={() => {
              void items.refetch();
            }}
          />
        </View>
      )}
      {list !== undefined && list.length === 0 && <Text style={styles.note}>{s.empty}</Text>}
      {list !== undefined && list.length > 0 && (
        <ListGroup>
          {list.map((item) => (
            <ListRow
              key={item.id}
              title={item.label}
              detail={classDetail(item)}
              value={s.edit}
              accessibilityHint={s.editHint}
              onPress={() => {
                router.push(editClassRoute(item.id));
              }}
            />
          ))}
        </ListGroup>
      )}

      <Button
        label={s.add}
        variant="secondary"
        onPress={() => {
          router.push(routes.newClass);
        }}
      />

      {shownBuffer !== undefined && (
        <Card style={styles.buffer}>
          <View style={styles.bufferText}>
            <Text style={styles.bufferTitle}>{s.arriveTitle}</Text>
            <Text style={styles.note}>{s.arriveDetail}</Text>
          </View>
          <Stepper
            value={shownBuffer}
            bounds={arriveBufferMinutes}
            accessibilityLabel={s.arriveTitle}
            onChange={(v) => {
              saveSettings.reset();
              setBuffer(v);
            }}
          />
        </Card>
      )}
    </OnboardingScreen>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  block: { gap: theme.spacing.blockGap },
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.body, color: c.warn },
  buffer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  bufferText: { flexGrow: 1, flexShrink: 1, minWidth: 120 },
  bufferTitle: { ...theme.type.body, color: c.ink },
});
