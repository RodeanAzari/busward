import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { pushToken, queryClient } from '../api/instance';
import { stackAnimation } from '../components/a11y';
import { useReduceMotion } from '../components/useA11y';
import { TripLocationSender } from '../location/TripLocation';
import {
  ensureCategories,
  ensureChannels,
  showNotificationsInForeground,
} from '../notifications/native';
import { useNotificationResponses } from '../notifications/useNotificationResponses';
import { fontAssets } from '../theme/fonts';
import { lightTheme as theme } from '../theme/tokens';

void SplashScreen.preventAutoHideAsync();
showNotificationsInForeground();

export default function RootLayout() {
  const [loaded, error] = useFonts(fontAssets);
  const reduceMotion = useReduceMotion();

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

  // The leave-now "I missed it" button (§5.3), registered before any push can need it.
  useEffect(() => {
    ensureCategories().catch((e: unknown) => {
      if (__DEV__)
        console.warn('Notification categories failed', e instanceof Error ? e.name : typeof e);
    });
  }, []);
  // Only once the Stack below is mounted, so a cold start from a notification can navigate.
  useNotificationResponses(loaded || error !== null);

  // Send the push token again when alerts are already allowed and this install has a device
  // (the token can change, and a device replaced after a 401 has none). Never prompts and never
  // registers a device; failures only warn in development.
  useEffect(() => {
    void pushToken.refresh();
  }, []);

  // A font that fails to load falls back to the system font rather than blocking the app.
  if (!loaded && !error) return null;

  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style="dark" />
      {/* Sends the phone's position in a trip window while the app is open (2026-12-07). */}
      <TripLocationSender />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colours.bg },
          animation: stackAnimation(reduceMotion),
        }}
      >
        <Stack.Screen name="(onboarding)" />
        <Stack.Screen name="(tabs)" />
      </Stack>
    </QueryClientProvider>
  );
}
