import { router } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextInputInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { TextField } from '../components/TextField';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { parseEndTime, parseStartTime } from './clock';
import { formatDate } from './dates';
import { BuildingField, DayPicker, TimeField } from './fields';
import {
  errorMessage,
  limits,
  toggleWeekday,
  validateClassForm,
  type ClassFormValues,
  type FormField,
} from './form';

const s = strings.classEntry;

type Props = {
  title: string;
  values: ClassFormValues;
  onChange: (values: ClassFormValues) => void;
  /** Field errors appear only after the first save attempt, not while typing. */
  showErrors: boolean;
  /** A confirmation above the form ("Saved MATH 1600. Add the next class."). */
  notice?: string | undefined;
  /** Why the last save or delete failed; the form stays as typed. */
  serverError?: string | undefined;
  /** Save buttons. */
  actions: ReactNode;
  /** Below the buttons (delete on the edit screen). */
  footer?: ReactNode;
};

/**
 * Manual class entry and edit (CLAUDE.md §6 item 2). Not designed: composed from the shared
 * Button and Card and local fields on tokens (DESIGN.md "Needed for launch but not designed").
 * Order follows the timetable: course code, building, room, days, start, end, dates. Return
 * on the keyboard moves to the next field.
 */
export function ClassForm({
  title,
  values,
  onChange,
  showErrors,
  notice,
  serverError,
  actions,
  footer,
}: Props) {
  const start = useRef<TextInputInstance>(null);
  const end = useRef<TextInputInstance>(null);
  const [editDates, setEditDates] = useState(false);
  const [pickingBuilding, setPickingBuilding] = useState(false);

  const set = (patch: Partial<ClassFormValues>) => {
    onChange({ ...values, ...patch });
  };
  const checked = validateClassForm(values);
  const errors = checked.ok ? {} : checked.errors;
  const err = (f: FormField) => {
    const code = errors[f];
    return showErrors && code !== undefined ? errorMessage(code) : undefined;
  };
  const startResult = parseStartTime(values.start);
  const endResult = parseEndTime(values.end, startResult.ok ? startResult.secs : null);
  const dateErrors = err('firstDate') !== undefined || err('lastDate') !== undefined;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Button
            label={s.cancel}
            variant="text"
            accessibilityHint={s.cancelHint}
            onPress={() => {
              goBack();
            }}
            style={styles.back}
          />
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          <Text style={styles.body}>{s.intro}</Text>

          {notice !== undefined && (
            <Card>
              <Text style={styles.notice} accessibilityLiveRegion="polite">
                {notice}
              </Text>
            </Card>
          )}

          <TextField
            label={s.label}
            hint={fill(s.labelHint, { max: limits.label })}
            error={err('label')}
            value={values.label}
            onChangeText={(label) => {
              set({ label });
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={limits.label}
            returnKeyType="next"
            submitBehavior="blurAndSubmit"
            onSubmitEditing={() => {
              setPickingBuilding(true);
            }}
          />
          <BuildingField
            value={values.building}
            onChange={(code) => {
              set({ building: code });
            }}
            error={err('building')}
            forLabel={values.label}
            picking={pickingBuilding}
            onPickingChange={setPickingBuilding}
          />
          <TextField
            label={s.room}
            error={err('room')}
            value={values.room}
            onChangeText={(text) => {
              set({ room: text });
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={limits.room}
            returnKeyType="next"
            submitBehavior="blurAndSubmit"
          />
          <DayPicker
            value={values.weekdays}
            onToggle={(day) => {
              set({ weekdays: toggleWeekday(values.weekdays, day) });
            }}
            error={err('weekdays')}
          />
          <TimeField
            ref={start}
            label={s.start}
            value={values.start}
            result={startResult}
            onChange={(text) => {
              set({ start: text });
            }}
            error={err('start')}
            onSubmitEditing={() => end.current?.focus()}
          />
          <TimeField
            ref={end}
            label={s.end}
            value={values.end}
            result={endResult}
            onChange={(text) => {
              set({ end: text });
            }}
            error={err('end')}
            submitBehavior="blurAndSubmit"
          />

          <Card>
            <Text style={styles.rowTitle}>{s.dates}</Text>
            <Text style={styles.body}>
              {fill(s.dateRange, {
                first: formatDate(values.firstDate),
                last: formatDate(values.lastDate),
              })}
            </Text>
            <Text style={styles.secondary}>{s.datesNote}</Text>
            {editDates || dateErrors ? (
              <View style={styles.dates}>
                <TextField
                  label={s.firstDate}
                  error={err('firstDate')}
                  value={values.firstDate}
                  onChangeText={(firstDate) => {
                    set({ firstDate });
                  }}
                  keyboardType="numbers-and-punctuation"
                  autoCorrect={false}
                  autoComplete="off"
                  maxLength={10}
                />
                <TextField
                  label={s.lastDate}
                  error={err('lastDate')}
                  value={values.lastDate}
                  onChangeText={(lastDate) => {
                    set({ lastDate });
                  }}
                  keyboardType="numbers-and-punctuation"
                  autoCorrect={false}
                  autoComplete="off"
                  maxLength={10}
                />
              </View>
            ) : (
              <Button
                label={s.changeDates}
                variant="secondary"
                size="compact"
                onPress={() => {
                  setEditDates(true);
                }}
              />
            )}
          </Card>

          {showErrors && !checked.ok && (
            <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
              {s.fixErrors}
            </Text>
          )}
          {serverError !== undefined && (
            <Card tone="prompt">
              <Text
                style={styles.serverError}
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
              >
                {serverError}
              </Text>
            </Card>
          )}
          {actions}
          {footer}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Back to wherever the form was opened from; to the Schedule tab if opened directly. */
export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/schedule');
}

const c = theme.colours;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  flex: { flex: 1 },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  back: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  title: { ...theme.type.screenTitle, color: c.ink },
  body: { ...theme.type.body, color: c.ink },
  secondary: { ...theme.type.secondary, color: c.muted },
  rowTitle: { ...theme.type.rowTitle, color: c.ink },
  notice: { ...theme.type.bodyMedium, color: c.good },
  dates: { gap: theme.spacing.blockGap },
  error: { ...theme.type.rowTitle, color: c.warn },
  serverError: { ...theme.type.bodyMedium, color: c.promptInk },
});
