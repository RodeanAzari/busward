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
  it('only with permission granted, the student having said yes, and outside the demo', () => {
    for (const permission of PERMISSIONS) {
      for (const pref of PREFS) {
        for (const demo of [false, true]) {
          const expected = !demo && permission === 'granted' && pref === 'on';
          expect(
            sendingAllowed({ pref, permission, demo }),
            JSON.stringify({ pref, permission, demo }),
          ).toBe(expected);
        }
      }
    }
  });

  // §9 principle 3: "Stops near me" told the student their location stays on the phone, so a
  // grant made there must not start sending positions on trips.
  it('a grant made for "Stops near me" (never saw the trip explanation) sends nothing', () => {
    expect(sendingAllowed({ pref: 'unset', permission: 'granted', demo: false })).toBe(false);
  });

  it('is on at once after Allow on the trip explanation (on by default, §2.4)', () => {
    expect(sendingAllowed({ pref: 'on', permission: 'granted', demo: false })).toBe(true);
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

  it('still offered once after location was granted for "Stops near me"', () => {
    expect(shouldOfferExplainer({ ...base, permission: 'granted' })).toBe(true);
    // Answered there: never again.
    expect(shouldOfferExplainer({ ...base, permission: 'granted', pref: 'on' })).toBe(false);
    expect(shouldOfferExplainer({ ...base, permission: 'granted', pref: 'off' })).toBe(false);
    expect(shouldOfferExplainer({ ...base, permission: 'granted', windowOpen: false })).toBe(false);
  });

  it('not when the phone refused, or before anything is known, or in the demo', () => {
    for (const permission of ['denied', 'blocked', null] as const) {
      expect(shouldOfferExplainer({ ...base, permission })).toBe(false);
    }
    expect(shouldOfferExplainer({ ...base, pref: null })).toBe(false);
    expect(shouldOfferExplainer({ ...base, demo: true })).toBe(false);
  });
});

describe('the Settings switch', () => {
  it('shows on only while sending would be allowed', () => {
    // Granted for "Stops near me" only: off until the student says yes on the explanation.
    expect(switchValue({ pref: 'unset', permission: 'granted' })).toBe(false);
    expect(switchValue({ pref: 'on', permission: 'granted' })).toBe(true);
    expect(switchValue({ pref: 'off', permission: 'granted' })).toBe(false);
    expect(switchValue({ pref: 'on', permission: 'blocked' })).toBe(false);
    expect(switchValue({ pref: 'on', permission: 'undetermined' })).toBe(false);
    expect(switchValue({ pref: null, permission: 'granted' })).toBe(false);
  });

  it('turning off never asks anything', () => {
    for (const p of PERMISSIONS)
      for (const pref of PREFS) expect(onSwitch(false, p, pref)).toBe('turn_off');
  });

  it('turning on after the explanation was answered: explains only if the phone has not allowed it', () => {
    for (const pref of ['on', 'off'] as const) {
      expect(onSwitch(true, 'granted', pref)).toBe('turn_on');
      expect(onSwitch(true, 'undetermined', pref)).toBe('explain');
      expect(onSwitch(true, 'denied', pref)).toBe('explain');
      expect(onSwitch(true, null, pref)).toBe('explain');
      expect(onSwitch(true, 'blocked', pref)).toBe('open_settings');
    }
  });

  it('turning on before the explanation was ever seen always explains first (§9.3)', () => {
    for (const p of PERMISSIONS) {
      expect(onSwitch(true, p, 'unset')).toBe('explain');
      expect(onSwitch(true, p, null)).toBe('explain');
    }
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
    // The phone may still allow location; sending stays off until asked again.
    const after = { pref: pref.store.getState().pref, permission: 'granted' as const };
    expect(sendingAllowed({ ...after, demo: false })).toBe(false);
    expect(shouldOfferExplainer({ ...after, demo: false, windowOpen: true })).toBe(true);
  });
});
