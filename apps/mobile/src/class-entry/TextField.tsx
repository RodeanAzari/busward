import { useState, type ReactNode, type Ref } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { joinLabel } from '../components/a11y';
import { lightTheme as theme } from '../theme/tokens';

// A labelled text input for the class form. There is no shared input component yet
// (src/components has none); this one stays local to class entry until a second screen needs
// it. Built only from tokens: card fill, `control` border (accent and 2 px when focused, `warn`
// when there is an error), radius 14, at least 44 high, label above, hint or error below.

type Props = Omit<TextInputProps, 'style' | 'accessibilityLabel'> & {
  label: string;
  hint?: string;
  /** Shown in place of the hint, in `warn`, and read with the label. */
  error?: string | undefined;
  /** Something beside the input (the am/pm choice). */
  trailing?: ReactNode;
  ref?: Ref<TextInputInstance>;
};

export function TextField({ label, hint, error, trailing, onFocus, onBlur, ref, ...input }: Props) {
  const [focused, setFocused] = useState(false);
  const below = error ?? hint;
  return (
    <View style={styles.field}>
      <Text style={styles.label} {...hiddenFromReaders}>
        {label}
      </Text>
      <View style={styles.row}>
        <TextInput
          ref={ref}
          {...input}
          accessibilityLabel={joinLabel([label, error])}
          {...(hint !== undefined && { accessibilityHint: hint })}
          placeholderTextColor={theme.colours.muted}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[styles.input, focused && styles.focused, error !== undefined && styles.invalid]}
        />
        {trailing}
      </View>
      {below !== undefined && (
        <Text style={[styles.below, error !== undefined && styles.error]} {...hiddenFromReaders}>
          {below}
        </Text>
      )}
    </View>
  );
}

/** The input itself reads its label, error and hint; the visible text would repeat them. */
export const hiddenFromReaders = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

const c = theme.colours;
export const fieldStyles = StyleSheet.create({
  label: { ...theme.type.rowTitle, color: c.ink },
  below: { ...theme.type.secondary, color: c.muted },
  error: { ...theme.type.secondary, color: c.warn },
});

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: fieldStyles.label,
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  input: {
    ...theme.type.body,
    color: c.ink,
    flexGrow: 1,
    flexBasis: 120,
    minHeight: theme.spacing.touchTarget,
    paddingHorizontal: theme.spacing.cardPadding,
    paddingVertical: 10,
    backgroundColor: c.card,
    borderColor: c.control,
    borderWidth: theme.borders.card,
    borderRadius: theme.radii.smallButton,
  },
  focused: { borderColor: c.accent, borderWidth: theme.borders.selected },
  invalid: { borderColor: c.warn, borderWidth: theme.borders.selected },
  below: fieldStyles.below,
  error: fieldStyles.error,
});
