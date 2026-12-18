import { StyleSheet, Switch, Text, View } from 'react-native';
import { useDebugStore } from '@/store/debugStore';

/**
 * Profile toggle for diagnostic overlays. In release builds the RT[...] strip
 * stays hidden unless this is explicitly switched on.
 */
export function RealtimeDebugSettings() {
  const enabled = useDebugStore(s => s.realtimeDiagnostics);
  const setEnabled = useDebugStore(s => s.setRealtimeDiagnostics);

  return (
    <View style={styles.card}>
      <View style={styles.textCol}>
        <Text style={styles.title}>Realtime diagnostics</Text>
        <Text style={styles.hint}>
          Show the RT[...] channel status strip on ride, chat and dashboard screens while testing.
          Keep this off for normal use.
        </Text>
      </View>
      <Switch
        value={enabled}
        onValueChange={value => void setEnabled(value)}
        accessibilityRole="switch"
        accessibilityLabel="Show Realtime diagnostics"
        accessibilityState={{ checked: enabled }}
        trackColor={{ false: '#cbd5e1', true: '#1f8a70' }}
        thumbColor="#ffffff"
      />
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  textCol: {
    flex: 1,
    gap: 4,
  },
  title: {
    color: '#0f172a',
    fontSize: 15,
    fontWeight: '800',
  },
  hint: {
    color: '#64748b',
    fontSize: 12,
    lineHeight: 17,
  },
});
