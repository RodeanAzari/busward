import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { addDays, formatDate } from '../class-entry/dates';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Sheet } from '../components/Sheet';
import { TextField } from '../components/TextField';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { checkPauseDate, MAX_PAUSE_DAYS, PAUSE_PRESETS } from './pause';

const s = strings.schedule.pauseSheet;
const presetLabel = { 1: s.preset1, 7: s.preset7, 14: s.preset14 } as const;

type Props = {
  visible: boolean;
  onClose: () => void;
  today: string;
  pending: boolean;
  failed: boolean;
  onConfirm: (until: string) => void;
};

/**
 * "Pause until <date>" (CLAUDE.md §2.4 item 8). Not designed: three quick choices as chips, or
 * a typed date, then one button that says the date. Alerts start again on that date.
 */
export function PauseSheet({ visible, onClose, today, pending, failed, onConfirm }: Props) {
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const checked = checkPauseDate(text, today);
  const error =
    touched && !checked.ok ? fill(s.errors[checked.reason], { days: MAX_PAUSE_DAYS }) : undefined;

  return (
    <Sheet visible={visible} title={s.title} onClose={onClose} closeLabel={s.back}>
      <Text style={styles.body}>{s.intro}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {PAUSE_PRESETS.map((days) => {
          const date = addDays(today, days);
          return (
            <Chip
              key={days}
              role="radio"
              label={presetLabel[days]}
              accessibilityLabel={fill(s.presetA11y, {
                label: presetLabel[days],
                date: formatDate(date),
              })}
              selected={checked.ok && checked.until === date}
              onPress={() => {
                setText(date);
                setTouched(true);
              }}
            />
          );
        })}
      </View>
      <TextField
        label={s.dateLabel}
        value={text}
        onChangeText={setText}
        onBlur={() => {
          setTouched(true);
        }}
        error={error}
        keyboardType="numbers-and-punctuation"
        autoCorrect={false}
        autoComplete="off"
        maxLength={10}
      />
      {failed && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {strings.schedule.sheet.failed}
        </Text>
      )}
      <Button
        label={
          pending
            ? strings.schedule.sheet.saving
            : checked.ok
              ? fill(s.confirm, { date: formatDate(checked.until) })
              : s.pickDate
        }
        disabled={pending || !checked.ok}
        busy={pending}
        onPress={() => {
          if (checked.ok) onConfirm(checked.until);
        }}
      />
    </Sheet>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  body: { ...theme.type.body, color: c.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  error: { ...theme.type.body, color: c.warn },
});
