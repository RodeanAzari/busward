import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { HeroSplit } from '../components/HeroSplit';
import { ListGroup, ListRow } from '../components/ListRow';
import { Pill, StatusPill } from '../components/Pill';
import { Stepper } from '../components/Stepper';
import { walkMinutes } from '../components/stepper';
import { Timeline } from '../components/Timeline';
import { Toggle } from '../components/Toggle';
import { devGalleryStrings as g } from '../strings/devGallery';
import { lightTheme as theme } from '../theme/tokens';

// Every shared component with sample content, for founders to review on a development build.
// Reached only through src/app/dev-gallery.tsx, which never bundles this file in a release.

const noop = () => undefined;

export function Gallery() {
  const [walk, setWalk] = useState<number>(walkMinutes.initial);
  const [alerts, setAlerts] = useState(true);
  const [classNames, setClassNames] = useState(false);
  const [standalone, setStandalone] = useState(false);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Button
          label={g.back}
          variant="text"
          onPress={() => {
            router.back();
          }}
          style={styles.back}
        />
        <Text style={styles.title} accessibilityRole="header">
          {g.title}
        </Text>
        <Text style={styles.body}>{g.intro}</Text>

        <Section title={g.sections.buttons}>
          <Button label={g.buttons.primary} onPress={noop} />
          <Button label={g.buttons.primaryDisabled} onPress={noop} disabled />
          <Button label={g.buttons.secondary} variant="secondary" onPress={noop} />
          <Button label={g.buttons.prompt} variant="prompt" onPress={noop} />
          <Button label={g.buttons.text} variant="text" onPress={noop} />
          <View style={styles.pair}>
            <Button
              label={g.buttons.compactPrimary}
              size="compact"
              onPress={noop}
              style={styles.flex}
            />
            <Button
              label={g.buttons.compactSecondary}
              variant="secondary"
              size="compact"
              onPress={noop}
              style={styles.flex}
            />
          </View>
        </Section>

        <Section title={g.sections.cards}>
          <Card>
            <Text style={styles.rowTitle}>{g.cards.defaultTitle}</Text>
            <Text style={styles.body}>{g.cards.defaultBody}</Text>
          </Card>
          <Card tone="prompt">
            <Text style={[styles.rowTitle, styles.promptInk]}>{g.cards.promptTitle}</Text>
            <Text style={[styles.secondary, styles.promptInk]}>{g.cards.promptBody}</Text>
          </Card>
        </Section>

        <Section title={g.sections.pills}>
          <View style={styles.wrap}>
            <Pill label={g.pills.context} tone="context" />
            <Pill label={g.pills.neutral} tone="neutral" />
            <Pill label={g.pills.selected} tone="selected" />
          </View>
          <View style={styles.wrap}>
            <StatusPill status={{ source: 'live', delayMinutes: 0 }} />
            <StatusPill status={{ source: 'live', delayMinutes: 3 }} />
            <StatusPill status={{ source: 'live', delayMinutes: -2 }} />
            <StatusPill status={{ source: 'scheduled' }} />
          </View>
        </Section>

        <Section title={g.sections.hero}>
          <HeroSplit {...g.hero} />
        </Section>

        <Section title={g.sections.timeline}>
          <Card>
            <Timeline items={g.timeline} />
          </Card>
        </Section>

        <Section title={g.sections.list}>
          <ListGroup>
            <ListRow title={g.list.valueTitle} value={g.list.value} onPress={noop} />
            <ListRow
              title={g.list.toggleTitle}
              toggle={{ value: alerts, onValueChange: setAlerts }}
            />
            <ListRow
              title={g.list.toggleDetailTitle}
              detail={g.list.toggleDetail}
              toggle={{ value: classNames, onValueChange: setClassNames }}
            />
            <ListRow title={g.list.plain} onPress={noop} />
            <ListRow title={g.list.destructive} tone="destructive" onPress={noop} />
          </ListGroup>
        </Section>

        <Section title={g.sections.stepper}>
          <Card style={styles.stepperCard}>
            <View style={styles.flex}>
              <Text style={styles.bodyMedium}>{g.stepper.label}</Text>
              <Text style={styles.secondary}>{g.stepper.detail}</Text>
            </View>
            <Stepper
              value={walk}
              onChange={setWalk}
              bounds={walkMinutes}
              accessibilityLabel={g.stepper.label}
            />
          </Card>
        </Section>

        <Section title={g.sections.toggle}>
          <Toggle
            value={standalone}
            onValueChange={setStandalone}
            accessibilityLabel={g.toggle.label}
          />
        </Section>

        <Section title={g.sections.tabBar}>
          <Text style={styles.body}>{g.tabBar}</Text>
        </Section>
      </ScrollView>
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  back: { alignSelf: 'flex-start' },
  title: { ...theme.type.screenTitle, color: c.ink },
  body: { ...theme.type.body, color: c.muted },
  bodyMedium: { ...theme.type.bodyMedium, color: c.ink },
  rowTitle: { ...theme.type.rowTitle, color: c.ink },
  secondary: { ...theme.type.secondary, color: c.muted },
  promptInk: { color: c.promptInk },
  section: { gap: theme.spacing.blockGap, marginTop: theme.spacing.blockGap },
  sectionTitle: { ...theme.type.label, color: c.muted },
  pair: { flexDirection: 'row', gap: theme.spacing.blockGap },
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.blockGap / 2 },
  stepperCard: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});
