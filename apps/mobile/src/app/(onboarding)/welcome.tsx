import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../../components/Button';
import { HeroSplit } from '../../components/HeroSplit';
import { DemoWelcomeLink } from '../../demo/ui';
import { OnboardingScreen } from '../../onboarding/OnboardingScreen';
import { routes } from '../../onboarding/steps';
import { strings } from '../../strings';
import { lightTheme as theme } from '../../theme/tokens';

const s = strings.onboarding.welcome;

/** 01-welcome: what the app does, no sign-up, and the independence and estimates notice (§11). */
export default function Welcome() {
  return (
    <OnboardingScreen
      title={s.title}
      subtitle={s.body}
      footer={
        <>
          <Button
            label={s.start}
            accessibilityHint={s.startHint}
            onPress={() => {
              router.push(routes.homeStop);
            }}
          />
          <DemoWelcomeLink />
          <Text style={styles.disclaimer}>{s.disclaimer}</Text>
        </>
      }
    >
      <HeroSplit
        label={s.exampleLabel}
        value={s.exampleValue}
        unit={s.exampleUnit}
        tag={s.exampleTag}
        headline={s.exampleHeadline}
        detail={s.exampleDetail}
      />
      <View accessibilityRole="list" style={styles.points}>
        {[s.pointLive, s.pointBackup, s.pointPrivacy].map((point) => (
          <View key={point} style={styles.point} accessible accessibilityLabel={point}>
            <View style={styles.dot} />
            <Text style={styles.pointText}>{point}</Text>
          </View>
        ))}
      </View>
    </OnboardingScreen>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  points: { gap: theme.spacing.blockGap },
  point: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.blockGap },
  dot: { width: 10, height: 10, borderRadius: theme.radii.pill, backgroundColor: c.accent },
  pointText: { ...theme.type.body, color: c.ink, flex: 1 },
  disclaimer: { ...theme.type.secondary, color: c.muted, textAlign: 'center' },
});
