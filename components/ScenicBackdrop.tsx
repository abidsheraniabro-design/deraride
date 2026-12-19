import type { ReactNode } from 'react';
import { ImageBackground, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '@/lib/theme';

const HILLS = require('../assets/images/hills-bg.jpg');

/** Full-screen scenic mountain-valley backdrop with a theme-aware readable gradient. */
export function ScenicBackdrop({
  children,
  style,
  dim = 'dark',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  dim?: 'dark' | 'soft';
}) {
  const { colors } = useTheme();
  const gradient =
    dim === 'dark'
      ? [...colors.heroGradient]
      : [colors.heroGradient[0].replace(/[\d.]+\)$/, '0.18)'), colors.heroGradient[1], colors.heroGradient[2]];
  return (
    <ImageBackground source={HILLS} resizeMode="cover" style={[styles.fill, style]}>
      <LinearGradient
        colors={gradient as [string, string, string]}
        locations={[0, 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </ImageBackground>
  );
}

/** Compact scenic hero used at the top of Customer Home and Driver Dashboard. */
export function ScenicHero({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.hero, { backgroundColor: colors.primary }]}>
      <ImageBackground source={HILLS} resizeMode="cover" style={styles.heroFill}>
        <LinearGradient
          colors={[...colors.heroGradient] as [string, string, string]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={style}>{children}</View>
      </ImageBackground>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    width: '100%',
  },
  heroFill: {
    width: '100%',
  },
  hero: {
    overflow: 'hidden',
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
  },
});
