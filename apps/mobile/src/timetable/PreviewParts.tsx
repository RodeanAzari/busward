import { StyleSheet, Text, View } from 'react-native';
import { buildings } from '../campus/buildings';
import { formatDate } from '../class-entry/dates';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Toggle } from '../components/Toggle';
import { timeRange, weekdaysShort } from '../onboarding/class-summary';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { resolveBuilding, type ImportPreview, type PreviewRow, type TermGroup } from './to-items';

const s = strings.timetableImport.preview;

/** "Fall 2026", "Fall 2026 and Winter 2027", "Term not found". */
export function groupTitle(group: TermGroup, terms: ImportPreview['terms']): string {
  const fall = terms.fall ?? s.groups.fallTerm;
  const winter = terms.winter ?? s.groups.winterTerm;
  switch (group) {
    case 'fall':
      return fill(s.groups.fall, { term: fall });
    case 'winter':
      return fill(s.groups.winter, { term: winter });
    case 'both':
      return fill(s.groups.both, { fall, winter });
    case 'unknown':
      return s.groups.unknown;
  }
}

/** "Spencer Engineering Building, room 1059", or the name alone without a room. */
function placeLine(row: PreviewRow): string | null {
  if (row.buildingCode === null) return null;
  const name = buildings.find((b) => b.code === row.buildingCode)?.name ?? row.buildingCode;
  return row.room === null ? name : fill(s.place, { building: name, room: row.room });
}

/** The problems with a row, in words (never colour alone). */
function problems(row: PreviewRow): string[] {
  const out: string[] = row.flags.map((f) => {
    switch (f) {
      case 'building_missing':
        return s.flags.building_missing;
      case 'building_unknown':
        return fill(s.flags.building_unknown, { code: row.printedBuilding ?? '' });
      case 'term_unknown':
        return fill(s.flags.term_unknown, {
          first: formatDate(row.firstDate),
          last: formatDate(row.lastDate),
        });
    }
  });
  if (row.ended) out.push(s.flags.ended);
  return out;
}

type Props = {
  row: PreviewRow;
  disabled: boolean;
  onInclude: (include: boolean) => void;
  onPickBuilding: () => void;
};

/**
 * One class in the import preview, as on 04-check-classes: label, days and times, building and
 * room, with an include switch. A row with a problem says it in words and, when it is the
 * building, offers "Pick building".
 */
export function PreviewRowCard({ row, disabled, onInclude, onPickBuilding }: Props) {
  const detail = fill(s.detail, {
    days: weekdaysShort(row.weekdays),
    times: timeRange(row.startSecs, row.endSecs),
  });
  const place = placeLine(row);
  const issues = problems(row);
  // The page's building was missing or unknown, so the student picks it (and may change it).
  const pickable =
    row.printedBuilding === null || resolveBuilding(row.printedBuilding, buildings) === undefined;
  return (
    <Card>
      <View style={styles.top}>
        <View style={styles.text}>
          <Text style={styles.label}>{row.label}</Text>
          <Text style={styles.detail}>{detail}</Text>
          {place !== null && <Text style={styles.detail}>{place}</Text>}
        </View>
        <Toggle
          value={row.include}
          onValueChange={onInclude}
          accessibilityLabel={fill(s.include, { label: row.label })}
          disabled={disabled}
        />
      </View>
      {issues.map((text) => (
        <Text key={text} style={styles.issue}>
          {text}
        </Text>
      ))}
      {pickable && (
        <Button
          label={row.buildingCode === null ? s.pickBuilding : s.changeBuilding}
          variant="secondary"
          size="compact"
          accessibilityHint={fill(s.pickHint, { label: row.label })}
          disabled={disabled}
          onPress={onPickBuilding}
          style={styles.pick}
        />
      )}
    </Card>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.blockGap },
  text: { flex: 1, gap: 2 },
  label: { ...theme.type.rowTitle, color: c.ink },
  detail: { ...theme.type.secondary, color: c.muted },
  issue: { ...theme.type.bodyMedium, color: c.warn },
  pick: { alignSelf: 'flex-start' },
});
