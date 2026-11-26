import { useState, type ReactNode, type Ref } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { textFieldAccessibility, textFieldAppearance, type TextFieldVariant } from './text-field';

type Props = Omit<TextInputProps, 'style' | 'accessibilityLabel'> & {
  label: string;
  /** `search` is the search box on 02-home-stop; see text-field.ts for the differences. */
  variant?: TextFieldVariant;
  hint?: string;
  /** Shown in place of the hint, in `warn`, and read with the label. */
  error?: string | undefined;
  /** Something beside the input (the am/pm choice on class entry). */
  trailing?: ReactNode;
  ref?: Ref<TextInputInstance>;
};

/** Search boxes do not autocorrect or capitalise, and their return key says "search". */
const searchDefaults: TextInputProps = {
  autoCorrect: false,
  autoCapitalize: 'none',
  returnKeyType: 'search',
  clearButtonMode: 'while-editing',
};

/**
 * A labelled text input on tokens: label above, hint or error below, at least 44 high, text that
 * grows with the system text size. Screen readers hear the label, error and hint on the input
 * itself (text-field.ts).
 */
export function TextField({
  label,
  variant = 'default',
  hint,
  error,
  trailing,
  onFocus,
  onBlur,
  ref,
  ...input
}: Props) {
  const [focused, setFocused] = useState(false);
  const below = error ?? hint;
  const a = textFieldAppearance(variant, { focused, invalid: error !== undefined });
  return (
    <View style={styles.field}>
      <Text style={styles.label} {...hiddenFromReaders}>
        {label}
      </Text>
      <View style={styles.row}>
        <TextInput
          ref={ref}
          {...(variant === 'search' && searchDefaults)}
          {...input}
          {...textFieldAccessibility({ label, hint, error })}
          placeholderTextColor={theme.colours.muted}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.input,
            {
              minHeight: a.minHeight,
              paddingVertical: a.paddingVertical,
              borderColor: theme.colours[a.border],
              borderWidth: a.borderWidth,
              borderRadius: a.radius,
            },
          ]}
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
    paddingHorizontal: theme.spacing.cardPadding,
    backgroundColor: c.card,
  },
  below: fieldStyles.below,
  error: fieldStyles.error,
});
