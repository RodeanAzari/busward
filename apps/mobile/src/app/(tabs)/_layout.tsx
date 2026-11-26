import { Tabs } from 'expo-router';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const t = strings.tabs;

// Phase 1 tabs only (CLAUDE.md §16); Map joins in Phase 2. Tab icons come with the M6 tab bar
// component (DESIGN.md: icon over label, 2 px stroke line icons).
export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colours.accent,
        tabBarInactiveTintColor: theme.colours.muted,
        tabBarStyle: { backgroundColor: theme.colours.card, borderTopColor: theme.colours.border },
        tabBarLabelStyle: theme.type.label,
        tabBarIcon: () => null,
        sceneStyle: { backgroundColor: theme.colours.bg },
      }}
    >
      <Tabs.Screen
        name="today"
        options={{ title: t.today.title, tabBarAccessibilityLabel: t.today.accessibilityLabel }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: t.schedule.title,
          tabBarAccessibilityLabel: t.schedule.accessibilityLabel,
        }}
      />
      <Tabs.Screen
        name="stops"
        options={{ title: t.stops.title, tabBarAccessibilityLabel: t.stops.accessibilityLabel }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t.settings.title,
          tabBarAccessibilityLabel: t.settings.accessibilityLabel,
        }}
      />
    </Tabs>
  );
}
