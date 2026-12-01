import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { joinLabel } from './a11y';
import { ToggleTrack } from './Toggle';

/** DESIGN.md "List rows in a group": rows in one card, divided by 1 px lines. */
export function ListGroup({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children);
  return (
    <View style={styles.group}>
      {rows.map((row, i) => (
        <Fragment key={i}>
          {i > 0 && <View style={styles.divider} />}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

type Props = {
  title: string;
  /** Muted line under the title ("Also sends partner deals"). */
  detail?: string;
  /** Accent value on the right ("10 min", "View"). */
  value?: string;
  /** `destructive` is "Delete my data": warn colour, and the words say what it does. */
  tone?: 'default' | 'destructive';
  /** Makes the row a button. */
  onPress?: () => void;
  /** Makes the whole row a switch, with the switch graphic on the right. */
  toggle?: { value: boolean; onValueChange: (value: boolean) => void };
  accessibilityHint?: string;
  /** The row's action is in progress ("Exporting…"): read as busy and not pressable. */
  busy?: boolean;
};

export function ListRow({
  title,
  detail,
  value,
  tone = 'default',
  onPress,
  toggle,
  accessibilityHint,
  busy = false,
}: Props) {
  const label = joinLabel([title, detail]);
  const content = (
    <>
      <View style={styles.text}>
        <Text style={[styles.title, tone === 'destructive' && styles.destructive]}>{title}</Text>
        {detail !== undefined && <Text style={styles.detail}>{detail}</Text>}
      </View>
      {value !== undefined && <Text style={styles.value}>{value}</Text>}
      {toggle !== undefined && <ToggleTrack value={toggle.value} />}
    </>
  );
  const hint = accessibilityHint !== undefined ? { accessibilityHint } : {};

  if (toggle !== undefined) {
    return (
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityState={{ checked: toggle.value }}
        {...hint}
        onPress={() => {
          toggle.onValueChange(!toggle.value);
        }}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        {content}
      </Pressable>
    );
  }
  if (onPress !== undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: busy, busy }}
        {...(value !== undefined && { accessibilityValue: { text: value } })}
        {...hint}
        disabled={busy}
        onPress={onPress}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View
      accessible
      accessibilityLabel={label}
      {...(value !== undefined && { accessibilityValue: { text: value } })}
      style={styles.row}
    >
      {content}
    </View>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  group: {
    backgroundColor: c.card,
    borderColor: c.border,
    borderWidth: theme.borders.card,
    borderRadius: theme.radii.card,
    overflow: 'hidden',
  },
  divider: { height: theme.borders.card, backgroundColor: c.border },
  // 50 high on 11-settings; a minimum, so wrapped text makes the row taller.
  row: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.blockGap,
    paddingHorizontal: theme.spacing.cardPadding,
    paddingVertical: theme.spacing.blockGap / 2,
  },
  pressed: { backgroundColor: c.bg },
  text: { flex: 1, gap: 1 },
  title: { ...theme.type.body, color: c.ink },
  destructive: { ...theme.type.rowTitle, color: c.warn },
  detail: { ...theme.type.secondary, color: c.muted },
  value: { ...theme.type.rowTitle, color: c.accent },
});
