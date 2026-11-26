import type { ScheduleItem } from '@bustle/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useDeleteScheduleItem, useScheduleItems, useUpdateScheduleItem } from '../../api/hooks';
import { ClassForm, goBack } from '../../class-entry/ClassForm';
import { formFromItem, hiddenFieldsOf, validateClassForm } from '../../class-entry/form';
import { saveErrorMessage } from '../../class-entry/save-error';
import { Button } from '../../components/Button';
import { ListGroup, ListRow } from '../../components/ListRow';
import { PlaceholderScreen } from '../../components/PlaceholderScreen';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.classEntry;

/** Edit or delete one class (CLAUDE.md §6 item 2). */
export default function EditClass() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const items = useScheduleItems();
  const update = useUpdateScheduleItem();
  const remove = useDeleteScheduleItem();
  const item = items.data?.items.find((i) => i.id === id);

  if (item !== undefined) {
    return <EditForm key={item.id} item={item} update={update} remove={remove} />;
  }
  // Deleting refreshes the list before the screen closes; show nothing rather than "not found".
  if (remove.isPending || remove.isSuccess) return null;
  if (items.isPending) return <PlaceholderScreen title={s.editTitle} body={s.loading} />;
  return (
    <PlaceholderScreen title={s.editTitle} body={items.isError ? s.loadError : s.notFound}>
      {items.isError && (
        <Button
          label={s.retry}
          onPress={() => {
            void items.refetch();
          }}
        />
      )}
      <Button label={s.back} variant="text" onPress={goBack} />
    </PlaceholderScreen>
  );
}

function EditForm({
  item,
  update,
  remove,
}: {
  item: ScheduleItem;
  update: ReturnType<typeof useUpdateScheduleItem>;
  remove: ReturnType<typeof useDeleteScheduleItem>;
}) {
  const [values, setValues] = useState(() => formFromItem(item));
  const [showErrors, setShowErrors] = useState(false);
  const [serverError, setServerError] = useState<string>();
  const pending = update.isPending || remove.isPending;

  const save = () => {
    const checked = validateClassForm(values, hiddenFieldsOf(item));
    if (!checked.ok) {
      setShowErrors(true);
      return;
    }
    setServerError(undefined);
    update.mutate(
      { id: item.id, item: checked.request },
      {
        onSuccess: goBack,
        onError: (error) => {
          setServerError(saveErrorMessage(error, 'save'));
        },
      },
    );
  };

  const confirmDelete = () => {
    Alert.alert(s.deleteConfirmTitle, fill(s.deleteConfirmBody, { label: item.label }), [
      { text: s.deleteCancel, style: 'cancel' },
      {
        text: s.deleteConfirm,
        style: 'destructive',
        onPress: () => {
          setServerError(undefined);
          remove.mutate(item.id, {
            onSuccess: goBack,
            onError: (error) => {
              setServerError(saveErrorMessage(error, 'delete'));
            },
          });
        },
      },
    ]);
  };

  return (
    <ClassForm
      title={s.editTitle}
      values={values}
      onChange={setValues}
      showErrors={showErrors}
      serverError={serverError}
      actions={
        <Button
          label={update.isPending ? s.saving : s.saveChanges}
          disabled={pending}
          onPress={save}
        />
      }
      footer={
        <View style={styles.footer}>
          <ListGroup>
            <ListRow
              title={s.delete}
              tone="destructive"
              {...(!pending && { onPress: confirmDelete })}
            />
          </ListGroup>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  footer: { marginTop: theme.spacing.blockGap },
});
