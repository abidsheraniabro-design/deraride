import { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '@/lib/theme';

/**
 * Lightweight shimmer block used while async cards/sheets load. Fixed heights
 * on the surrounding skeleton containers prevent layout jumps when real
 * content replaces the shimmer.
 */
export function SkeletonBlock({
  width,
  height,
  radius = 8,
  style,
}: {
  width?: number | `${number}%`;
  height: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const pulse = useRef(new Animated.Value(0.38)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.85,
          duration: 720,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.38,
          duration: 720,
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [pulse]);

  const baseStyle = useMemo(
    () => ({
      width: width ?? '100%',
      height,
      borderRadius: radius,
      backgroundColor: colors.primarySoft,
      opacity: pulse,
    }),
    [colors.primarySoft, height, pulse, radius, width],
  );

  return <Animated.View style={[baseStyle, style]} />;
}

export function SkeletonCard({
  height,
  style,
  children,
}: {
  height: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        {
          height,
          backgroundColor: colors.card,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: colors.border,
          padding: 13,
          gap: 8,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export const skeletonStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  flex: {
    flex: 1,
    gap: 7,
  },
});
