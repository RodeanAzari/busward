import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  aboutCredits,
  aboutLinks,
  aboutLinksConfig,
  appVersion,
  type AboutCreditKind,
  type AboutLinkKind,
} from '../about/about';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ListGroup, ListRow } from '../components/ListRow';
import { SectionLabel } from '../components/TabScreen';
import { DemoMarker } from '../demo/ui';
import { strings } from '../strings';
import { lightTheme as theme } from '../theme/tokens';

const s = strings.about;

const linkText: Record<
  AboutLinkKind | AboutCreditKind,
  { title: string; detail?: string; hint: string }
> = {
  openData: { title: s.openData, detail: s.openDataDetail, hint: s.openDataHint },
  privacy: { title: s.privacy, hint: s.privacyHint },
  support: { title: s.support, hint: s.supportHint },
  osm: { title: s.osm, detail: s.osmDetail, hint: s.osmHint },
  eccc: { title: s.eccc, detail: s.ecccDetail, hint: s.ecccHint },
};

/**
 * About (not designed; CLAUDE.md §11): the independence disclaimer, the estimates notice, the
 * version, links and data credits. Links open in the system browser or mail app, never a WebView (§10.2).
 * Privacy policy and support rows appear once configured in about/about.ts (H7).
 */
export default function About() {
  const [openFailed, setOpenFailed] = useState(false);
  const version = appVersion(Constants);
  const row = (link: { kind: AboutLinkKind | AboutCreditKind; url: string }) => {
    const t = linkText[link.kind];
    return (
      <ListRow
        key={link.kind}
        title={t.title}
        {...(t.detail !== undefined && { detail: t.detail })}
        accessibilityHint={t.hint}
        onPress={() => {
          setOpenFailed(false);
          Linking.openURL(link.url).catch(() => {
            setOpenFailed(true);
          });
        }}
      />
    );
  };
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Button
          label={s.back}
          variant="text"
          onPress={() => {
            router.back();
          }}
          style={styles.back}
        />
        <Text style={styles.title} accessibilityRole="header">
          {s.title}
        </Text>
        <DemoMarker />
        <Card>
          <Text style={styles.body}>{s.disclaimer}</Text>
          <Text style={styles.body}>{s.estimates}</Text>
        </Card>
        {version !== null && (
          <ListGroup>
            <ListRow title={s.version} value={version} />
          </ListGroup>
        )}
        <SectionLabel>{s.links}</SectionLabel>
        <ListGroup>{aboutLinks(aboutLinksConfig).map(row)}</ListGroup>
        <SectionLabel>{s.credits}</SectionLabel>
        <ListGroup>{aboutCredits.map(row)}</ListGroup>
        {openFailed && (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {s.openFailed}
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { padding: theme.spacing.screen, gap: theme.spacing.blockGap },
  back: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  title: { ...theme.type.screenTitle, color: c.ink },
  body: { ...theme.type.body, color: c.ink },
  error: { ...theme.type.body, color: c.warn },
});
