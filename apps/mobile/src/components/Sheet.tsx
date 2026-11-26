import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { lightTheme as theme } from '../theme/tokens';
import { Button } from './Button';

type Props = {
  visible: boolean;
  title: string;
  /** Called by the close button, a tap outside the sheet and the Android back button. */
  onClose: () => void;
  /** The close button's words ("Close", "Cancel"). */
  closeLabel: string;
  children?: ReactNode;
};

/**
 * A sheet from the bottom of the screen for a short choice (the skip and pause sheets). Not in
 * the designs: a card on the page background with a title, the content, and a text button to
 * close. It scrolls, so large text never pushes a control off screen. It fades in rather than
 * sliding, so there is no movement to reduce (CLAUDE.md §8 reduced motion).
 */
export function Sheet({ visible, title, onClose, closeLabel, children }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={styles.outside}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
        />
        <SafeAreaView style={styles.sheet} edges={['bottom', 'left', 'right']}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            {children}
            <Button label={closeLabel} variant="text" onPress={onClose} />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  // The ink colour at 40 % behind the sheet; no new colour token.
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: `${c.ink}66` },
  outside: { flex: 1 },
  sheet: {
    maxHeight: '85%',
    backgroundColor: c.bg,
    borderTopLeftRadius: theme.radii.hero,
    borderTopRightRadius: theme.radii.hero,
  },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  title: { ...theme.type.cardHeadline, color: c.ink },
});
