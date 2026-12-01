import { Stack } from 'expo-router';
import { stackAnimation } from '../../components/a11y';
import { useReduceMotion } from '../../components/useA11y';
import { lightTheme as theme } from '../../theme/tokens';

export default function OnboardingLayout() {
  const reduceMotion = useReduceMotion();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.colours.bg },
        animation: stackAnimation(reduceMotion),
      }}
    />
  );
}
