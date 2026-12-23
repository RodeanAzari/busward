import {
  cancelNewTermReminder,
  getPermission,
  scheduleNewTermReminder,
} from '../notifications/native';
import { createTermReminder } from './reminder';

/** The app's one new-term reminder: kept current by the tabs, cancelled by "Delete my data". */
export const newTermReminder = createTermReminder({
  permission: getPermission,
  schedule: scheduleNewTermReminder,
  cancel: cancelNewTermReminder,
});
