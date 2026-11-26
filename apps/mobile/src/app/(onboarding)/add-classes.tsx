import { router } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { useScheduleItems } from '../../api/hooks';
import { Button } from '../../components/Button';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { addClassesActions, routes } from '../../onboarding/steps';
import { strings } from '../../strings';
import { fill } from '../../strings/format';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.onboarding.addClasses;

/**
 * 03-upload-timetable, step 2 of 4. Reading a PDF or screenshot (M8) waits on real samples from
 * the founders (H4), so the upload button is left out rather than shown dead (§12.0): this step
 * goes to manual entry. Entry returns here, and Continue appears once a class exists.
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
      subtitle={s.subtitle}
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
          <Button label={s.enterByHand} onPress={openEntry} />
        )
      }
    >
      {count !== undefined && count > 0 && (
        <Text style={styles.count}>{fill(s.added, { count })}</Text>
      )}
      <Text style={styles.privacy}>{s.privacy}</Text>
    </OnboardingScreen>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  count: { ...theme.type.rowTitle, color: c.ink },
  privacy: { ...theme.type.secondary, color: c.muted },
});
