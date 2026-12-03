import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { IconShape } from './tab-icons';

/** DESIGN.md: tab icons are 22 pt. */
const SIZE = 22;

/**
 * One tab bar icon (shapes in tab-icons.ts). Decorative: the tab itself carries the label and
 * selected state, so the icon is hidden from screen readers on both platforms and is never
 * the only sign of which tab is active (the accent bar and label weight are, CLAUDE.md §8).
 */
export function TabIcon({ shapes, colour }: { shapes: readonly IconShape[]; colour: string }) {
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg
        width={SIZE}
        height={SIZE}
        viewBox="0 0 24 24"
        fill="none"
        stroke={colour}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {shapes.map((s, i) => {
          // Index keys: the list is fixed data and never reorders.
          if (s.kind === 'path') return <Path key={i} d={s.d} />;
          if (s.kind === 'circle') return <Circle key={i} cx={s.cx} cy={s.cy} r={s.r} />;
          // Rect's own x and y are its position; the lint rule sees the deprecated transform
          // shorthands of the same name that RectProps inherits (react-native-svg 15 types).
          // eslint-disable-next-line @typescript-eslint/no-deprecated
          return <Rect key={i} x={s.x} y={s.y} width={s.width} height={s.height} rx={s.rx} />;
        })}
      </Svg>
    </View>
  );
}
