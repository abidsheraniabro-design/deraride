import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { DriverRequestPopup } from '@/components/DriverRequestPopup';
import { DriverScoreBadge } from '@/components/DriverScoreBadge';
import { placeText } from '@/lib/contact';
import { supabase } from '@/lib/supabase';
import { getCurrentLocation, watchLocation, type Coordinates } from '@/lib/location';
import { setDriverLive } from '@/lib/realtime';
import { useAuthStore } from '@/store/authStore';
import type { Ride } from '@/store/rideStore';

const HIDE_STORAGE_PREFIX = '@deraride/hidden-rides/';
const MAX_STORED_HIDES = 200;

function rideTime(ride: Ride) {
  const value = new Date(ride.created_at).getTime();
  return Number.isFinite(value) ? value : 0;
}

/** Keep only the newest pending ride per customer, newest customers first. */
function latestPerCustomer(list: Ride[]): Ride[] {
  const newest = new Map<string, Ride>();
  for (const ride of list) {
    const existing = newest.get(ride.customer_id);
    if (!existing || rideTime(ride) >= rideTime(existing)) newest.set(ride.customer_id, ride);
  }
  return [...newest.values()].sort((a, b) => rideTime(b) - rideTime(a));
}

async function loadStoredHiddenIds(userId: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(`${HIDE_STORAGE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

async function saveStoredHiddenIds(userId: string, ids: Set<string>) {
  try {
    const list = Array.from(ids).slice(-MAX_STORED_HIDES);
    await AsyncStorage.setItem(`${HIDE_STORAGE_PREFIX}${userId}`, JSON.stringify(list));
  } catch (error) {
    console.log('[driver-dashboard] hidden rides save failed', error);
  }
}

export default function Dashboard() {
  const user = useAuthStore(s => s.session?.user);
  const [online, setOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rides, setRides] = useState<Ride[]>([]);
  const [incoming, setIncomingState] = useState<Ride | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [driverCoords, setDriverCoords] = useState<Coordinates | null>(null);
  const seenRideIds = useRef(new Set<string>());
  const incomingRef = useRef<Ride | null>(null);
  const latestByCustomer = useRef(new Map<string, Ride>());
  const realtimeSeq = useRef(0);
  // Ride IDs this driver hid/skipped: stored locally in AsyncStorage and in the
  // ride_hides table so the same request never pops up again for this driver.
  const hiddenRef = useRef<Set<string>>(new Set());

  const setIncoming = useCallback((ride: Ride | null) => {
    incomingRef.current = ride;
    setIncomingState(ride);
  }, []);

  const applyPendingRide = useCallback(
    (ride: Ride, showPopup: boolean) => {
      if (hiddenRef.current.has(ride.id)) return;
      if (ride.status !== 'pending' || ride.driver_id) return;
      realtimeSeq.current += 1;
      const existing = latestByCustomer.current.get(ride.customer_id);
      if (existing && existing.id !== ride.id && rideTime(existing) > rideTime(ride)) {
        return; // stale event for an older pending ride of this customer
      }
      latestByCustomer.current.set(ride.customer_id, ride);
      setRides(current => {
        const rest = current.filter(
          item => item.id !== ride.id && item.customer_id !== ride.customer_id,
        );
        return [ride, ...rest].sort((a, b) => rideTime(b) - rideTime(a));
      });

      const shown = incomingRef.current;
      if (shown?.id === ride.id) {
        setIncoming(ride);
        return;
      }
      if (shown && shown.customer_id === ride.customer_id) {
        // The popup's ride was replaced by a newer pending ride for the same customer.
        if (rideTime(ride) >= rideTime(shown)) {
          seenRideIds.current.add(ride.id);
          setIncoming(ride);
        } else {
          setIncoming(null);
        }
        return;
      }
      if (showPopup && !seenRideIds.current.has(ride.id)) {
        seenRideIds.current.add(ride.id);
        setIncoming(ride);
      }
    },
    [setIncoming],
  );

  const removePendingRide = useCallback(
    (rideId: string) => {
      realtimeSeq.current += 1;
      for (const [customerId, ride] of latestByCustomer.current) {
        if (ride.id === rideId) latestByCustomer.current.delete(customerId);
      }
      setRides(current => current.filter(item => item.id !== rideId));
      if (incomingRef.current?.id === rideId) setIncoming(null);
    },
    [setIncoming],
  );

  /** Hide/skip one request for this driver only; the ride stays pending for others. */
  const hideRide = useCallback(
    (ride: Ride) => {
      if (!user) return;
      hiddenRef.current.add(ride.id);
      void saveStoredHiddenIds(user.id, hiddenRef.current);
      void supabase
        .from('ride_hides')
        .insert({ driver_id: user.id, ride_id: ride.id })
        .then(({ error }) => {
          if (error && error.code !== '23505') {
            console.log('[driver-dashboard] ride_hides insert failed', error.message);
          }
        });
      removePendingRide(ride.id);
    },
    [removePendingRide, user],
  );

  useEffect(() => {
    if (!user) return;
    let mounted = true;
    const channel = supabase
      .channel(`driver-pending-${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'rides', filter: 'status=eq.pending' },
        payload => {
          if (!mounted) return;
          const ride = payload.new as Ride;
          if (ride.status === 'pending') applyPendingRide(ride, true);
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'rides' },
        payload => {
          if (!mounted) return;
          const ride = payload.new as Ride;
          if (ride.status === 'pending') {
            applyPendingRide(ride, false);
          } else {
            // Accepted, cancelled or otherwise closed: dismiss the popup
            // immediately if it is the ride currently being shown.
            removePendingRide(ride.id);
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'rides' },
        payload => {
          if (!mounted) return;
          const oldRide = payload.old as Partial<Ride>;
          if (oldRide?.id) removePendingRide(oldRide.id);
        },
      )
      .subscribe();

    void (async () => {
      const [
        { data: profile, error: profileError },
        { data: pending, error: ridesError },
        storedHidden,
        { data: hideRows, error: hidesError },
      ] = await Promise.all([
        supabase.from('driver_profiles').select('is_online').eq('user_id', user.id).maybeSingle(),
        supabase
          .from('rides')
          .select('*')
          .eq('status', 'pending')
          .is('driver_id', null)
          .order('created_at', { ascending: false }),
        loadStoredHiddenIds(user.id),
        supabase.from('ride_hides').select('ride_id').eq('driver_id', user.id),
      ]);
      if (!mounted) return;
      if (profileError) Alert.alert('Driver profile unavailable', profileError.message);
      if (hidesError) {
        // Table may not exist until migration 0006 is applied; local hides still work.
        console.log('[driver-dashboard] ride_hides load failed', hidesError.message);
      }
      setOnline(Boolean(profile?.is_online));
      if (ridesError) Alert.alert('Requests unavailable', ridesError.message);
      const mergedHidden = new Set<string>(storedHidden);
      for (const row of (hideRows || []) as Array<{ ride_id?: string }>) {
        if (row.ride_id) mergedHidden.add(row.ride_id);
      }
      hiddenRef.current = mergedHidden;
      if (mergedHidden.size) void saveStoredHiddenIds(user.id, mergedHidden);
      const visible = ((pending || []) as Ride[]).filter(ride => !mergedHidden.has(ride.id));
      const latest = latestPerCustomer(visible);
      latestByCustomer.current = new Map(latest.map(ride => [ride.customer_id, ride]));
      setRides(latest);
      setLoading(false);
    })();

    // RLS hides cancelled pending rides from other users, so realtime UPDATE
    // events may not be delivered when a customer cancels. Polling reconciles
    // the list and dismisses a cancelled popup even without the event.
    const poll = setInterval(() => {
      const seqAtStart = realtimeSeq.current;
      void supabase
        .from('rides')
        .select('*')
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .then(({ data, error }) => {
          if (!mounted || error || seqAtStart !== realtimeSeq.current) return;
          const visible = ((data || []) as Ride[]).filter(
            ride => !hiddenRef.current.has(ride.id),
          );
          const fresh = latestPerCustomer(visible);
          latestByCustomer.current = new Map(fresh.map(ride => [ride.customer_id, ride]));
          setRides(fresh);
          const shown = incomingRef.current;
          if (shown && !fresh.some(ride => ride.id === shown.id)) setIncoming(null);
        });
    }, 4000);

    return () => {
      mounted = false;
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [user, applyPendingRide, removePendingRide, setIncoming]);

  useEffect(() => {
    if (!user || !online) return;
    let active = true;
    let subscription: { remove: () => void } | undefined;
    void watchLocation(async coords => {
      if (!active) return;
      setDriverCoords(coords);
      try { await setDriverLive(user.id, coords, true); }
      catch (error) { if (active) { setOnline(false); Alert.alert('Location update failed', error instanceof Error ? error.message : 'Could not share your location.'); } }
    }).then(value => { if (active) subscription = value; else value.remove(); })
      .catch(error => { if (active) { setOnline(false); Alert.alert('Location unavailable', error instanceof Error ? error.message : 'Location permission is required.'); } });
    return () => { active = false; subscription?.remove(); };
  }, [online, user]);

  async function toggleOnline() {
    if (!user || busy) return;
    setBusy(true);
    try {
      if (!online) {
        const coords = await getCurrentLocation();
        setDriverCoords(coords);
        const { data, error } = await supabase.from('driver_profiles').update({ is_online: true }).eq('user_id', user.id).select('user_id').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('Complete driver onboarding before going online.');
        await setDriverLive(user.id, coords, true);
        setOnline(true);
      } else {
        const { error } = await supabase.from('driver_profiles').update({ is_online: false }).eq('user_id', user.id);
        if (error) throw error;
        await setDriverLive(user.id, { latitude: 0, longitude: 0 }, false);
        setOnline(false);
      }
    } catch (error) {
      Alert.alert('Could not change status', error instanceof Error ? error.message : 'Check location permission and driver setup.');
    } finally { setBusy(false); }
  }

  async function acceptRide(ride: Ride) {
    if (!user || accepting) return;
    setAccepting(true);
    const { data, error } = await supabase.from('rides')
      .update({ driver_id: user.id, status: 'accepted', accepted_at: new Date().toISOString() })
      .eq('id', ride.id).eq('status', 'pending').is('driver_id', null).select('id').maybeSingle();
    setAccepting(false);
    if (error) { Alert.alert('Could not accept ride', error.message); return; }
    setIncoming(null);
    removePendingRide(ride.id);
    if (!data) {
      Alert.alert('Request no longer available', 'Another driver may have accepted it.');
      return;
    }
    router.push(`/(driver)/ride/${ride.id}`);
  }

  function chatRide(ride: Ride) {
    setIncoming(null);
    router.push(`/(driver)/ride/${ride.id}/chat`);
  }

  if (!user) return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}><Text>Please sign in again.</Text></View>;
  return <View style={{ flex: 1, backgroundColor: '#f8fafc' }}>
    <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 28, fontWeight: '800' }}>Driver dashboard</Text>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Pressable onPress={() => router.push('/(driver)/earnings')}><Text style={{ color: '#1f8a70', fontWeight: '700' }}>Earnings</Text></Pressable>
          <Pressable onPress={() => router.push('/(driver)/profile')}><Text style={{ color: '#1f8a70', fontWeight: '700' }}>Profile</Text></Pressable>
        </View>
      </View>
      <Pressable disabled={busy || loading} onPress={toggleOnline} style={{ padding: 16, borderRadius: 12, backgroundColor: online ? '#e76f51' : '#1f8a70', opacity: busy || loading ? .7 : 1 }}>
        <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>{busy ? 'Updating…' : online ? 'Go Offline' : 'Go Online'}</Text>
      </Pressable>
      <Text style={{ color: online ? '#1f8a70' : '#64748b' }}>{online ? 'Online · sharing location every 5 seconds' : 'Offline · location is not shared'}</Text>
      <DriverScoreBadge driverId={user.id} />
      <Text style={{ fontSize: 20, fontWeight: '700' }}>Incoming ride requests</Text>
      {loading ? <ActivityIndicator /> : rides.length === 0 ? <Text style={{ color: '#64748b' }}>No pending requests right now.</Text> : rides.map(ride => {
        return <View key={ride.id} style={{ backgroundColor: 'white', padding: 14, borderRadius: 12, gap: 7 }}>
          <Text style={{ fontWeight: '700' }}>
            Pickup: {placeText(ride.pickup_city, ride.pickup_address) || 'Not provided'}
          </Text>
          <Text style={{ fontWeight: '600' }}>
            Drop: {placeText(ride.drop_city, ride.drop_address) || 'Not provided'}
          </Text>
          <Text style={{ color: '#475569' }}>
            {ride.distance_km !== null && ride.distance_km !== undefined ? `${Number(ride.distance_km).toFixed(1)} km · ` : ''}
            Fare: Negotiable in chat
          </Text>
          <Pressable onPress={() => setIncoming(ride)} style={{ backgroundColor: '#1f8a70', padding: 11, borderRadius: 8 }}><Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>View request</Text></Pressable>
        </View>;
      })}
    </ScrollView>

    <DriverRequestPopup
      ride={incoming}
      driverCoords={driverCoords}
      online={online}
      accepting={accepting}
      onAccept={ride => void acceptRide(ride)}
      onChat={chatRide}
      onHide={hideRide}
      onDismiss={() => setIncoming(null)}
    />
  </View>;
}
