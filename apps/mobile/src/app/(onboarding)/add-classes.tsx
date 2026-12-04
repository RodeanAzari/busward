import { router } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { useScheduleItems } from '../../api/hooks';
import { Button } from '../../components/Button';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { addClassesActions, routes } from '../../onboarding/steps';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';
import { importStore } from '../../timetable/import-store';
import { UploadPanel } from '../../timetable/UploadPanel';

const s = strings.onboarding.addClasses;

/**
 * 03-upload-timetable, step 2 of 4. The student uploads the "My Current Schedule" page they
 * saved from Draft My Schedule (founder decision 2026-12-04); it is read on the phone and the
 * classes open in the import preview. Typing classes in stays available. Both return here, and
 * Continue appears once a class exists.
 */
export default function AddClasses() {
  const items = useScheduleItems();
  const count = items.data?.items.length;
  const actions = addClassesActions(count);
  const openEntry = () => {
    router.push(routes.newClass);
  };

  return (
    <OnboardingScreen
      step={2}
      title={s.title}
      footer={
        actions.primary === 'continue' ? (
          <>
            <Button
              label={s.continue}
              onPress={() => {
                router.push(routes.checkClasses);
              }}
            />
            <Button label={s.addAnother} variant="secondary" onPress={openEntry} />
          </>
        ) : (
          <Button label={s.enterByHand} variant="secondary" onPress={openEntry} />
        )
      }
    >
      {count !== undefined && count > 0 && (
        <Text style={styles.count}>{fill(s.added, { count })}</Text>
      )}
      <UploadPanel
        onRead={(page) => {
          importStore.getState().setPage(page);
          router.push(routes.importPreviewFromOnboarding);
        }}
      />
    </OnboardingScreen>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  count: { ...theme.type.rowTitle, color: c.ink },
});
