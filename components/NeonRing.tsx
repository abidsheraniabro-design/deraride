import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useTheme } from '@/lib/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);

let ringCounter = 0;

function roundedRectPath(width: number, height: number, radius: number, inset: number): string {
  const w = Math.max(2, width - inset * 2);
  const h = Math.max(2, height - inset * 2);
  const r = Math.max(0, Math.min(radius - inset, w / 2, h / 2));
  const x = inset;
  const y = inset;
  return [
    `M ${x + r} ${y}`,
    `H ${x + w - r}`,
    `A ${r} ${r} 0 0 1 ${x + w} ${y + r}`,
    `V ${y + h - r}`,
    `A ${r} ${r} 0 0 1 ${x + w - r} ${y + h}`,
    `H ${x + r}`,
    `A ${r} ${r} 0 0 1 ${x} ${y + h - r}`,
    `V ${y + r}`,
    `A ${r} ${r} 0 0 1 ${x + r} ${y}`,
    'Z',
  ].join(' ');
}

function perimeter(width: number, height: number, radius: number, inset: number): number {
  const w = Math.max(2, width - inset * 2);
  const h = Math.max(2, height - inset * 2);
  const r = Math.max(0, Math.min(radius - inset, w / 2, h / 2));
  return Math.max(1, 2 * (w + h) - 8 * r + 2 * Math.PI * r);
}

/**
 * Thin concentric neon ring rendered with react-native-svg. It sits tightly
 * against the edge of the active tab bubble (not a detached halo), rotates a
 * bright gradient dash around the perimeter and gently pulses. All strokes use
 * the active theme's `neonGlow` token so the ring changes with the theme.
 */
export function NeonRing({
  width,
  height,
  radius,
  strokeWidth = 2,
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
  const pulse = useRef(new Animated.Value(0.7)).current;

  useEffect(() => {
    if (!active) return;
    const rotation = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 2400,
        easing: Easing.linear,
        useNativeDriver: false,
      }),
    );
    const glow = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: false,
        }),
        Animated.timing(pulse, {
          toValue: 0.7,
          duration: 850,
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

  const inset = Math.max(strokeWidth + 1.1, 1.5);
  const path = useMemo(
    () => roundedRectPath(width, height, radius, inset),
    [height, inset, radius, width],
  );
  const length = useMemo(
    () => perimeter(width, height, radius, inset),
    [height, inset, radius, width],
  );
  const dashLength = length * 0.34;
  const dashOffset = spin.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -length],
  });
  const glowOpacity = pulse.interpolate({
    inputRange: [0.7, 1],
    outputRange: [0.16, 0.38],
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
            <Stop offset="0" stopColor={colors.neonGlow} stopOpacity="1" />
            <Stop offset="0.5" stopColor={colors.secondary} stopOpacity="1" />
            <Stop offset="1" stopColor={colors.neonGlow} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <AnimatedPath
          d={path}
          fill="none"
          stroke={colors.neonGlow}
          strokeWidth={strokeWidth + 2.4}
          strokeOpacity={glowOpacity as unknown as number}
          strokeLinecap="round"
        />
        <Path
          d={path}
          fill="none"
          stroke={colors.neonGlow}
          strokeWidth={strokeWidth}
          strokeOpacity={0.55}
        />
        <AnimatedPath
          d={path}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={strokeWidth}
          strokeDasharray={`${dashLength} ${Math.max(0, length - dashLength)}`}
          strokeDashoffset={dashOffset as unknown as number}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}
