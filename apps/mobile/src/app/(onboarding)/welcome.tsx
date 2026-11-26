import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import { PlaceholderScreen } from '../../components/PlaceholderScreen';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.onboarding.welcome;

export default function Welcome() {
  return (
    <PlaceholderScreen title={s.title} body={s.body}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={s.continueHint}
        onPress={() => {
          router.replace('/today');
        }}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <Text style={styles.buttonText}>{s.continue}</Text>
      </Pressable>
    </PlaceholderScreen>
  );
}

// DESIGN.md primary button: full width, 54 high, accent fill.
const styles = StyleSheet.create({
  button: {
    minHeight: 54,
    borderRadius: theme.radii.primaryButton,
    backgroundColor: theme.colours.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.cardPadding,
  },
  pressed: { opacity: 0.85 },
  buttonText: { ...theme.type.rowTitle, color: theme.colours.onAccent },
});
