import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import Animated, { Easing, Keyframe } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { SPLASH_BACKGROUND } from '@/constants/theme';

const DURATION = 600;

export function AnimatedSplashOverlay() {
  const [animate, setAnimate] = useState(false);
  const [visible, setVisible] = useState(true);
  // Respects the OS "Reduce Motion" setting: for users who get motion sickness or
  // vestibular symptoms, a full-screen scale-and-fade on every launch is exactly the
  // kind of animation that switch exists to suppress.
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (!cancelled) setReduceMotion(enabled);
    });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  if (!visible) return null;

  const splashKeyframe = new Keyframe({
    0: {
      transform: [{ scale: 1 }],
      opacity: 1,
    },
    20: {
      opacity: 1,
    },
    70: {
      opacity: 0,
      easing: Easing.out(Easing.cubic),
    },
    100: {
      opacity: 0,
      transform: [{ scale: 1 }],
      easing: Easing.out(Easing.cubic),
    },
  });

  // The app icon itself, so the launch overlay hands off to the home-screen icon rather
  // than flashing unrelated artwork on the way in.
  const image = <Image style={styles.image} source={require('@/assets/images/icon.png')} />;

  return animate ? (
    <Animated.View
      entering={splashKeyframe.duration(DURATION).withCallback((finished) => {
        'worklet';
        if (finished) {
          scheduleOnRN(setVisible, false);
        }
      })}
      style={styles.splashOverlay}>
      {image}
    </Animated.View>
  ) : (
    <View
      onLayout={() => {
        SplashScreen.hideAsync().finally(() => {
          // Under Reduce Motion, drop the overlay outright instead of playing the
          // scale-and-fade. Decided here rather than during render, so this stays a
          // reaction to an event rather than a side effect in the render pass.
          if (reduceMotion) setVisible(false);
          else setAnimate(true);
        });
      }}
      style={styles.splashOverlay}>
      {image}
    </View>
  );
}

const styles = StyleSheet.create({
  // Square, and rounded like an app icon -- the source art is the icon itself, so the old
  // 76x71 wordmark proportions would have squashed it.
  image: {
    width: 96,
    height: 96,
    borderRadius: 22,
  },
  // Matches the native splash background in app.json, so the handoff from the OS splash
  // to this overlay is invisible instead of a colour flash.
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: SPLASH_BACKGROUND,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
});
