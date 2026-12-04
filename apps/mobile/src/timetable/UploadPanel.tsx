import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';
import type { ReadPage } from './import-store';
import { pickTimetableFile } from './pick-file';
import { readTimetable, type ReadOutcome } from './read';

const s = strings.timetableImport;

/** What to tell the student after a pick that did not produce a timetable; null for none. */
function problem(outcome: ReadOutcome): string | null {
  switch (outcome.kind) {
    case 'read':
    case 'cancelled':
      return null;
    case 'too_big':
      return s.errors.tooBig;
    case 'read_failed':
      return s.errors.readFailed;
    case 'not_a_timetable':
      return s.errors.notTimetable;
  }
}

/**
 * The body of 03-upload-timetable: the three steps, the upload button and the privacy line.
 * The design's dashed upload area is a primary button here (one control, 44 pt or more, read
 * as a button). A cancelled pick changes nothing; a file that is not a timetable says why in
 * words, and the screen's "Type my classes in instead" stays as the way forward.
 */
export function UploadPanel({ onRead }: { onRead: (page: ReadPage) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = () => {
    setBusy(true);
    setError(null);
    const failed = (e: unknown): ReadOutcome => ({ kind: 'read_failed', error: e });
    // readTimetable reports failures as outcomes; the catch is for a bug in the reader itself.
    void readTimetable(pickTimetableFile)
      .catch(failed)
      .then((outcome) => {
        setBusy(false);
        if (outcome.kind === 'read_failed' && __DEV__) {
          const e = outcome.error;
          console.warn('Timetable read failed', e instanceof Error ? e.name : typeof e);
        }
        setError(problem(outcome));
        if (outcome.kind === 'read') onRead(outcome.page);
      });
  };

  const steps = [s.step1, s.step2, s.step3];
  return (
    <>
      <Card>
        {steps.map((text, i) => (
          <View
            key={text}
            style={styles.step}
            accessible
            accessibilityLabel={`${String(i + 1)}. ${text}`}
          >
            <View style={styles.number}>
              <Text style={styles.numberText}>{String(i + 1)}</Text>
            </View>
            <Text style={styles.stepText}>{text}</Text>
          </View>
        ))}
      </Card>
      <Button
        label={busy ? s.reading : s.upload}
        accessibilityHint={s.uploadHint}
        disabled={busy}
        busy={busy}
        onPress={upload}
      />
      {error !== null && (
        <Card tone="prompt">
          <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
            {error}
          </Text>
        </Card>
      )}
      <Text style={styles.privacy}>{s.privacy}</Text>
    </>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: theme.spacing.blockGap, alignItems: 'flex-start' },
  // 28 round in the design; minWidth/minHeight so a large number still fits.
  number: {
    minWidth: 28,
    minHeight: 28,
    paddingHorizontal: 6,
    borderRadius: theme.radii.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: { ...theme.type.rowTitle, color: c.onAccent },
  stepText: { ...theme.type.body, color: c.ink, flex: 1 },
  error: { ...theme.type.bodyMedium, color: c.promptInk },
  privacy: { ...theme.type.secondary, color: c.muted },
});
