import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { tabLabelMaxFontScale } from './scale';

/**
 * DESIGN.md tab bar, used through `<Tabs tabBar>`. Text labels only for now: the designed icons
 * are 2 px stroke SVG line icons, and drawing them needs an SVG library the app does not have
 * (adding one needs founder approval, CLAUDE.md §1). The active tab is marked by an accent bar
 * and a heavier label as well as colour, so it is not shown by colour alone (CLAUDE.md §8).
 * Unlike the default bar it has no fixed height, so large text cannot clip.
 */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.bar,
        { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      {state.routes.map((route, index) => {
        const options = descriptors[route.key]?.options;
        const label = options?.title ?? route.name;
        const focused = index === state.index;
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={options?.tabBarAccessibilityLabel ?? label}
            accessibilityState={{ selected: focused }}
            onPress={() => {
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) navigateToTab(route.key);
            }}
            onLongPress={() => {
              emitter.emit({ type: 'tabLongPress', target: route.key });
            }}
            style={styles.tab}
          >
            <View style={[styles.marker, focused && styles.markerActive]} />
            <Text
              maxFontSizeMultiplier={tabLabelMaxFontScale}
              style={[styles.label, focused ? styles.labelActive : styles.labelInactive]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: c.card,
    borderTopWidth: theme.borders.card,
    borderTopColor: c.border,
  },
  tab: {
    flex: 1,
    minHeight: theme.spacing.touchTarget + theme.spacing.blockGap,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: theme.spacing.blockGap / 2,
  },
  marker: { width: 24, height: 3, borderRadius: theme.radii.pill },
  markerActive: { backgroundColor: c.accent },
  label: { textAlign: 'center' },
  labelActive: { ...theme.type.label, color: c.accent },
  labelInactive: {
    ...theme.type.label,
    fontFamily: theme.type.bodyMedium.fontFamily,
    color: c.muted,
  },
});
