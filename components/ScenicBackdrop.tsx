import type { ReactNode } from 'react';
import { ImageBackground, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

const HILLS = require('../assets/images/hills-bg.jpg');

/** Full-screen scenic mountain-valley backdrop with a readable dark gradient. */
export function ScenicBackdrop({
  children,
  style,
  dim = 'dark',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  dim?: 'dark' | 'soft';
}) {
  return (
    <ImageBackground source={HILLS} resizeMode="cover" style={[styles.fill, style]}>
      <LinearGradient
        colors={
          dim === 'dark'
            ? ['rgba(3,18,16,0.42)', 'rgba(3,24,21,0.66)', 'rgba(2,14,12,0.90)']
            : ['rgba(3,18,16,0.18)', 'rgba(3,24,21,0.42)', 'rgba(2,14,12,0.72)']
        }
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
  return (
    <View style={[styles.hero, style]}>
      <ImageBackground source={HILLS} resizeMode="cover" style={styles.fill}>
        <LinearGradient
          colors={['rgba(4,28,24,0.38)', 'rgba(4,34,29,0.72)', 'rgba(4,28,24,0.90)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {children}
      </ImageBackground>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    width: '100%',
  },
  hero: {
    overflow: 'hidden',
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
    backgroundColor: '#0b2f29',
  },
});
