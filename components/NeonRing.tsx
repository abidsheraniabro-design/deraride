import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useTheme } from '@/lib/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);

let ringCounter = 0;

function roundedRectPath(width: number, height: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const w = Math.max(0, width);
  const h = Math.max(0, height);
  return [
    `M ${r} 0`,
    `H ${w - r}`,
    `A ${r} ${r} 0 0 1 ${w} ${r}`,
    `V ${h - r}`,
    `A ${r} ${r} 0 0 1 ${w - r} ${h}`,
    `H ${r}`,
    `A ${r} ${r} 0 0 1 0 ${h - r}`,
    `V ${r}`,
    `A ${r} ${r} 0 0 1 ${r} 0`,
    'Z',
  ].join(' ');
}

function perimeter(width: number, height: number, radius: number): number {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  return Math.max(1, 2 * (width + height) - 8 * r + 2 * Math.PI * r);
}

/**
 * Rotating neon glow ring rendered with react-native-svg: a rounded-rect path
 * with a moving gradient dash (rotates around circles and travels around
 * pills) plus a soft pulsing outer glow. Theme-matched teal/green.
 */
export function NeonRing({
  width,
  height,
  radius,
  strokeWidth = 2.4,
  style,
  active = true,
}: {
  width: number;
  height: number;
  radius: number;
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
  active?: boolean;
}) {
  const { colors } = useTheme();
  const gradId = useRef(`neon-ring-${++ringCounter}`).current;
  const spin = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    if (!active) return;
    const rotation = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 2300,
        easing: Easing.linear,
        useNativeDriver: false,
      }),
    );
    const glow = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: false,
        }),
        Animated.timing(pulse, {
          toValue: 0.55,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: false,
        }),
      ]),
    );
    rotation.start();
    glow.start();
    return () => {
      rotation.stop();
      glow.stop();
    };
  }, [active, pulse, spin]);

  const path = useMemo(() => roundedRectPath(width, height, radius), [height, radius, width]);
  const length = useMemo(() => perimeter(width, height, radius), [height, radius, width]);
  const dashLength = length * 0.3;
  const dashOffset = spin.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -length],
  });
  const glowOpacity = pulse.interpolate({
    inputRange: [0.55, 1],
    outputRange: [0.35, 0.95],
  });

  if (width <= 1 || height <= 1) return null;

  return (
    <View
      pointerEvents="none"
      style={[{ width, height }, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={colors.accent} stopOpacity="1" />
            <Stop offset="0.5" stopColor={colors.primary} stopOpacity="1" />
            <Stop offset="1" stopColor={colors.accent} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <AnimatedPath
          d={path}
          fill="none"
          stroke={colors.accent}
          strokeWidth={strokeWidth * 2.8}
          strokeOpacity={glowOpacity as unknown as number}
          strokeLinecap="round"
        />
        <Path
          d={path}
          fill="none"
          stroke={colors.accent}
          strokeWidth={strokeWidth}
          strokeOpacity={0.28}
        />
        <AnimatedPath
          d={path}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={strokeWidth}
          strokeDasharray={`${dashLength} ${length - dashLength}`}
          strokeDashoffset={dashOffset as unknown as number}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}
