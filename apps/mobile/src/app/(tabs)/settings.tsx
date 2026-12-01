import type { SettingsResponse } from '@bustle/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Share, StyleSheet, Text, View } from 'react-native';
import { useExportMyData } from '../../api/daily-hooks';
import { useDeleteMyData, useSaveSettings, useSettings } from '../../api/hooks';
import { TimeField } from '../../class-entry/fields';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ListGroup, ListRow } from '../../components/ListRow';
import { Stepper } from '../../components/Stepper';
import { SectionLabel, TabScreen } from '../../components/TabScreen';
import { DemoSettings, useDemoActive } from '../../demo/ui';
import { arriveBufferMinutes } from '../../onboarding/arrive-buffer';
import { routes } from '../../onboarding/steps';
import {
  checkQuietHours,
  formFromSettings,
  headsUpMinutes,
  isDirty,
  settingsFromForm,
  type SettingsForm,
} from '../../settings/form';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.settings;
/** CLAUDE.md §11: the LTC open data page, linked from About. */
const LTC_OPEN_DATA_URL = 'https://www.londontransit.ca/open-data/';

/**
 * 11-settings (Phase 1 parts): timing, lock-screen class names, quiet hours, export, delete,
 * About. Left out: "Leave alerts" (the server has no such switch; turning alerts off is the
 * phone's notification setting), food and coffee and night-before summary (Phase 2), Ride mode
 * (Phase 3), insights (Phase 2), "Upload new timetable" (M8). Privacy policy and support links
 * are left out until their URLs exist (H7); a dead link would fail §12.0.
 */
export default function Settings() {
  const settings = useSettings();
  // Here, not in the editor: the editor is replaced after a save, and "Saved" must survive it.
  const save = useSaveSettings();
  // The demo holds nothing on a server, so there is nothing to export or delete.
  const demo = useDemoActive();
  return (
    <TabScreen title={s.title}>
      {settings.data === undefined ? (
        settings.isError ? (
          <>
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {s.loadFailed}
            </Text>
            <Button label={s.retry} variant="secondary" onPress={() => void settings.refetch()} />
          </>
        ) : (
          <Text style={styles.note}>{s.loading}</Text>
        )
      ) : (
        // A fresh form whenever the saved settings change (after a save), but not on a pause.
        <SettingsEditor
          key={JSON.stringify(formFromSettings(settings.data))}
          saved={settings.data}
          save={save}
        />
      )}
      {!demo && <DataSection />}
      <DemoSettings />
      <About />
      {__DEV__ && (
        <Button
          label={strings.dev.galleryLink}
          variant="secondary"
          onPress={() => {
            router.push('/dev-gallery');
          }}
        />
      )}
    </TabScreen>
  );
}

function SettingsEditor({
  saved,
  save,
}: {
  saved: SettingsResponse;
  save: ReturnType<typeof useSaveSettings>;
}) {
  const [form, setForm] = useState<SettingsForm>(() => formFromSettings(saved));
  const [showErrors, setShowErrors] = useState(false);
  const update = (patch: Partial<SettingsForm>) => {
    save.reset();
    setForm((f) => ({ ...f, ...patch }));
  };
  const quiet = checkQuietHours(form);
  const err = (e: keyof typeof s.quietErrors | undefined) =>
    showErrors && e !== undefined ? s.quietErrors[e] : undefined;
  const dirty = isDirty(form, saved);

  const onSave = () => {
    const checked = settingsFromForm(form);
    if (!checked.ok) {
      setShowErrors(true);
      return;
    }
    save.mutate(checked.body);
  };

  return (
    <>
      <SectionLabel>{s.timing}</SectionLabel>
      <Card>
        <StepperRow
          title={s.arriveTitle}
          value={form.arriveBuffer}
          bounds={arriveBufferMinutes}
          onChange={(arriveBuffer) => {
            update({ arriveBuffer });
          }}
        />
        <StepperRow
          title={s.headsUpTitle}
          value={form.headsUp}
          bounds={headsUpMinutes}
          onChange={(headsUp) => {
            update({ headsUp });
          }}
        />
      </Card>

      <SectionLabel>{s.alerts}</SectionLabel>
      <ListGroup>
        <ListRow
          title={s.classNames}
          detail={s.classNamesDetail}
          toggle={{
            value: form.showClassNames,
            onValueChange: (showClassNames) => {
              update({ showClassNames });
            },
          }}
        />
        <ListRow
          title={s.quietTitle}
          detail={s.quietDetail}
          toggle={{
            value: form.quietOn,
            onValueChange: (quietOn) => {
              update({ quietOn });
            },
          }}
        />
      </ListGroup>
      {form.quietOn && (
        <Card>
          <TimeField
            label={s.quietStart}
            value={form.quietStart}
            result={quiet.start}
            error={err(quiet.startError)}
            onChange={(quietStart) => {
              update({ quietStart });
            }}
          />
          <TimeField
            label={s.quietEnd}
            value={form.quietEnd}
            result={quiet.end}
            error={err(quiet.endError)}
            onChange={(quietEnd) => {
              update({ quietEnd });
            }}
          />
        </Card>
      )}

      {save.isSuccess && !dirty && (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {s.saved}
        </Text>
      )}
      {save.isError && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.saveFailed}
        </Text>
      )}
      {showErrors && !settingsFromForm(form).ok && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.fixErrors}
        </Text>
      )}
      {dirty && (
        <View style={styles.saveRow}>
          <Button
            label={save.isPending ? s.saving : s.save}
            disabled={save.isPending}
            busy={save.isPending}
            onPress={onSave}
          />
          <Button
            label={s.discard}
            variant="text"
            disabled={save.isPending}
            onPress={() => {
              setShowErrors(false);
              save.reset();
              setForm(formFromSettings(saved));
            }}
          />
        </View>
      )}
    </>
  );
}

