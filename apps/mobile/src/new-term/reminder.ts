import { z } from 'zod';
import { createOnce, type ResponseLike } from '../notifications/missed-action';
import type { Permission } from '../notifications/setup';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { formatDayHeading } from '../today/time';
import type { TermPrompt, TermReminder } from './rule';

// The new-term reminder: one local notification kept on the phone (rule.ts says when). Pure
// parts; the calls into expo-notifications are in notifications/native.ts. Nothing is stored by
// the app: the schedule lives in the system under one fixed identifier.

/** The only identifier used, so scheduling again replaces the reminder instead of adding one. */
export const NEW_TERM_REMINDER_ID = 'new-term-reminder';

const KIND = 'new_term';

const s = strings.newTerm;

/** The card's and the notification's sentence. No course names, so it is lock-screen safe. */
export function newTermBody({ term, started }: TermPrompt): string {
  return fill(started ? s.bodyStarted : s.body, {
    term: term.name,
    date: formatDayHeading(term.classes.start.toString()),
  });
}

/** What the notification says and carries. It is shown before the term starts. */
export function reminderContent({ term }: TermReminder) {
  return {
    title: s.title,
    body: newTermBody({ term, started: false }),
    data: { kind: KIND },
  };
}

export interface ReminderDeps {
  /** The phone's current answer. Never prompts. */
  permission(): Promise<Permission>;
  /** Schedules under NEW_TERM_REMINDER_ID, replacing what is there. */
  schedule(reminder: TermReminder): Promise<void>;
  cancel(): Promise<void>;
}

/**
 * Keeps the system's reminder in step with the student's schedule. Calls run one at a time in
 * the order made, so a cancel ("Delete my data") is never undone by a schedule still under way.
 */
export function createTermReminder(deps: ReminderDeps) {
  let last: Promise<unknown> = Promise.resolve();
  const inOrder = (task: () => Promise<void>): Promise<void> => {
    const done = last.then(task);
    // A failure is the caller's to report; it must not block the next call.
    last = done.catch(() => undefined);
    return done;
  };
  return {
    /** The reminder that should exist now, or null for none. */
    sync: (reminder: TermReminder | null): Promise<void> =>
      inOrder(async () => {
        if (reminder !== null && (await deps.permission()) === 'granted') {
          await deps.schedule(reminder);
        } else {
          await deps.cancel();
        }
      }),
    cancel: (): Promise<void> => inOrder(() => deps.cancel()),
  };
}

/** expo-notifications' DEFAULT_ACTION_IDENTIFIER: the notification itself was tapped. */
export const DEFAULT_TAP = 'expo.modules.notifications.actions.DEFAULT';

const Data = z.looseObject({ kind: z.literal(KIND) });

/** Whether the response is a tap on this reminder. Untrusted input (§10.2): all must match. */
export function isNewTermTap(response: ResponseLike): boolean {
  const { identifier, content } = response.notification.request;
  return (
    response.actionIdentifier === DEFAULT_TAP &&
    identifier === NEW_TERM_REMINDER_ID &&
    Data.safeParse(content.data).success
  );
}

/** Handler for every notification response: opens the import once per tap on the reminder. */
export function createNewTermTapHandler(open: () => void) {
  const firstTime = createOnce();
  return (response: ResponseLike): void => {
    if (isNewTermTap(response) && firstTime(response)) open();
  };
}
