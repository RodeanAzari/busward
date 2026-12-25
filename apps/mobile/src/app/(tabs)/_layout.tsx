import { Tabs } from 'expo-router/js-tabs';
import { TabBar } from '../../components/TabBar';
import { NewTermReminder } from '../../new-term/NewTerm';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const t = strings.tabs;

// The launch tabs (CLAUDE.md §16; Map since DECISIONS 2026-12-25). The bar itself is our TabBar
// component (DESIGN.md "Tab bar"): icon over label, active marked by more than colour.
export default function TabsLayout() {
  return (
    <>
      {/* Keeps the new-term reminder on this phone up to date (src/new-term). */}
      <NewTermReminder />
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
          name="map"
          options={{
            title: t.map.title,
            tabBarAccessibilityLabel: t.map.accessibilityLabel,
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
    </>
  );
}
