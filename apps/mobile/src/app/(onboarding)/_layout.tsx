import { Stack } from 'expo-router';
import { lightTheme as theme } from '../../theme/tokens';

export default function OnboardingLayout() {
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colours.bg } }}
    />
  );
}
