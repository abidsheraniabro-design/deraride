import { useMemo } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
import { useSoundStore } from '@/store/soundStore';

/**
 * Driver Profile sound preference. ON by default; controls the repeating
 * new-request chime + vibration alert while the driver is online.
 */
export function DriverSoundSettings() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const enabled = useSoundStore(s => s.rideRequestSound);
  const setEnabled = useSoundStore(s => s.setRideRequestSound);

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={styles.iconWrap}>
          <Ionicons name="volume-high-outline" size={20} color={colors.primary} />
        </View>
        <View style={styles.textWrap}>
          <Text style={styles.title}>Ride request sound</Text>
          <Text style={styles.hint}>
            Chime and vibrate for new ride requests while online. Repeats until you accept,
            chat, or hide/skip.
          </Text>
        </View>
        <Switch
          value={enabled}
          onValueChange={value => void setEnabled(value)}
          accessibilityRole="switch"
          accessibilityLabel="Ride request sound"
          accessibilityState={{ checked: enabled }}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor={enabled ? colors.onPrimary : colors.surface}
        />
      </View>
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    card: {
      backgroundColor: c.card,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      padding: 16,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    textWrap: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    title: {
      color: c.text,
      fontSize: 15.5,
      fontWeight: '800',
    },
    hint: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
    },
  });