function StepperRow(props: {
  title: string;
  value: number;
  bounds: { min: number; max: number; step: number };
  onChange: (v: number) => void;
}) {
  return (
    <View style={styles.stepperRow}>
      <Text style={styles.rowTitle}>{props.title}</Text>
      <Stepper
        value={props.value}
        bounds={props.bounds}
        accessibilityLabel={props.title}
        onChange={props.onChange}
      />
    </View>
  );
}

function DataSection() {
  const exportData = useExportMyData();
  const remove = useDeleteMyData();

  const onExport = () => {
    exportData.mutate(undefined, {
      onSuccess: (data) => {
        // The student chooses where it goes; nothing is sent anywhere by Bustle.
        Share.share({ title: s.exportTitle, message: JSON.stringify(data, null, 2) }).catch(() => {
          // Dismissing or a share failure leaves nothing to undo.
        });
      },
    });
  };

  const onDelete = () => {
    Alert.alert(s.deleteConfirmTitle, s.deleteConfirmBody, [
      { text: s.deleteCancel, style: 'cancel' },
      {
        text: s.deleteConfirm,
        style: 'destructive',
        onPress: () => {
          remove.mutate(undefined, {
            onSuccess: () => {
              router.replace(routes.welcome);
            },
          });
        },
      },
    ]);
  };

  return (
    <>
      <SectionLabel>{s.data}</SectionLabel>
      <ListGroup>
        <ListRow
          title={exportData.isPending ? s.exporting : s.export}
          detail={s.exportDetail}
          busy={exportData.isPending}
          onPress={() => {
            if (!exportData.isPending) onExport();
          }}
        />
        <ListRow
          title={remove.isPending ? s.deleting : s.delete}
          detail={s.deleteDetail}
          tone="destructive"
          busy={remove.isPending}
          onPress={() => {
            if (!remove.isPending) onDelete();
          }}
        />
      </ListGroup>
      {exportData.isError && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.exportFailed}
        </Text>
      )}
      {remove.isError && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.deleteFailed}
        </Text>
      )}
    </>
  );
}

function About() {
  const [openFailed, setOpenFailed] = useState(false);
  return (
    <>
      <SectionLabel>{s.about}</SectionLabel>
      <Card>
        <Text style={styles.body}>{s.disclaimer}</Text>
        <Text style={styles.body}>{s.estimates}</Text>
        <Button
          label={s.openData}
          variant="secondary"
          size="compact"
          accessibilityHint={s.openDataHint}
          onPress={() => {
            setOpenFailed(false);
            // The system browser, never an in-app WebView (CLAUDE.md §10.2).
            Linking.openURL(LTC_OPEN_DATA_URL).catch(() => {
              setOpenFailed(true);
            });
          }}
        />
        {openFailed && (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {s.openFailed}
          </Text>
        )}
      </Card>
    </>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  note: { ...theme.type.secondary, color: c.muted },
  body: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.body, color: c.warn },
  rowTitle: { ...theme.type.body, color: c.ink, flexGrow: 1, flexShrink: 1, minWidth: 120 },
  stepperRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  saveRow: { gap: theme.spacing.blockGap / 2 },
});
