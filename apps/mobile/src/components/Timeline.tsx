import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { lightTheme as theme } from '../theme/tokens';
import { scaledWidth } from './scale';
import { timelineDot, timelineRowLabel, type TimelineItem } from './timeline';

type Props = { items: readonly TimelineItem[] };

const timeColumnWidth = 46; // reference screens; widens with the text
const dotSize = 12;

/**
 * DESIGN.md timeline: time, dot, title, sub-line. Place it inside a Card. Each step is one
 * screen-reader element, read in visual order.
 */
export function Timeline({ items }: Props) {
  const { fontScale } = useWindowDimensions();
  const timeWidth = scaledWidth(timeColumnWidth, fontScale);
  // Centre the dot on the first line of the title at any text size.
  const dotTop = Math.max(0, (theme.type.rowTitle.lineHeight * fontScale - dotSize) / 2);
  return (
    <View accessibilityRole="list" style={styles.list}>
      {items.map((item, i) => {
        const dot = timelineDot(item.kind);
        return (
          <View key={i} accessible accessibilityLabel={timelineRowLabel(item)} style={styles.row}>
            <Text style={[styles.time, { width: timeWidth }]}>{item.time}</Text>
            <View
              style={[
                styles.dot,
                { marginTop: dotTop },
                dot.fill !== null && { backgroundColor: theme.colours[dot.fill] },
                dot.ring !== null && {
                  borderWidth: theme.borders.selected,
                  borderColor: theme.colours[dot.ring],
                },
              ]}
            />
            <View style={styles.text}>
              <Text style={styles.title}>{item.title}</Text>
              {item.detail !== undefined && <Text style={styles.detail}>{item.detail}</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const c = theme.colours;
const styles = StyleSheet.create({
  list: { gap: theme.spacing.blockGap },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.blockGap },
  time: { ...theme.type.rowTitle, color: c.ink },
  dot: { width: dotSize, height: dotSize, borderRadius: theme.radii.pill },
  text: { flex: 1, gap: 2 },
  title: { ...theme.type.rowTitle, color: c.ink },
  detail: { ...theme.type.secondary, color: c.muted },
});
