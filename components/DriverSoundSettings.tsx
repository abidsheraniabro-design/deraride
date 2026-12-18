import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useSoundStore } from '@/store/soundStore';

/**
 * Driver Profile sound preference. ON by default; controls the repeating
 * new-request chime + vibration alert while the driver is online.
 */
export function DriverSoundSettings() {
  const enabled = useSoundStore(s => s.rideRequestSound);
  const setEnabled = useSoundStore(s => s.setRideRequestSound);

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={styles.iconWrap}>
          <Ionicons name="volume-high-outline" size={20} color="#1f8a70" />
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
          trackColor={{ false: '#cbd5e1', true: '#5eead4' }}
          thumbColor={enabled ? '#1f8a70' : '#f8fafc'}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#e2e8f0',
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
    backgroundColor: '#e2f2ee',
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    color: '#0f172a',
    fontSize: 15.5,
    fontWeight: '800',
  },
  hint: {
    color: '#64748b',
    fontSize: 12,
    lineHeight: 17,
  },
});
