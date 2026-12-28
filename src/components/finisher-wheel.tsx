import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';

import { Button } from '@/components/button';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import type { Finisher } from '@/constants/finishers';
import { useTheme } from '@/hooks/use-theme';

/**
 * The finisher wheel, over the whole screen. A sheet rather than a route, so the screen
 * that opened it keeps its unsaved input and records the result itself.
 *
 * Every wedge is a real circuit and the pointer lands where it lands: the winner is chosen
 * by the same uniform draw that decides anything else, and the wheel then rotates to show
 * it. Nothing is chosen first and dressed up afterwards, because a wheel you cannot trust
 * is worse than a list.
 *
 * There is no "skip" wedge. A wedge that randomly excuses you makes skipping *assigned*
 * rather than optional; what makes the finisher optional is that spinning is optional, and
 * *Not today* is always there as the other path.
 */

const SIZE = 320;
const CENTER = SIZE / 2;
const RADIUS = CENTER - 6;
/** Full turns before it settles. Enough to read as a spin, few enough not to be a wait. */
const TURNS = 5;
const SPIN_MS = 3200;
/** Wedge fill and the label colour that reads on it, fixed so both hold in either theme. */
const WEDGE_COLORS = [
  ['#0FD1D0', '#00201F'],
  ['#1E272E', '#FFFFFF'],
  ['#0F3335', '#FFFFFF'],
  ['#FFB454', '#00201F'],
  ['#25313A', '#FFFFFF'],
  ['#155457', '#FFFFFF'],
] as const;

interface FinisherWheelProps {
  wedges: readonly Finisher[];
  onLand: (circuit: Finisher) => void;
  onCancel: () => void;
  disabled?: boolean;
}

export function FinisherWheel({ wedges, onLand, onCancel, disabled }: FinisherWheelProps) {
  const theme = useTheme();
  // Read out here: a SafeAreaView inside a Modal reports no inset on iOS.
  const insets = useSafeAreaInsets();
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
    <Modal animationType="slide" onRequestClose={onCancel}>
      <ThemedView style={styles.fill}>
        <View style={[styles.fill, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.header}>
            <Pressable
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={[styles.back, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText style={styles.chevron}>‹</ThemedText>
            </Pressable>
            <ThemedText type="subtitle" accessibilityRole="header">
              Finisher
            </ThemedText>
          </View>
          <ScrollView contentContainerStyle={styles.container}>
            {/* The wedges are SVG text, which VoiceOver cannot reach, so the options are named
                here instead. Without it the one control whose whole point is the choice on offer
                is the only one in the app that does not say what it holds. */}
            <View
              style={styles.wheelArea}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`Finisher wheel, ${wedges.length} circuits: ${wedges.map((w) => w.name).join(', ')}`}>
              {/* The pointer is fixed and the wheel turns under it, which is both how a real
                  wheel works and why the landing maths above is about the wheel's angle only. */}
              <View style={[styles.pointer, { borderTopColor: theme.text }]} />
              <Animated.View style={animatedStyle}>
                <Svg width={SIZE} height={SIZE}>
                  {/* Rotated -90 so wedge 0 begins at the top rather than at three o'clock. */}
                  <G rotation={-90} origin={`${CENTER}, ${CENTER}`}>
                    {wedges.map((circuit, index) => (
                      <Path
                        key={circuit.name}
                        d={wedgePath(index, wedgeAngle)}
                        fill={WEDGE_COLORS[index % WEDGE_COLORS.length][0]}
                        stroke={theme.background}
                        strokeWidth={3}
                      />
                    ))}
                    {wedges.map((circuit, index) => {
                      const mid = index * wedgeAngle + wedgeAngle / 2;
                      // Labels on the left half would otherwise render upside down. Rotating
                      // them a further 180 and anchoring from the other end puts the text at the
                      // same place on the wheel, reading left to right. The x flips with it, so
                      // that the extra half turn lands the anchor back where it started.
                      // `mid` is measured from the top, so the left half is everything past 180.
                      const flipped = mid > 180;
                      return (
                        <SvgText
                          key={circuit.name}
                          // Placed along the radius rather than across the wedge, so a long name
                          // has the whole spoke to use instead of the narrow arc.
                          x={CENTER + RADIUS * 0.94 * (flipped ? -1 : 1)}
                          y={CENTER}
                          fill={WEDGE_COLORS[index % WEDGE_COLORS.length][1]}
                          fontSize={15}
                          fontWeight="700"
                          textAnchor={flipped ? 'start' : 'end'}
                          alignmentBaseline="middle"
                          rotation={flipped ? mid + 180 : mid}
                          origin={`${CENTER}, ${CENTER}`}>
                          {circuit.name}
                        </SvgText>
                      );
                    })}
                  </G>
                  <Circle cx={CENTER} cy={CENTER} r={30} fill={theme.background} stroke={theme.text} strokeWidth={3} />
                </Svg>
              </Animated.View>
            </View>

            <ThemedText type="small" themeColor="textSecondary" style={styles.caption}>
              Optional. Skipping it is not recorded.
            </ThemedText>

            <View style={styles.actions}>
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
              <Button label="Not today" variant="secondary" onPress={onCancel} />
            </View>
          </ScrollView>
        </View>
      </ThemedView>
    </Modal>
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
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  chevron: { fontSize: 28, lineHeight: 34 },
  container: { gap: Spacing.three, padding: Spacing.three, paddingTop: Spacing.five },
  wheelArea: { alignItems: 'center' },
  // A downward triangle made from borders -- no extra asset.
  pointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 14,
    borderRightWidth: 14,
    borderTopWidth: 24,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    zIndex: 1,
    marginBottom: -10,
  },
  caption: { textAlign: 'center' },
  actions: { gap: Spacing.two },
  spin: { minHeight: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
});
