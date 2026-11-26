import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { queryClient } from '../api/instance';
import { ensureChannels, showNotificationsInForeground } from '../notifications/native';
import { fontAssets } from '../theme/fonts';
import { lightTheme as theme } from '../theme/tokens';

void SplashScreen.preventAutoHideAsync();
showNotificationsInForeground();

export default function RootLayout() {
  const [loaded, error] = useFonts(fontAssets);

  useEffect(() => {
    if (loaded || error) void SplashScreen.hideAsync();
  }, [loaded, error]);

  // Android channels exist from the first launch, so a push sent after the student turns
  // alerts on in the system settings (having said "Not now") lands on the right channel.
  useEffect(() => {
    ensureChannels().catch((e: unknown) => {
      if (__DEV__)
        console.warn('Notification channels failed', e instanceof Error ? e.name : typeof e);
    });
  }, []);

  // A font that fails to load falls back to the system font rather than blocking the app.
  if (!loaded && !error) return null;

  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colours.bg } }}
      >
        <Stack.Screen name="(onboarding)" />
        <Stack.Screen name="(tabs)" />
      </Stack>
    </QueryClientProvider>
  );
}
