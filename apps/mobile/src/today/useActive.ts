import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** True while the app is in the foreground, whichever screen is open. */
export function useForeground(): boolean {
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);
  return foreground;
}

/** True while this screen is focused and the app is in the foreground. */
export function useScreenActive(): boolean {
  const focused = useIsFocused();
  const foreground = useForeground();
  return focused && foreground;
}

/** Refresh when the screen becomes active again (tab focus or return from the background). */
export function useRefetchOnActive(
  active: boolean,
  refetch: (options: { cancelRefetch: boolean }) => Promise<unknown>,
): void {
  const [wasActive, setWasActive] = useState(active);
  useEffect(() => {
    // A fetch already in flight (the first load) is not restarted.
    if (active && !wasActive) void refetch({ cancelRefetch: false });
    if (active !== wasActive) setWasActive(active);
  }, [active, wasActive, refetch]);
}

/** The current time, ticking every `everyMs` while active, for countdowns. */
export function useNow(active: boolean, everyMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      clearInterval(timer);
    };
  }, [active, everyMs]);
  return now;
}
