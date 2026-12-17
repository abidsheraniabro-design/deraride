import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { DriverOnlinePanel } from '@/components/DriverOnlinePanel';
import { DriverRequestPopup } from '@/components/DriverRequestPopup';
import { DriverScoreBadge } from '@/components/DriverScoreBadge';
import { RealtimeDebugLine } from '@/components/RealtimeDebugLine';
import { useDriverActiveRide } from '@/hooks/useDriverActiveRide';
import { useRealtimeDebug } from '@/hooks/useRealtimeDebug';
import { placeText } from '@/lib/contact';
import { cancelRide, releaseRide } from '@/lib/rideActions';
import { supabase } from '@/lib/supabase';
import { getCurrentLocation, watchLocation, type Coordinates } from '@/lib/location';
import {
  ensureRealtimeAuth,
  logRealtimePayload,
  observeChannel,
  setDriverLive,
} from '@/lib/realtime';
import { useAuthStore } from '@/store/authStore';
import type { Ride } from '@/store/rideStore';

const HIDE_STORAGE_PREFIX = '@deraride/hidden-rides/';
const MAX_STORED_HIDES = 200;
const FALLBACK_POLL_MS = 5000;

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
  const insets = useSafeAreaInsets();
  const [online, setOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rides, setRides] = useState<Ride[]>([]);
  const [incoming, setIncomingState] = useState<Ride | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [driverCoords, setDriverCoords] = useState<Coordinates | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [updatingRide, setUpdatingRide] = useState(false);
  const [cancellingRide, setCancellingRide] = useState(false);
  const [savingFare, setSavingFare] = useState(false);
  const { ride: activeRide, setRide: setActiveRide, refresh: refreshActiveRide } =
    useDriverActiveRide(user?.id);
  const {
    status: realtimeStatus,
    setStatus: setRealtimeStatus,
    lastEventAt,
    lastEventType,
    markEvent,
  } = useRealtimeDebug();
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
    let channel: RealtimeChannel | null = null;
    const label = `driver-pending:${user.id}`;

    const loadInitial = async () => {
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
    };
    void loadInitial();

    void (async () => {
      // Resolve the AsyncStorage session and set the Realtime token BEFORE
      // creating the channel; otherwise the join has no token and RLS is
      // never evaluated for this subscriber.
      const authed = await ensureRealtimeAuth(label);
      if (!mounted) return;
      if (!authed) {
        setRealtimeStatus('CHANNEL_ERROR');
        return;
      }
      const next = supabase
        .channel(`driver-pending-${user.id}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'rides', filter: 'status=eq.pending' },
          payload => {
            if (!mounted) return;
            logRealtimePayload(label, payload);
            markEvent(payload.eventType ?? 'INSERT');
            const ride = payload.new as Ride;
            if (ride.status === 'pending') applyPendingRide(ride, true);
          },
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'rides' },
          payload => {
            if (!mounted) return;
            logRealtimePayload(label, payload);
            markEvent(payload.eventType ?? 'UPDATE');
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
            logRealtimePayload(label, payload);
            markEvent(payload.eventType ?? 'DELETE');
            const oldRide = payload.old as Partial<Ride>;
            if (oldRide?.id) removePendingRide(oldRide.id);
          },
        );
      channel = next;
      observeChannel(next, label, status => {
        if (mounted) setRealtimeStatus(status);
      });
    })();

    // RLS hides cancelled pending rides from other users, so realtime UPDATE
    // events may not be delivered when a customer cancels. A 5-second fallback
    // fetch reconciles the list and dismisses a cancelled popup even without
    // the event (and delivers new pending rides when Realtime is down).
    const poll = setInterval(() => {
      const seqAtStart = realtimeSeq.current;
      void supabase
        .from('rides')
        .select('*')
        .eq('status', 'pending')
        .is('driver_id', null)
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
    }, FALLBACK_POLL_MS);

    return () => {
      mounted = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [user, applyPendingRide, removePendingRide, setIncoming, markEvent, setRealtimeStatus]);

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
    setPanelOpen(false);
    removePendingRide(ride.id);
    if (!data) {
      Alert.alert('Request no longer available', 'Another driver may have accepted it.');
      return;
    }
    void refreshActiveRide();
    router.push(`/(driver)/ride/${ride.id}`);
  }

  function chatRide(ride: Ride) {
    setIncoming(null);
    setPanelOpen(false);
    router.push(`/(driver)/ride/${ride.id}/chat`);
  }

  async function advanceActiveRide(ride: Ride) {
    if (!user || updatingRide) return;
    const next =
      ride.status === 'accepted' ? 'arrived' : ride.status === 'arrived' ? 'in_progress' : 'completed';
    setUpdatingRide(true);
    const { data, error } = await supabase
      .from('rides')
      .update({
        status: next,
        ...(next === 'completed' ? { completed_at: new Date().toISOString() } : {}),
      })
      .eq('id', ride.id)
      .eq('driver_id', user.id)
      .select('*')
      .maybeSingle();
    setUpdatingRide(false);
    if (error) {
      Alert.alert('Could not update ride', error.message);
      return;
    }
    if (next === 'completed') {
      setActiveRide(null);
      setPanelOpen(false);
      Alert.alert('Ride completed', 'The customer can now rate you.');
      return;
    }
    if (data) setActiveRide(data as Ride);
    else void refreshActiveRide();
  }

  async function cancelActiveRide(ride: Ride) {
    if (!user || cancellingRide) return;
    setCancellingRide(true);
    const { error } = await cancelRide(ride.id, 'driver_cancelled');
    setCancellingRide(false);
    if (error) {
      Alert.alert('Could not cancel ride', error);
      return;
    }
    setActiveRide(null);
    setPanelOpen(false);
  }

  async function releaseActiveRide(ride: Ride) {
    if (!user || cancellingRide) return;
    setCancellingRide(true);
    const { error } = await releaseRide(ride.id, user.id);
    setCancellingRide(false);
    if (error) {
      Alert.alert('Could not release ride', error);
      return;
    }
    setActiveRide(null);
    Alert.alert('Ride released', 'The request is back in the pending pool for other drivers.');
  }

  async function saveActiveFare(ride: Ride, value: number) {
    if (!user || savingFare) return;
    setSavingFare(true);
    const { data, error } = await supabase
      .from('rides')
      .update({ agreed_fare: value })
      .eq('id', ride.id)
      .eq('driver_id', user.id)
      .select('*')
      .maybeSingle();
    setSavingFare(false);
    if (error) {
      Alert.alert('Could not save agreed fare', error.message);
      return;
    }
    if (data) setActiveRide(data as Ride);
    Alert.alert('Agreed fare saved', `PKR ${value.toFixed(0)} is visible to the customer.`);
  }

  const activeStatusLabel = activeRide
    ? ({ accepted: 'Heading to pickup', arrived: 'At pickup', in_progress: 'In progress' }[
        activeRide.status
      ] ?? activeRide.status.replace('_', ' '))
    : '';
  const bubbleTitle = activeRide
    ? `Active Ride · ${activeStatusLabel}`
    : rides.length > 0
      ? `Pending Requests: ${rides.length}`
      : 'Searching for requests…';
  const bubbleSubtitle = activeRide
    ? 'Tap for ride actions, fare and requests'
    : rides.length > 0
      ? 'Tap to review nearby pending requests'
      : online
        ? 'Waiting for nearby ride requests'
        : 'You are offline';

  if (!user) return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}><Text>Please sign in again.</Text></View>;
  return <View style={{ flex: 1, backgroundColor: '#f8fafc' }}>
    <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 130, gap: 14 }}>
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
      <RealtimeDebugLine
        label="requests"
        status={realtimeStatus}
        lastEventAt={lastEventAt}
        lastEventType={lastEventType}
      />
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

    {online || activeRide ? (
      <Pressable
        onPress={() => setPanelOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${bubbleTitle}. ${bubbleSubtitle}`}
        style={[styles.bubble, { bottom: Math.max(insets.bottom, 10) + 12 }]}
      >
        <View
          style={[
            styles.bubbleDot,
            { backgroundColor: activeRide ? '#f59e0b' : rides.length > 0 ? '#1f8a70' : '#94a3b8' },
          ]}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.bubbleTitle}>
            {bubbleTitle}
          </Text>
          <Text numberOfLines={1} style={styles.bubbleSubtitle}>
            {bubbleSubtitle}
          </Text>
        </View>
        <Ionicons name="chevron-up" size={18} color="#ffffff" />
      </Pressable>
    ) : null}

    <DriverOnlinePanel
      visible={panelOpen}
      online={online}
      activeRide={activeRide}
      pendingRides={rides}
      driverCoords={driverCoords}
      accepting={accepting}
      updating={updatingRide}
      cancelling={cancellingRide}
      savingFare={savingFare}
      onClose={() => setPanelOpen(false)}
      onAccept={ride => void acceptRide(ride)}
      onChat={chatRide}
      onHide={hideRide}
      onOpenRide={ride => {
        setPanelOpen(false);
        router.push(`/(driver)/ride/${ride.id}`);
      }}
      onAdvance={ride => void advanceActiveRide(ride)}
      onCancel={ride => void cancelActiveRide(ride)}
      onRelease={ride => void releaseActiveRide(ride)}
      onSaveFare={(ride, value) => void saveActiveFare(ride, value)}
    />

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

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#0f172a',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
    elevation: 10,
    shadowColor: '#0f172a',
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  bubbleDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  bubbleTitle: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '800',
  },
  bubbleSubtitle: {
    color: '#cbd5e1',
    fontSize: 11.5,
    marginTop: 1,
  },
});
