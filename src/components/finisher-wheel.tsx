import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { G, Path, Text as SvgText } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import type { Finisher } from '@/constants/finishers';
import { useTheme } from '@/hooks/use-theme';

/**
 * The finisher wheel.
 *
 * Every wedge is a real circuit and the pointer lands where it lands: the winner is chosen
 * by the same uniform draw that decides anything else, and the wheel then rotates to show
 * it. Nothing is chosen first and dressed up afterwards, because a wheel you cannot trust
 * is worse than a list.
 *
 * There is no "skip" wedge. A wedge that randomly excuses you makes skipping *assigned*
 * rather than optional; what makes the finisher optional is that spinning is optional, and
 * the screen that owns this offers ending the session as the other path.
 */

const SIZE = 280;
const CENTER = SIZE / 2;
const RADIUS = CENTER - 6;
/** Full turns before it settles. Enough to read as a spin, few enough not to be a wait. */
const TURNS = 5;
const SPIN_MS = 3200;

interface FinisherWheelProps {
  wedges: readonly Finisher[];
  onLand: (circuit: Finisher) => void;
  disabled?: boolean;
}

export function FinisherWheel({ wedges, onLand, disabled }: FinisherWheelProps) {
  const theme = useTheme();
  const rotation = useSharedValue(0);
  const [spinning, setSpinning] = useState(false);
  /** The spin outlives the screen: it takes three seconds, and a tab switch in the middle
   *  used to land a finisher and push a navigation from underneath you. */
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const land = (circuit: Finisher) => {
    if (!mounted.current) return;
    setSpinning(false);
    // Spoken, because the wedge labels are SVG text with no accessibility surface -- the
    // result would otherwise be announced only by whatever the caller navigates to.
    AccessibilityInfo.announceForAccessibility(`Landed on ${circuit.name}`);
    onLand(circuit);
  };

  const wedgeAngle = 360 / Math.max(1, wedges.length);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const spin = () => {
    if (spinning || wedges.length === 0) return;
    setSpinning(true);

    const index = Math.floor(Math.random() * wedges.length);
    // The pointer sits at the top. Wedge `i` is centred at i*angle + angle/2 clockwise from
    // there, so the wheel has to finish at the negative of that, modulo a full turn.
    const target = (360 - ((index * wedgeAngle + wedgeAngle / 2) % 360)) % 360;
    // Normalised to the same angle within one turn rather than reset to zero: setting it to
    // zero was visually a jump back to the start before every spin after the first. The
    // modulo also stops repeated spins accumulating into a number large enough to lose
    // precision.
    const current = ((rotation.value % 360) + 360) % 360;
    rotation.value = current;
    const delta = ((target - current) % 360 + 360) % 360;
    rotation.value = withTiming(
      current + 360 * TURNS + delta,
      // Decelerating rather than linear: a wheel that stops abruptly reads as a bug.
      { duration: SPIN_MS, easing: Easing.out(Easing.cubic) },
      (finished) => {
        if (!finished) return;
        runOnJS(land)(wedges[index]);
      }
    );
  };

  if (wedges.length === 0) return null;

  return (
    <ThemedView style={styles.container}>
      {/* The wedges are SVG text, which VoiceOver cannot reach, so the options are named
          here instead. Without it the one control whose whole point is the choice on offer
          is the only one in the app that does not say what it holds. */}
      <ThemedView
        style={styles.wheelArea}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Finisher wheel, ${wedges.length} circuits: ${wedges.map((w) => w.name).join(', ')}`}>
        {/* The pointer is fixed and the wheel turns under it, which is both how a real
            wheel works and why the landing maths above is about the wheel's angle only. */}
        <ThemedView style={[styles.pointer, { borderTopColor: theme.accent }]} />
        <Animated.View style={animatedStyle}>
          <Svg width={SIZE} height={SIZE}>
            {/* Rotated -90 so wedge 0 begins at the top rather than at three o'clock. */}
            <G rotation={-90} origin={`${CENTER}, ${CENTER}`}>
              {wedges.map((circuit, index) => (
                <Path
                  key={circuit.name}
                  d={wedgePath(index, wedgeAngle)}
                  fill={index % 2 === 0 ? theme.backgroundElement : theme.backgroundSelected}
                  stroke={theme.border}
                  strokeWidth={1}
                />
              ))}
              {wedges.map((circuit, index) => {
                const mid = index * wedgeAngle + wedgeAngle / 2;
                // Labels on the left half would otherwise render upside down. Rotating
                // them a further 180 and anchoring from the other end puts the text at the
                // same place on the wheel, reading left to right. The x flips with it, so
                // that the extra half turn lands the anchor back where it started.
                const flipped = mid > 90 && mid < 270;
                return (
                  <SvgText
                    key={circuit.name}
                    // Placed along the radius rather than across the wedge, so a long name
                    // has the whole spoke to use instead of the narrow arc.
                    x={CENTER + RADIUS * 0.94 * (flipped ? -1 : 1)}
                    y={CENTER}
                    fill={theme.text}
                    fontSize={12}
                    fontWeight="600"
                    textAnchor={flipped ? 'start' : 'end'}
                    alignmentBaseline="middle"
                    rotation={flipped ? mid + 180 : mid}
                    origin={`${CENTER}, ${CENTER}`}>
                    {circuit.name}
                  </SvgText>
                );
              })}
            </G>
          </Svg>
        </Animated.View>
      </ThemedView>

      <Pressable
        onPress={spin}
        disabled={disabled || spinning}
        accessibilityRole="button"
        accessibilityLabel="Spin for a finisher"
        accessibilityState={{ disabled: disabled || spinning }}
        style={({ pressed }) => [
          styles.spin,
          { backgroundColor: theme.accent },
          (disabled || spinning) && styles.disabled,
          pressed && styles.pressed,
        ]}>
        <ThemedText type="defaultBold" themeColor="accentText">
          {spinning ? 'Spinning…' : 'Spin'}
        </ThemedText>
      </Pressable>
    </ThemedView>
  );
}

/** One wedge as a pie slice: centre, out to the arc start, round to the arc end, back. */
function wedgePath(index: number, wedgeAngle: number): string {
  const start = index * wedgeAngle;
  const end = start + wedgeAngle;
  const [x1, y1] = pointOnCircle(start);
  const [x2, y2] = pointOnCircle(end);
  // large-arc-flag is 1 only past a half turn, which happens when a pool is small enough
  // to leave fewer than three wedges.
  const largeArc = wedgeAngle > 180 ? 1 : 0;
  return `M ${CENTER} ${CENTER} L ${x1} ${y1} A ${RADIUS} ${RADIUS} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

function pointOnCircle(degrees: number): [number, number] {
  const radians = (degrees * Math.PI) / 180;
  return [CENTER + RADIUS * Math.cos(radians), CENTER + RADIUS * Math.sin(radians)];
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', gap: Spacing.three, backgroundColor: 'transparent' },
  wheelArea: { alignItems: 'center', backgroundColor: 'transparent' },
  // A downward triangle made from borders -- no extra asset, and it tracks the theme.
  pointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 10,
    borderRightWidth: 10,
    borderTopWidth: 16,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    zIndex: 1,
    marginBottom: -6,
  },
  spin: {
    minHeight: 52,
    paddingHorizontal: Spacing.four * 2,
    borderRadius: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
});
