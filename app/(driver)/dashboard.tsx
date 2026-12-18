import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { DriverOnlinePanel } from '@/components/DriverOnlinePanel';
import { DriverRequestPopup } from '@/components/DriverRequestPopup';
import { DriverScoreBadge } from '@/components/DriverScoreBadge';
import { RealtimeDebugLine } from '@/components/RealtimeDebugLine';
import { ScenicHero } from '@/components/ScenicBackdrop';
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
    devLog('[driver-dashboard] hidden rides save failed', error);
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
  const latestCoordsRef = useRef<Coordinates | null>(null);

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
            devLog('[driver-dashboard] ride_hides insert failed', error.message);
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
        devLog('[driver-dashboard] ride_hides load failed', hidesError.message);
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
      latestCoordsRef.current = coords;
      setDriverCoords(coords);
      try { await setDriverLive(user.id, coords, true); }
      catch (error) { if (active) { setOnline(false); Alert.alert('Location update failed', error instanceof Error ? error.message : 'Could not share your location.'); } }
    }).then(value => { if (active) subscription = value; else value.remove(); })
      .catch(error => { if (active) { setOnline(false); Alert.alert('Location unavailable', error instanceof Error ? error.message : 'Location permission is required.'); } });
    // Heartbeat: keep the drivers_live row fresh every 5 seconds so the
    // customer's map always sees an up-to-date driver marker.
    const heartbeat = setInterval(() => {
      if (!active || !latestCoordsRef.current) return;
      void setDriverLive(user.id, latestCoordsRef.current, true)
        .catch(error => devLog('[driver-dashboard] drivers_live heartbeat failed', error instanceof Error ? error.message : error));
    }, FALLBACK_POLL_MS);
    return () => { active = false; clearInterval(heartbeat); subscription?.remove(); };
  }, [online, user]);

  async function toggleOnline() {
    if (!user || busy) return;
    setBusy(true);
    try {
      if (!online) {
        const coords = await getCurrentLocation();
        latestCoordsRef.current = coords;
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
    const { error } = await releaseRide(ride.id);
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
  return <View style={styles.root}>
    <ScenicHero
      style={{
        paddingTop: insets.top + 10,
        paddingBottom: 14,
        paddingHorizontal: 16,
      }}
    >
      <View style={styles.heroRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.heroKicker}>DERA RIDE · DRIVER</Text>
          <Text style={styles.heroTitle}>Driver dashboard</Text>
        </View>
        <View style={styles.heroLinks}>
          <Pressable
            onPress={() => router.push('/(driver)/earnings')}
            accessibilityRole="button"
            accessibilityLabel="Earnings"
            style={styles.heroLinkBtn}
          >
            <Ionicons name="wallet-outline" size={14} color="#ccfbf1" />
            <Text style={styles.heroLinkText}>Earnings</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/(driver)/profile')}
            accessibilityRole="button"
            accessibilityLabel="Profile"
            style={styles.heroLinkBtn}
          >
            <Ionicons name="person-outline" size={14} color="#ccfbf1" />
            <Text style={styles.heroLinkText}>Profile</Text>
          </Pressable>
        </View>
      </View>
    </ScenicHero>
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.statusCard}>
        <View style={styles.statusHeaderRow}>
          <View style={[styles.statusChip, online ? styles.statusChipOnline : styles.statusChipOffline]}>
            <View style={[styles.statusChipDot, { backgroundColor: online ? '#5eead4' : '#94a3b8' }]} />
            <Text style={[styles.statusChipText, { color: online ? '#0f766e' : '#475569' }]}>
              {online ? 'ONLINE' : 'OFFLINE'}
            </Text>
          </View>
          {busy ? <ActivityIndicator size="small" color="#1f8a70" /> : null}
        </View>
        <Text style={styles.statusTitle}>
          {online ? 'Sharing location every 5 seconds' : 'You are offline'}
        </Text>
        <Text style={styles.statusSubtitle}>
          {online
            ? 'Online · sharing location every 5 seconds'
            : 'Offline · location is not shared'}
        </Text>
        <Pressable
          disabled={busy || loading}
          onPress={toggleOnline}
          accessibilityRole="button"
          accessibilityLabel={online ? 'Go Offline' : 'Go Online'}
          style={({ pressed }) => [
            styles.toggleWrap,
            pressed && !busy && !loading && styles.pressed,
            (busy || loading) && styles.disabled,
          ]}
        >
          <LinearGradient
            colors={online ? ['#fb8c6b', '#e76f51', '#c2410c'] : ['#2dd4bf', '#1f8a70', '#0f766e']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.toggleBtn}
          >
            <Ionicons name={online ? 'power-outline' : 'flash-outline'} size={17} color="#ffffff" />
            <Text style={styles.toggleText}>
              {busy ? 'Updating…' : online ? 'Go Offline' : 'Go Online'}
            </Text>
          </LinearGradient>
        </Pressable>
      </View>
      <RealtimeDebugLine
        label="requests"
        status={realtimeStatus}
        lastEventAt={lastEventAt}
        lastEventType={lastEventType}
      />
      <DriverScoreBadge driverId={user.id} />
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Incoming ride requests</Text>
        <View style={styles.countChip}>
          <Text style={styles.countChipText}>{rides.length}</Text>
        </View>
      </View>
      {loading ? <ActivityIndicator color="#1f8a70" /> : rides.length === 0 ? <Text style={styles.emptyText}>No pending requests right now.</Text> : rides.map(ride => {
        return <View key={ride.id} style={styles.requestCard}>
          <View style={styles.requestTopRow}>
            <View style={styles.routeDotPickup} />
            <Text style={styles.requestPlace}>
              Pickup: {placeText(ride.pickup_city, ride.pickup_address) || 'Not provided'}
            </Text>
          </View>
          <View style={styles.requestTopRow}>
            <View style={styles.routeDotDrop} />
            <Text style={styles.requestPlaceMuted}>
              Drop: {placeText(ride.drop_city, ride.drop_address) || 'Not provided'}
            </Text>
          </View>
          <View style={styles.requestMetaRow}>
            <View style={styles.metaChip}>
              <Ionicons name="chatbubble-ellipses-outline" size={12} color="#0f766e" />
              <Text style={styles.metaChipText}>
                {ride.distance_km !== null && ride.distance_km !== undefined ? `${Number(ride.distance_km).toFixed(1)} km · ` : ''}
                Fare: Negotiable in chat
              </Text>
            </View>
          </View>
          <Pressable onPress={() => setIncoming(ride)} accessibilityRole="button" accessibilityLabel="View request" style={styles.viewRequestBtn}>
            <Text style={styles.viewRequestText}>View request</Text>
          </Pressable>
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
        <LinearGradient
          pointerEvents="none"
          colors={['#0b1324', '#0f2b2a', '#0f172a']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.bubbleGradient}
        >
          <View
            style={[
              styles.bubbleDot,
              {
                backgroundColor: activeRide ? '#f59e0b' : rides.length > 0 ? '#2dd4bf' : '#94a3b8',
                shadowColor: activeRide ? '#f59e0b' : '#2dd4bf',
              },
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
          <View style={styles.bubbleChevron}>
            <Ionicons name="chevron-up" size={17} color="#5eead4" />
          </View>
        </LinearGradient>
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
  root: {
    flex: 1,
    backgroundColor: '#f1f7f5',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 130,
    gap: 14,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroKicker: {
    color: '#99f6e4',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  heroTitle: {
    color: '#ffffff',
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: -0.5,
    marginTop: 2,
  },
  heroLinks: {
    flexDirection: 'row',
    gap: 6,
  },
  heroLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(94, 234, 212, 0.42)',
    borderRadius: 14,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  heroLinkText: {
    color: '#f0fdfa',
    fontWeight: '800',
    fontSize: 11.5,
  },
  statusCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(31, 138, 112, 0.14)',
    padding: 15,
    gap: 8,
    shadowColor: '#0f172a',
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  statusHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
  },
  statusChipOnline: {
    backgroundColor: '#ccfbf1',
    borderColor: 'rgba(45, 212, 191, 0.6)',
  },
  statusChipOffline: {
    backgroundColor: '#f1f5f9',
    borderColor: '#cbd5e1',
  },
  statusChipDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusChipText: {
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  statusTitle: {
    color: '#0f172a',
    fontSize: 17,
    fontWeight: '800',
  },
  statusSubtitle: {
    color: '#64748b',
    fontSize: 12.5,
    lineHeight: 17,
  },
  toggleWrap: {
    marginTop: 4,
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#1f8a70',
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 5,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    paddingHorizontal: 16,
  },
  toggleText: {
    color: '#ffffff',
    textAlign: 'center',
    fontWeight: '800',
    fontSize: 15,
  },
  pressed: {
    transform: [{ scale: 0.985 }],
    opacity: 0.92,
  },
  disabled: {
    opacity: 0.7,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#0f172a',
  },
  countChip: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ccfbf1',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(31, 138, 112, 0.35)',
  },
  countChipText: {
    color: '#0f766e',
    fontSize: 12,
    fontWeight: '800',
  },
  emptyText: {
    color: '#64748b',
    fontSize: 13.5,
  },
  requestCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(31, 138, 112, 0.13)',
    gap: 8,
    shadowColor: '#0f172a',
    shadowOpacity: 0.07,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  requestTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  routeDotPickup: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 4,
    backgroundColor: '#1f8a70',
  },
  routeDotDrop: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 4,
    backgroundColor: '#264653',
  },
  requestPlace: {
    flex: 1,
    fontWeight: '700',
    color: '#0f172a',
    fontSize: 13.5,
    lineHeight: 18,
  },
  requestPlaceMuted: {
    flex: 1,
    fontWeight: '600',
    color: '#334155',
    fontSize: 13.5,
    lineHeight: 18,
  },
  requestMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#f0fdfa',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(31, 138, 112, 0.22)',
  },
  metaChipText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '600',
  },
  viewRequestBtn: {
    backgroundColor: '#1f8a70',
    paddingVertical: 11,
    borderRadius: 13,
  },
  viewRequestText: {
    color: '#ffffff',
    textAlign: 'center',
    fontWeight: '800',
    fontSize: 13.5,
  },
  bubble: {
    position: 'absolute',
    left: 14,
    right: 14,
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.42)',
    backgroundColor: '#0f172a',
    elevation: 12,
    shadowColor: '#0f766e',
    shadowOpacity: 0.5,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  bubbleGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  bubbleDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    shadowOpacity: 0.9,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  bubbleTitle: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800',
  },
  bubbleSubtitle: {
    color: '#bfe8df',
    fontSize: 11.5,
    marginTop: 1,
  },
  bubbleChevron: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(94, 234, 212, 0.14)',
  },
});
