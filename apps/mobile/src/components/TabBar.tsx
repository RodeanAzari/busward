import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { tabLabelMaxFontScale } from './scale';
import { TabIcon } from './TabIcon';
import { tabIconFor } from './tab-icons';

/**
 * DESIGN.md tab bar, used through `<Tabs tabBar>`: the designed line icon over a text label
 * (icons in tab-icons.ts, OPEN_QUESTIONS Q25). The active tab is marked by an accent bar and a
 * heavier label as well as colour, so it is not shown by colour alone (CLAUDE.md §8, Q26).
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
        // `href: null` (devOnlyTab in a release build) arrives as `hidden`: no item in the bar.
        if (options?.hidden === true) return null;
        const label = options?.title ?? route.name;
        const focused = index === state.index;
        const icon = tabIconFor(route.name);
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
            {icon !== null && <TabIcon shapes={icon} colour={focused ? c.accent : c.muted} />}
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
