import { router } from 'expo-router';
import { Button } from '../../components/Button';
import { PlaceholderScreen } from '../../components/PlaceholderScreen';
import { strings } from '../../strings';

export default function Settings() {
  return (
    <PlaceholderScreen title={strings.tabs.settings.title} body={strings.placeholder.body}>
      {__DEV__ && (
        <Button
          label={strings.dev.galleryLink}
          variant="secondary"
          onPress={() => {
            router.push('/dev-gallery');
          }}
        />
      )}
    </PlaceholderScreen>
  );
}
