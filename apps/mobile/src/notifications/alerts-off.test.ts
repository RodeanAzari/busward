import { describe, expect, it } from 'vitest';
import {
  createDismissal,
  memoryDismissalStorage,
  showAlertsOffCard,
  showAlertsOffLine,
  type DismissalStorage,
} from './alerts-off';
import type { Permission } from './setup';

// CLAUDE.md §5.5 "Push permission denied": the app still works as a Today screen; one gentle
// prompt, never nag.

const permissions: (Permission | null)[] = ['granted', 'undetermined', 'denied', null];

describe('showAlertsOffCard (Today)', () => {
  it('shows only when alerts are denied and the card was never dismissed', () => {
    expect(showAlertsOffCard({ permission: 'denied', dismissed: false, demo: false })).toBe(true);
  });

  it('is hidden for every other permission state', () => {
    for (const permission of permissions.filter((p) => p !== 'denied'))
      expect(
        showAlertsOffCard({ permission, dismissed: false, demo: false }),
        String(permission),
      ).toBe(false);
  });

  it('never comes back once dismissed, whatever the permission', () => {
    for (const permission of permissions)
      expect(showAlertsOffCard({ permission, dismissed: true, demo: false })).toBe(false);
  });

  it('stays hidden until the dismissal is read, so it never flashes up and away', () => {
    expect(showAlertsOffCard({ permission: 'denied', dismissed: null, demo: false })).toBe(false);
  });

  it('is hidden in the demo', () => {
    expect(showAlertsOffCard({ permission: 'denied', dismissed: false, demo: true })).toBe(false);
  });
});

describe('showAlertsOffLine (Settings)', () => {
  it('shows whenever alerts are denied, outside the demo', () => {
    expect(showAlertsOffLine({ permission: 'denied', demo: false })).toBe(true);
    expect(showAlertsOffLine({ permission: 'denied', demo: true })).toBe(false);
  });

  it('is hidden unless denied', () => {
    for (const permission of permissions.filter((p) => p !== 'denied'))
      expect(showAlertsOffLine({ permission, demo: false })).toBe(false);
  });
});

describe('createDismissal', () => {
  it('starts unknown, then reads a fresh install as not dismissed', async () => {
    const d = createDismissal(memoryDismissalStorage());
    expect(d.store.getState().dismissed).toBeNull();
    await d.load();
    expect(d.store.getState().dismissed).toBe(false);
  });

  it('reads an earlier dismissal back from storage (it survives a restart)', async () => {
    const storage = memoryDismissalStorage();
    const first = createDismissal(storage);
    await first.load();
    await first.dismiss();
    expect(storage.saved).toBe(true);

    const afterRestart = createDismissal(storage);
    await afterRestart.load();
    expect(afterRestart.store.getState().dismissed).toBe(true);
  });

  it('hides the card at once on dismiss, before storage answers', () => {
    const d = createDismissal(memoryDismissalStorage());
    void d.dismiss();
    expect(d.store.getState().dismissed).toBe(true);
  });

  it('keeps a dismissal made while the first read is still in flight', async () => {
    let finishRead: (v: boolean) => void = () => undefined;
    const storage: DismissalStorage = {
      read: () =>
        new Promise((resolve) => {
          finishRead = resolve;
        }),
      write: () => Promise.resolve(),
    };
    const d = createDismissal(storage);
    const loading = d.load();
    await d.dismiss();
    finishRead(false);
    await loading;
    expect(d.store.getState().dismissed).toBe(true);
  });

  it('reads storage only once', async () => {
    let reads = 0;
    const d = createDismissal({
      read: () => {
        reads++;
        return Promise.resolve(false);
      },
      write: () => Promise.resolve(),
    });
    await d.load();
    await d.load();
    expect(reads).toBe(1);
  });

  it('treats a failed read as dismissed, so a storage fault never nags on every launch', async () => {
    const d = createDismissal({
      read: () => Promise.reject(new Error('keystore')),
      write: () => Promise.resolve(),
    });
    await d.load();
    expect(d.store.getState().dismissed).toBe(true);
  });

  it('still hides the card for the session when saving fails, and reports the failure', async () => {
    const d = createDismissal({
      read: () => Promise.resolve(false),
      write: () => Promise.reject(new Error('keystore')),
    });
    await d.load();
    await expect(d.dismiss()).rejects.toThrow('keystore');
    expect(d.store.getState().dismissed).toBe(true);
  });
});
