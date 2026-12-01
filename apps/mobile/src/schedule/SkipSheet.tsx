import { StyleSheet, Text } from 'react-native';
import { ListGroup, ListRow } from '../components/ListRow';
import { Sheet } from '../components/Sheet';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { dateWithDay } from './labels';

const s = strings.schedule.sheet;

export interface SkippableClass {
  id: string;
  label: string;
  /** The class's next meeting on this weekday. */
  date: string;
}

type Props = {
  visible: boolean;
  onClose: () => void;
  /** The day shown on the Schedule tab; null when it is already skipped. */
  day: string | null;
  /** Classes that meet again and are not skipped yet. */
  classes: readonly SkippableClass[];
  pending: boolean;
  failed: boolean;
  onSkipDay: (date: string) => void;
  onSkipClass: (c: SkippableClass) => void;
  onPause: () => void;
};

/**
 * "Skip today", "skip this class this week" and the way into "pause until" (CLAUDE.md §2.4
 * item 8). Not designed: rows in one group, as on 11-settings, each saying what it skips.
 */
export function SkipSheet(props: Props) {
  const { day, classes, pending } = props;
  return (
    <Sheet visible={props.visible} title={s.title} onClose={props.onClose} closeLabel={s.close}>
      {props.failed && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {s.failed}
        </Text>
      )}
      {pending && <Text style={styles.note}>{s.saving}</Text>}
      <ListGroup>
        {day !== null && (
          <ListRow
            title={fill(s.skipDay, { date: dateWithDay(day) })}
            detail={s.skipDayDetail}
            busy={pending}
            onPress={() => {
              if (!pending) props.onSkipDay(day);
            }}
          />
        )}
        {classes.map((c) => (
          <ListRow
            key={c.id}
            title={fill(s.skipClass, { label: c.label })}
            detail={fill(s.skipClassDetail, { date: dateWithDay(c.date) })}
            busy={pending}
            onPress={() => {
              if (!pending) props.onSkipClass(c);
            }}
          />
        ))}
        <ListRow
          title={s.pause}
          detail={s.pauseDetail}
          busy={pending}
          onPress={() => {
            if (!pending) props.onPause();
          }}
        />
      </ListGroup>
    </Sheet>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  note: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.body, color: c.warn },
});
