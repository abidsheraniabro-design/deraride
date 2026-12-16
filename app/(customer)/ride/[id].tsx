import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { MapView } from '@/components/MapView';
import { StarRating } from '@/components/StarRating';
import { placeText } from '@/lib/contact';
import { supabase } from '@/lib/supabase';
import { rideChannel } from '@/lib/realtime';
import type { Ride } from '@/store/rideStore';
import { useAuthStore } from '@/store/authStore';

export default function CustomerRide() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore(s => s.session?.user);
  const [ride, setRide] = useState<Ride>();
  const [driver, setDriver] = useState<{ latitude: number; longitude: number }>();
  const [stars, setStars] = useState(0);
  const [rated, setRated] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!id) return;
    let mounted = true;
    void supabase
      .from('rides')
      .select('*')
      .eq('id', id)
      .single()
      .then(({ data }) => {
        if (mounted) setRide((data as Ride) ?? undefined);
      });
    const db = supabase
      .channel(`ride-db-${id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${id}` },
        p => {
          if (mounted) setRide(p.new as Ride);
        },
      )
      .subscribe();
    const live = rideChannel(id)
      .on('broadcast', { event: 'location' }, ({ payload }) => {
        if (mounted) setDriver({ latitude: payload.lat, longitude: payload.lng });
      })
      .subscribe();
    return () => {
      mounted = false;
      void supabase.removeChannel(db);
      void supabase.removeChannel(live);
    };
  }, [id]);

  async function rate() {
    if (!user || !ride?.driver_id || !stars) return;
    const { error } = await supabase
      .from('ratings')
      .insert({ ride_id: id, rater_id: user.id, ratee_id: ride.driver_id, stars });
    if (error) Alert.alert('Rating failed', error.message);
    else setRated(true);
  }

  async function cancelPending() {
    if (!ride || cancelling) return;
    setCancelling(true);
    const { error } = await supabase
      .from('rides')
      .update({ status: 'cancelled' })
      .eq('id', ride.id)
      .eq('status', 'pending');
    setCancelling(false);
    if (error) {
      Alert.alert('Could not cancel ride', error.message);
      return;
    }
    setRide(prev => (prev ? { ...prev, status: 'cancelled' } : prev));
  }

  if (!ride) return <Text style={{ padding: 20 }}>Loading ride…</Text>;

  const dropCoords =
    ride.drop_lat !== null && ride.drop_lng !== null
      ? { latitude: ride.drop_lat, longitude: ride.drop_lng }
      : undefined;
  const negotiable = Boolean(ride.fare_negotiable || ride.fare === null || !dropCoords);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: '60%' }}>
        <MapView
          center={{ latitude: ride.pickup_lat, longitude: ride.pickup_lng }}
          drop={dropCoords}
          driver={driver}
        />
      </View>
      <View style={{ padding: 18, gap: 8 }}>
        <Text style={{ fontSize: 24, fontWeight: '800' }}>{ride.status.replace('_', ' ')}</Text>
        <Text>
          Pickup: {placeText(ride.pickup_city, ride.pickup_address) || 'Not provided'}
        </Text>
        <Text>
          Drop: {placeText(ride.drop_city, ride.drop_address) || 'Not provided'}
        </Text>
        <Text style={{ fontWeight: '700' }}>
          {negotiable
            ? 'Fare: Negotiable in chat'
            : `Fare: PKR ${Number(ride.fare).toFixed(0)}${
                ride.distance_km !== null ? ` · ${Number(ride.distance_km).toFixed(1)} km` : ''
              }`}
        </Text>
        <Text>
          {ride.status === 'pending'
            ? 'Finding a nearby driver…'
            : ride.status === 'completed'
              ? 'Ride completed. Thanks for riding with Dera Ride.'
              : ride.status === 'cancelled'
                ? 'This ride was cancelled.'
                : 'Your driver is on the way.'}
        </Text>
        <Pressable
          onPress={() => router.push(`/(customer)/ride/${id}/chat`)}
          style={{ padding: 14, backgroundColor: '#1f8a70', borderRadius: 9 }}
        >
          <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>Open chat</Text>
        </Pressable>
        {ride.status === 'pending' && (
          <Pressable
            disabled={cancelling}
            onPress={() => void cancelPending()}
            style={{ padding: 13, backgroundColor: '#fee2e2', borderRadius: 9, opacity: cancelling ? 0.6 : 1 }}
          >
            <Text style={{ textAlign: 'center', color: '#b91c1c', fontWeight: '700' }}>
              {cancelling ? 'Cancelling…' : 'Cancel ride'}
            </Text>
          </Pressable>
        )}
        {ride.status === 'completed' && !rated && (
          <>
            <Text>Rate your driver</Text>
            <StarRating value={stars} onChange={setStars} />
            <Pressable onPress={rate} style={{ padding: 12, backgroundColor: '#f4a261', borderRadius: 9 }}>
              <Text style={{ textAlign: 'center' }}>Submit rating</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}
