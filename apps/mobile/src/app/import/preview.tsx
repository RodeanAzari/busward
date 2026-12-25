import { MAX_SCHEDULE_ITEMS } from '@busward/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSaveImportedRows, useScheduleItems } from '../../api/hooks';
import { academicCalendar } from '../../campus/calendar';
import { BuildingPicker } from '../../campus/BuildingPicker';
import { buildings } from '../../campus/buildings';
import { transitToday } from '../../class-entry/dates';
import { saveErrorMessage } from '../../class-entry/save-error';
import { Button } from '../../components/Button';
import { ListGroup, ListRow } from '../../components/ListRow';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { routes } from '../../onboarding/steps';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';
import { importStore } from '../../timetable/import-store';
import { PreviewRowCard, groupTitle } from '../../timetable/PreviewParts';
import {
  canSave,
  classLabel,
  groupRows,
  saveBlockers,
  setIncluded,
  toPreview,
  withBuilding,
  type ImportPreview,
  type PreviewRow,
} from '../../timetable/to-items';

const s = strings.timetableImport.preview;

/**
 * The timetable import preview (CLAUDE.md §6), after 04-check-classes: every class read from
 * the saved page, grouped by term, each with an include switch; rows with a problem say it in
 * words and offer "Pick building". Nothing is sent to the server until Save. Opened from
 * onboarding step 2 (`?from=onboarding`, then on to Check classes) or from the Schedule tab
 * (back to Schedule).
 */
