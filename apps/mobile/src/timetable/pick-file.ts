import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import type { PickedFile } from './read';

// The system file picker, through expo-file-system (already in the app; no new dependency).
// Only PDFs and saved web pages are offered: .htm/.html from a computer, and the single-file
// .mhtml/.mht that Chrome for Android saves (Android names that type either way). On iOS the picker hands back a temporary copy
// inside the app, which is deleted once read; on Android it is a content URI for the student's
// own file, which is left alone. Either way nothing is kept (CLAUDE.md §6, §10.5).

const TIMETABLE_TYPES = [
  'application/pdf',
  'text/html',
  'application/xhtml+xml',
  'multipart/related',
  'application/x-mimearchive',
  'message/rfc822',
];

/** The picked file, or null when the student cancels. */
export async function pickTimetableFile(): Promise<PickedFile | null> {
  const picked = await File.pickFileAsync({ mimeTypes: TIMETABLE_TYPES });
  if (picked.canceled) return null;
  const file = picked.result;
  return {
    size: file.size,
    bytes: () => file.bytes(),
    text: () => file.text(),
    // A copy that cannot be deleted stays in the app's temporary folder, which iOS clears; the
    // import goes on, and development builds say so.
    discard: () => {
      if (Platform.OS !== 'ios') return;
      try {
        if (file.exists) file.delete();
      } catch (e) {
        if (__DEV__) console.warn('Timetable copy not deleted', e instanceof Error ? e.name : e);
      }
    },
  };
}
