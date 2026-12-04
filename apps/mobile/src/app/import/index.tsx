import { router } from 'expo-router';
import { Button } from '../../components/Button';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { routes } from '../../onboarding/steps';
import { strings } from '../../strings';
import { importStore } from '../../timetable/import-store';
import { UploadPanel } from '../../timetable/UploadPanel';

const s = strings.timetableImport;

/**
 * Import a timetable from the Schedule tab (DESIGN.md "Schedule → New timetable → Upload
 * timetable"): 03-upload-timetable without the step header, then the same preview as setup.
 */
export default function ImportTimetable() {
  return (
    <OnboardingScreen
      title={s.title}
      footer={
        <>
          <Button
            label={s.typeInstead}
            variant="secondary"
            onPress={() => {
              router.push(routes.newClass);
            }}
          />
          <Button
            label={s.cancel}
            variant="text"
            accessibilityHint={s.cancelHint}
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace('/schedule');
            }}
          />
        </>
      }
    >
      <UploadPanel
        onRead={(page) => {
          importStore.getState().setPage(page);
          router.push(routes.importPreview);
        }}
      />
    </OnboardingScreen>
  );
}
