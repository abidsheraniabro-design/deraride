import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useAuthStore } from '@/store/authStore';
import { supabase } from '@/lib/supabase';
import type { Ride } from '@/store/rideStore';

function fareValue(ride: Ride) {
  const agreed =
    ride.agreed_fare !== null && ride.agreed_fare !== undefined
      ? Number(ride.agreed_fare)
      : null;
  if (agreed !== null && Number.isFinite(agreed)) return agreed;
  const fare = ride.fare !== null && ride.fare !== undefined ? Number(ride.fare) : null;
  return fare !== null && Number.isFinite(fare) ? fare : null;
}

export default function Earnings() {
  const user = useAuthStore(s => s.session?.user);
  const [rides, setRides] = useState<Ride[]>([]);
  useEffect(() => {
    if (!user) return;
    void supabase
      .from('rides')
      .select('*')
      .eq('driver_id', user.id)
      .eq('status', 'completed')
      .order('completed_at', { ascending: false })
      .then(({ data }) => setRides((data || []) as Ride[]));
  }, [user]);
  const total = rides.reduce((sum, ride) => sum + (fareValue(ride) ?? 0), 0);

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Earnings</Text>
      <Text style={styles.total}>PKR {total.toFixed(0)}</Text>
      <Text style={styles.hint}>
        Only agreed fares recorded in the app are counted. Chat-negotiated trips without a saved
        agreed fare show as “Not recorded”.
      </Text>
      <FlatList
        data={rides}
        keyExtractor={ride => ride.id}
        renderItem={({ item }) => {
          const fare = fareValue(item);
          return (
            <View style={styles.row}>
              <Text style={styles.rowTitle}>
                {fare !== null ? `PKR ${fare.toFixed(0)}` : 'Not recorded'}
              </Text>
              <Text style={styles.rowSub}>{item.drop_address || 'Drop-off'}</Text>
            </View>
          );
        }}
        ListEmptyComponent={<Text style={styles.hint}>No completed rides yet.</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 18, backgroundColor: '#f8fafc' },
  title: { fontSize: 28, fontWeight: '800', color: '#0f172a' },
  total: { fontSize: 22, marginVertical: 12, color: '#1f8a70', fontWeight: '800' },
  hint: { color: '#64748b', fontSize: 12, lineHeight: 17, marginBottom: 10 },
  row: {
    padding: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e2e8f0',
    gap: 2,
  },
  rowTitle: { color: '#0f172a', fontWeight: '700' },
  rowSub: { color: '#475569', fontSize: 12.5 },
});
