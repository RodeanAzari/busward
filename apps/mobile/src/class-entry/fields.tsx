import type { Ref } from 'react';
import { StyleSheet, Text, View, type SubmitBehavior, type TextInputInstance } from 'react-native';
import { BuildingPicker } from '../campus/BuildingPicker';
import { Chip } from '../components/Chip';
import { ListGroup, ListRow } from '../components/ListRow';
import { fieldStyles, TextField } from '../components/TextField';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { formatClock, meridiemOf, withMeridiem, type ClockResult } from './clock';
import { buildingRow } from './form';

const s = strings.classEntry;

type FocusChain = {
  ref?: Ref<TextInputInstance>;
  onSubmitEditing?: () => void;
  submitBehavior?: SubmitBehavior;
};

/**
 * The building, picked from the bundled list by code or name (CLAUDE.md §6 item 2) with the
 * picker the timetable import uses. The row shows the building's name and code, or the code
 * alone, marked, when an older class holds one the list does not know (the form then asks for
 * a new pick rather than guessing). The form owns whether the picker is open, so Return on the
 * course code can open it.
 */
export function BuildingField({
  value,
  onChange,
  error,
  forLabel,
  picking,
  onPickingChange,
}: {
  value: string;
  onChange: (code: string) => void;
  error: string | undefined;
  /** The class's course code, shown in the picker. */
  forLabel: string;
  picking: boolean;
  onPickingChange: (picking: boolean) => void;
}) {
  const { title, detail } = buildingRow(value);
  return (
    <View style={styles.field}>
      <Text style={fieldStyles.label} accessibilityRole="header">
        {s.building}
      </Text>
      <ListGroup>
        <ListRow
          title={title}
          {...(detail !== undefined && { detail })}
          accessibilityHint={s.buildingPickHint}
          onPress={() => {
            onPickingChange(true);
          }}
        />
      </ListGroup>
      {error !== undefined && <Text style={fieldStyles.error}>{error}</Text>}
      <BuildingPicker
        visible={picking}
        forLabel={forLabel.trim() === '' ? s.buildingForUnnamed : forLabel.trim()}
        onPick={(code) => {
          onPickingChange(false);
          onChange(code);
        }}
        onClose={() => {
          onPickingChange(false);
        }}
      />
    </View>
  );
}

/** Mon–Sun as chips; pick any number. */
export function DayPicker({
  value,
  onToggle,
  error,
}: {
  value: readonly number[];
  onToggle: (day: number) => void;
  error: string | undefined;
}) {
  const days = [1, 2, 3, 4, 5, 6, 7] as const;
  return (
    <View style={styles.field} accessibilityRole="none">
      <Text style={fieldStyles.label} accessibilityRole="header">
        {s.days}
      </Text>
      <View style={styles.wrap}>
        {days.map((d) => (
          <Chip
            key={d}
            role="checkbox"
            label={s.dayShort[`d${String(d)}` as keyof typeof s.dayShort]}
            accessibilityLabel={s.dayNames[`d${String(d)}` as keyof typeof s.dayNames]}
            selected={value.includes(d)}
            onPress={() => {
              onToggle(d);
            }}
          />
        ))}
      </View>
      {error !== undefined && <Text style={fieldStyles.error}>{error}</Text>}
    </View>
  );
}

/**
 * A typed time with an am/pm choice beside it. Under it: the time as understood ("9:30 am"),
 * marked when am or pm was guessed, or the error. Tapping am or pm rewrites the text with the
 * chosen half of the day, so it is no longer a guess.
 */
export function TimeField({
  label,
  value,
  result,
  onChange,
  error,
  ...focus
}: {
  label: string;
  value: string;
  result: ClockResult;
  onChange: (text: string) => void;
  error: string | undefined;
} & FocusChain) {
  const understood = result.ok
    ? result.guessed
      ? fill(s.timeGuessed, { time: formatClock(result.secs) })
      : formatClock(result.secs)
    : s.timeHint;
  const half = result.ok ? meridiemOf(result.secs) : null;
  const pick = (m: 'am' | 'pm') => {
    if (result.ok) onChange(withMeridiem(result.secs, m));
  };
  return (
    <TextField
      label={label}
      hint={understood}
      error={error}
      value={value}
      onChangeText={onChange}
      keyboardType="numbers-and-punctuation"
      autoCorrect={false}
      autoComplete="off"
      maxLength={10}
      returnKeyType="next"
      submitBehavior="submit"
      {...focus}
      trailing={
        <View style={styles.pair} accessibilityRole="radiogroup" accessibilityLabel={label}>
          <Chip
            role="radio"
            label={s.am}
            accessibilityLabel={s.amLabel}
            selected={half === 'am'}
            disabled={!result.ok}
            onPress={() => {
              pick('am');
            }}
          />
          <Chip
            role="radio"
            label={s.pm}
            accessibilityLabel={s.pmLabel}
            selected={half === 'pm'}
            disabled={!result.ok}
            onPress={() => {
              pick('pm');
            }}
          />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pair: { flexDirection: 'row', gap: 8 },
});
