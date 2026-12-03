import { Tabs } from 'expo-router/js-tabs';
import { TabBar } from '../../components/TabBar';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const t = strings.tabs;

// Phase 1 tabs only (CLAUDE.md §16); Map joins in Phase 2. The bar itself is our TabBar
// component (DESIGN.md "Tab bar"): icon over label, active marked by more than colour.
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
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
