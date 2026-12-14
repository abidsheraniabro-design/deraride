import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { createRideLocationBroadcaster, setDriverLive } from '@/lib/realtime';
import { watchLocation } from '@/lib/location';
import { useAuthStore } from '@/store/authStore';

export default function DriverRide() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore(s => s.session?.user);
  const [status, setStatus] = useState('accepted');

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let subscription: { remove: () => void } | undefined;
    let broadcaster: { send: (payload: { lat: number; lng: number; heading?: number | null }) => Promise<void>; close: () => void } | undefined;
    void (async () => {
      try {
        broadcaster = await createRideLocationBroadcaster(id);
        if (cancelled) { broadcaster.close(); return; }
        const watched = await watchLocation(async location => {
          if (cancelled) return;
          try {
            await setDriverLive(user.id, location, true);
            await broadcaster?.send({ lat: location.latitude, lng: location.longitude, heading: location.heading });
          } catch (error) {
            if (!cancelled) Alert.alert('Location update failed', error instanceof Error ? error.message : 'Realtime location unavailable.');
          }
        });
        if (cancelled) watched.remove();
        else subscription = watched;
      } catch (error) {
        if (!cancelled) Alert.alert('Location unavailable', error instanceof Error ? error.message : 'Realtime location unavailable.');
      }
    })();
    return () => {
      cancelled = true;
      subscription?.remove();
      broadcaster?.close();
    };
  }, [id, user]);

  async function advance() {
    if (!user) return;
    const next = status === 'accepted' ? 'arrived' : status === 'arrived' ? 'in_progress' : 'completed';
    const { error } = await supabase.from('rides')
      .update({ status: next, ...(next === 'completed' ? { completed_at: new Date().toISOString() } : {}) })
      .eq('id', id).eq('driver_id', user.id);
    if (error) Alert.alert('Could not update ride', error.message);
    else setStatus(next);
  }

  if (!user) return <View style={{ flex: 1, padding: 20, justifyContent: 'center' }}><Text>Please sign in again.</Text></View>;

  return <View style={{ flex: 1, padding: 20, gap: 18 }}>
    <Text style={{ fontSize: 30, fontWeight: '800' }}>Active ride</Text>
    <Text style={{ fontSize: 20 }}>Status: {status.replace('_', ' ')}</Text>
    <Pressable onPress={() => router.push(`/(driver)/ride/${id}/chat`)} style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 10 }}>
      <Text style={{ textAlign: 'center' }}>Open chat</Text>
    </Pressable>
    <Pressable onPress={advance} style={{ padding: 16, backgroundColor: '#1f8a70', borderRadius: 10 }}>
      <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>{status === 'accepted' ? 'Mark arrived' : status === 'arrived' ? 'Start ride' : 'Complete ride'}</Text>
    </Pressable>
  </View>;
}
