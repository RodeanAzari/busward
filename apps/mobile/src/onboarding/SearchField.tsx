import { StyleSheet, Text, TextInput, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';

type Props = {
  label: string;
  placeholder: string;
  value: string;
  onChangeText: (text: string) => void;
};

/**
 * The labelled search box on 02-home-stop: white, 1.5–2 px `control` border, radius 16. There is
 * no shared text input in src/components yet; move this there when a second screen needs one.
 */
export function SearchField({ label, placeholder, value, onChangeText }: Props) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label} importantForAccessibility="no" accessibilityElementsHidden>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={theme.colours.muted}
        value={value}
        onChangeText={onChangeText}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        clearButtonMode="while-editing"
        style={styles.input}
      />
    </View>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  wrap: { gap: 6 },
  label: { ...theme.type.rowTitle, color: c.ink },
  input: {
    ...theme.type.body,
    color: c.ink,
    minHeight: 50,
    backgroundColor: c.card,
    borderColor: c.control,
    borderWidth: theme.borders.selected,
    borderRadius: theme.radii.card,
    paddingHorizontal: theme.spacing.cardPadding,
    paddingVertical: theme.spacing.blockGap / 2,
  },
});
