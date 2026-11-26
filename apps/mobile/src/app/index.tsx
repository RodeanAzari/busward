import { Redirect } from 'expo-router';

// Until onboarding state is stored (M6), every launch starts at the welcome screen.
export default function Index() {
  return <Redirect href="/welcome" />;
}