export default function ImportPreviewScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const onboarding = from === 'onboarding';
  // Taken from the store once; the store lets go of it, so the classes live only on this screen.
  const [page] = useState(() => importStore.getState().page);
  useEffect(() => {
    importStore.getState().setPage(null);
  }, []);

  const items = useScheduleItems();
  const save = useSaveImportedRows();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [rows, setRows] = useState<readonly PreviewRow[]>([]);
  /** Classes on the server, for the item limit: those there before, plus those saved here. */
  const [savedCount, setSavedCount] = useState(0);
  const [partial, setPartial] = useState<string | null>(null);
  const [picking, setPicking] = useState<PreviewRow | null>(null);

  useEffect(() => {
    if (preview !== null || page === null || items.data === undefined) return;
    const p = toPreview(page, {
      buildings,
      calendar: academicCalendar,
      today: transitToday(new Date()),
      existing: items.data.items,
    });
    setPreview(p);
    setRows(p.rows);
    setSavedCount(items.data.items.length);
  }, [preview, page, items.data]);

  const finish = () => {
    if (onboarding) router.replace(routes.checkClasses);
    else router.dismissTo('/schedule');
  };
  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace(onboarding ? routes.addClasses : '/schedule');
  };
  const update = (key: string, change: (r: PreviewRow) => PreviewRow) => {
    setRows((all) => all.map((r) => (r.key === key ? change(r) : r)));
  };

  if (page === null) {
    return (
      <OnboardingScreen title={s.titleNone} footer={<Button label={s.back} onPress={leave} />}>
        <Text style={styles.body}>{s.missing}</Text>
      </OnboardingScreen>
    );
  }
  if (preview === null) {
    return (
      <OnboardingScreen
        title={strings.timetableImport.title}
        footer={<Button label={s.back} variant="secondary" onPress={leave} />}
      >
        {items.isError ? (
          <>
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {s.loadFailed}
            </Text>
            <Button label={s.retry} variant="secondary" onPress={() => void items.refetch()} />
          </>
        ) : (
          <Text style={styles.body}>{strings.timetableImport.reading}</Text>
        )}
      </OnboardingScreen>
    );
  }

  const included = rows.filter((r) => r.include).length;
  const blockers = saveBlockers(rows, savedCount);
  const ready = canSave(rows, savedCount);
  const pending = save.isPending;

  const onSave = () => {
    const toSave = rows.filter((r) => r.include);
    setPartial(null);
    save.mutate(toSave, {
      onSuccess: (out) => {
        if (!out.failed) {
          finish();
          return;
        }
        // Saved rows leave the list, so Save now offers only the rest.
        const done = new Set(out.savedKeys);
        setRows((all) => all.filter((r) => !done.has(r.key)));
        setSavedCount((n) => n + out.savedKeys.length);
        setPartial(
          fill(s.partial, {
            saved: out.savedKeys.length,
            total: toSave.length,
            left: toSave.length - out.savedKeys.length,
            reason: saveErrorMessage(out.error, 'save'),
          }),
        );
      },
      onError: (error) => {
        setPartial(saveErrorMessage(error, 'save'));
      },
    });
  };

  const title =
    rows.length === 0
      ? s.titleNone
      : rows.length === 1
        ? s.titleOne
        : fill(s.titleOther, { count: rows.length });
  const saveLabel = pending
    ? s.saving
    : included === 0
      ? s.saveNone
      : included === 1
        ? s.saveOne
        : fill(s.saveOther, { count: included });

  return (
    <OnboardingScreen
      {...(onboarding && { step: 2 as const })}
      title={title}
      {...(rows.length > 0 && { subtitle: s.subtitle })}
      footer={
        <>
          {blockers.needBuilding > 0 && (
            <Text style={styles.error}>
              {blockers.needBuilding === 1
                ? s.needBuildingOne
                : fill(s.needBuildingOther, { count: blockers.needBuilding })}
            </Text>
          )}
          {blockers.overLimit > 0 && (
            <Text style={styles.error}>
              {fill(s.overLimit, { max: MAX_SCHEDULE_ITEMS, count: blockers.overLimit })}
            </Text>
          )}
          {partial !== null && (
            <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
              {partial}
            </Text>
          )}
          {rows.length > 0 ? (
            <>
              <Button
                label={saveLabel}
                disabled={!ready || pending}
                busy={pending}
                onPress={onSave}
              />
              <Button
                label={strings.timetableImport.cancel}
                variant="text"
                accessibilityHint={strings.timetableImport.cancelHint}
                disabled={pending}
                onPress={leave}
              />
            </>
          ) : (
            <Button label={s.done} onPress={leave} />
          )}
        </>
      }
    >
      {preview.alreadySaved > 0 && (
        <Text style={styles.note}>
          {preview.alreadySaved === 1
            ? s.alreadySavedOne
            : fill(s.alreadySavedOther, { count: preview.alreadySaved })}
        </Text>
      )}
      {preview.rows.length === 0 && <Text style={styles.body}>{s.nothingNew}</Text>}

      {groupRows(rows).map(({ group, rows: inGroup }) => (
        <View key={group} style={styles.group}>
          <Text style={styles.groupTitle} accessibilityRole="header">
            {groupTitle(group, preview.terms)}
          </Text>
          {inGroup.map((row) => (
            <PreviewRowCard
              key={row.key}
              row={row}
              disabled={pending}
              onInclude={(include) => {
                update(row.key, (r) => setIncluded(r, include));
              }}
              onPickBuilding={() => {
                setPicking(row);
              }}
            />
          ))}
        </View>
      ))}

      {preview.skipped.length > 0 && (
        <View style={styles.group}>
          <Text style={styles.groupTitle} accessibilityRole="header">
            {s.skippedTitle}
          </Text>
          <ListGroup>
            {preview.skipped.map((k, i) => (
              <ListRow key={i} title={classLabel(k)} detail={s.skipped[k.reason]} />
            ))}
          </ListGroup>
        </View>
      )}

      <BuildingPicker
        visible={picking !== null}
        forLabel={picking?.label ?? ''}
        onClose={() => {
          setPicking(null);
        }}
        onPick={(code) => {
          if (picking !== null) update(picking.key, (r) => withBuilding(r, code));
          setPicking(null);
        }}
      />
    </OnboardingScreen>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  body: { ...theme.type.body, color: c.ink },
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.bodyMedium, color: c.warn },
  group: { gap: theme.spacing.blockGap / 2 },
  groupTitle: { ...theme.type.cardHeadline, color: c.ink },
});
