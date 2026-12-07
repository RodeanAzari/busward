import { describe, expect, it } from 'vitest';
import {
  createLocationPref,
  memoryPrefStorage,
  onSwitch,
  permissionFrom,
  sendingAllowed,
  shouldOfferExplainer,
  switchValue,
  type LocationPermission,
  type LocationPref,
} from './consent';

// CLAUDE.md §2.4 (Ride mode: on by default once location is granted; explain before the system
// prompt; usable if the student says no), §8 (ask at the moment of need, never at launch),
// §5.5 spirit (never nag), founder decision 2026-12-07 (off stops sending at once).

const PERMISSIONS: (LocationPermission | null)[] = [
  null,
  'granted',
  'undetermined',
  'denied',
  'blocked',
];
const PREFS: (LocationPref | null)[] = [null, 'unset', 'on', 'off'];

describe('permissionFrom', () => {
  it('maps expo-location answers', () => {
    expect(permissionFrom({ status: 'granted', canAskAgain: true })).toBe('granted');
    expect(permissionFrom({ status: 'granted', canAskAgain: false })).toBe('granted');
    expect(permissionFrom({ status: 'undetermined', canAskAgain: true })).toBe('undetermined');
    expect(permissionFrom({ status: 'denied', canAskAgain: true })).toBe('denied');
    expect(permissionFrom({ status: 'denied', canAskAgain: false })).toBe('blocked');
  });
});

describe('sendingAllowed', () => {
  it('only with permission granted, a known choice that is not off, and outside the demo', () => {
    for (const permission of PERMISSIONS) {
      for (const pref of PREFS) {
        for (const demo of [false, true]) {
          const expected = !demo && permission === 'granted' && (pref === 'unset' || pref === 'on');
          expect(
            sendingAllowed({ pref, permission, demo }),
            JSON.stringify({ pref, permission, demo }),
          ).toBe(expected);
        }
      }
    }
  });

  it('is on by default once the phone grants location (never answered the screen)', () => {
    expect(sendingAllowed({ pref: 'unset', permission: 'granted', demo: false })).toBe(true);
  });

  it('stops at once when the switch is off, even with permission', () => {
    expect(sendingAllowed({ pref: 'off', permission: 'granted', demo: false })).toBe(false);
  });
});

describe('shouldOfferExplainer', () => {
  const base = {
    pref: 'unset' as const,
    permission: 'undetermined' as const,
    demo: false,
    windowOpen: true,
  };

  it('offers it in a trip window to a student never asked', () => {
    expect(shouldOfferExplainer(base)).toBe(true);
  });

  it('never at launch or outside a trip window', () => {
    expect(shouldOfferExplainer({ ...base, windowOpen: false })).toBe(false);
  });

  it('never again after "Not now" or "Allow" (never nag)', () => {
    expect(shouldOfferExplainer({ ...base, pref: 'off' })).toBe(false);
    expect(shouldOfferExplainer({ ...base, pref: 'on' })).toBe(false);
  });

  it('not when the phone already decided, or before anything is known, or in the demo', () => {
    for (const permission of ['granted', 'denied', 'blocked', null] as const) {
      expect(shouldOfferExplainer({ ...base, permission })).toBe(false);
    }
    expect(shouldOfferExplainer({ ...base, pref: null })).toBe(false);
    expect(shouldOfferExplainer({ ...base, demo: true })).toBe(false);
  });
});

describe('the Settings switch', () => {
  it('shows on only while sending would be allowed', () => {
    expect(switchValue({ pref: 'unset', permission: 'granted' })).toBe(true);
    expect(switchValue({ pref: 'on', permission: 'granted' })).toBe(true);
    expect(switchValue({ pref: 'off', permission: 'granted' })).toBe(false);
    expect(switchValue({ pref: 'on', permission: 'blocked' })).toBe(false);
    expect(switchValue({ pref: 'on', permission: 'undetermined' })).toBe(false);
    expect(switchValue({ pref: null, permission: 'granted' })).toBe(false);
  });

  it('turning off never asks anything', () => {
    for (const p of PERMISSIONS) expect(onSwitch(false, p)).toBe('turn_off');
  });

  it('turning on explains first unless the phone already allows it or will not ask', () => {
    expect(onSwitch(true, 'granted')).toBe('turn_on');
    expect(onSwitch(true, 'undetermined')).toBe('explain');
    expect(onSwitch(true, 'denied')).toBe('explain');
    expect(onSwitch(true, null)).toBe('explain');
    expect(onSwitch(true, 'blocked')).toBe('open_settings');
  });
});

describe('createLocationPref', () => {
  it('starts unknown, then reads the stored choice once', async () => {
    const storage = memoryPrefStorage('on');
    const pref = createLocationPref(storage);
    expect(pref.store.getState().pref).toBeNull();
    await pref.load();
    expect(pref.store.getState().pref).toBe('on');
    storage.saved = 'off';
    await pref.load();
    expect(pref.store.getState().pref).toBe('on');
  });

  it('a failed read counts as off: no sending and no prompt (never nag)', async () => {
    const pref = createLocationPref({
      read: () => Promise.reject(new Error('keystore')),
      write: () => Promise.resolve(),
      clear: () => Promise.resolve(),
    });
    await pref.load();
    expect(pref.store.getState().pref).toBe('off');
  });

  it('a choice made while the read is in flight wins', async () => {
    let finish: (v: LocationPref) => void = () => undefined;
    const pref = createLocationPref({
      read: () =>
        new Promise((r) => {
          finish = r;
        }),
      write: () => Promise.resolve(),
      clear: () => Promise.resolve(),
    });
    const loading = pref.load();
    await pref.set('off');
    finish('on');
    await loading;
    expect(pref.store.getState().pref).toBe('off');
  });

  it('takes effect at once even if saving fails', async () => {
    const pref = createLocationPref({
      read: () => Promise.resolve('unset'),
      write: () => Promise.reject(new Error('keystore')),
      clear: () => Promise.resolve(),
    });
    await expect(pref.set('off')).rejects.toThrow();
    expect(pref.store.getState().pref).toBe('off');
  });

  it('stores only the choice, and "Delete my data" resets it to never asked', async () => {
    const storage = memoryPrefStorage();
    const pref = createLocationPref(storage);
    await pref.set('on');
    await pref.set('off');
    expect(storage.writes).toEqual(['on', 'off']);
    await pref.reset();
    expect(storage.saved).toBe('unset');
    expect(pref.store.getState().pref).toBe('unset');
  });
});
