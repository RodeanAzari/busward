import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useCreateScheduleItem } from '../../api/hooks';
import { ClassForm, goBack } from '../../class-entry/ClassForm';
import { transitToday } from '../../class-entry/dates';
import { emptyClassForm, nextClassForm, validateClassForm } from '../../class-entry/form';
import { saveErrorMessage } from '../../class-entry/save-error';
import { Button } from '../../components/Button';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.classEntry;

/**
 * Add a class by hand (CLAUDE.md §6 item 2). "Save and add another" keeps the screen open with
 * a blank form and the same dates, so several classes go in without leaving it.
 */
export default function NewClass() {
  const [values, setValues] = useState(() => emptyClassForm(transitToday(new Date())));
  const [showErrors, setShowErrors] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [serverError, setServerError] = useState<string>();
  /** Counts saved classes; a new count remounts the form, scrolled to the top. */
  const [round, setRound] = useState(0);
  const create = useCreateScheduleItem();

  const save = (another: boolean) => {
    const checked = validateClassForm(values);
    if (!checked.ok) {
      setShowErrors(true);
      return;
    }
    setServerError(undefined);
    create.mutate(checked.request, {
      onSuccess: (saved) => {
        if (!another) {
          goBack();
          return;
        }
        setValues(nextClassForm(values));
        setShowErrors(false);
        setNotice(fill(s.saved, { label: saved.label }));
        setRound((r) => r + 1);
      },
      onError: (error) => {
        setServerError(saveErrorMessage(error, 'save'));
      },
    });
  };

  const pending = create.isPending;
  return (
    <ClassForm
      key={round}
      title={s.newTitle}
      values={values}
      onChange={setValues}
      showErrors={showErrors}
      notice={notice}
      serverError={serverError}
      actions={
        <View style={styles.actions}>
          <Button
            label={pending ? s.saving : s.save}
            disabled={pending}
            busy={pending}
            onPress={() => {
              save(false);
            }}
          />
          <Button
            label={s.saveAndAdd}
            variant="secondary"
            disabled={pending}
            onPress={() => {
              save(true);
            }}
          />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  actions: { gap: theme.spacing.blockGap },
});
