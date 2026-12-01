import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { announcement } from './a11y';

/** True while the system asks for less motion (iOS Reduce Motion, Android Remove animations). */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (on) => {
        if (live) setReduce(on);
      },
      () => {
        // Unknown: keep the default motion.
      },
    );
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/**
 * Speaks `message` through VoiceOver or TalkBack when it changes to something new (see
 * `announcement`). Use sparingly, for changes the student must hear without looking: the
 * planned bus being cancelled, say, never a countdown.
 */
export function useAnnounceChange(message: string | null): void {
  const previous = useRef(message);
  useEffect(() => {
    const say = announcement(previous.current, message);
    previous.current = message;
    if (say !== null) AccessibilityInfo.announceForAccessibility(say);
  }, [message]);
}
