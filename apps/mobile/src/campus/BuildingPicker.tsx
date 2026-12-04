import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { ListGroup, ListRow } from '../components/ListRow';
import { Sheet } from '../components/Sheet';
import { TextField } from '../components/TextField';
import { strings } from '../strings';
import { fill } from '../strings/format';
import { lightTheme as theme } from '../theme/tokens';
import { searchBuildings } from './building-search';
import { buildings } from './buildings';

const s = strings.timetableImport.picker;

type Props = {
  visible: boolean;
  /** The class the building is for, shown under the title. */
  forLabel: string;
  onPick: (code: string) => void;
  onClose: () => void;
};

/**
 * Pick a building by code or name from data/campus/buildings.json (DESIGN.md "Needed for launch
 * but not designed": the building picker). A sheet with a search box and the matching
 * buildings, each a row with its name and code.
 */
export function BuildingPicker({ visible, forLabel, onPick, onClose }: Props) {
  const [query, setQuery] = useState('');
  const matches = searchBuildings(query, buildings);
  const close = () => {
    setQuery('');
    onClose();
  };
  return (
    <Sheet visible={visible} title={s.title} onClose={close} closeLabel={s.close}>
      <Text style={styles.for}>{forLabel}</Text>
      <TextField
        label={s.search}
        variant="search"
        value={query}
        onChangeText={setQuery}
        autoCapitalize="characters"
      />
      {matches.length === 0 ? (
        <Text style={styles.none} accessibilityLiveRegion="polite">
          {fill(s.noMatch, { query: query.trim() })}
        </Text>
      ) : (
        <ListGroup>
          {matches.map((b) => (
            <ListRow
              key={b.code}
              title={b.name}
              detail={b.code}
              accessibilityHint={s.pickHint}
              onPress={() => {
                setQuery('');
                onPick(b.code);
              }}
            />
          ))}
        </ListGroup>
      )}
    </Sheet>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  for: { ...theme.type.rowTitle, color: c.ink },
  none: { ...theme.type.body, color: c.muted },
});
