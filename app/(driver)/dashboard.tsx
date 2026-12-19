import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { BottomTabBar, useAboveTabBarOffset } from '@/components/BottomTabBar';
import { DriverOnlinePanel } from '@/components/DriverOnlinePanel';
import { DriverRequestPopup } from '@/components/DriverRequestPopup';
import { DriverScoreBadge } from '@/components/DriverScoreBadge';
import { RealtimeDebugLine } from '@/components/RealtimeDebugLine';
import { ScenicHero } from '@/components/ScenicBackdrop';
import { useDriverActiveRide } from '@/hooks/useDriverActiveRide';
import { useRealtimeDebug } from '@/hooks/useRealtimeDebug';
import { placeText } from '@/lib/contact';
import { cancelRide, releaseRide } from '@/lib/rideActions';
import { notifyRideCancelled } from '@/lib/rideSession';
import { supabase } from '@/lib/supabase';
import { getCurrentLocation, watchLocation, type Coordinates } from '@/lib/location';
import {
  ensureRealtimeAuth,
  logRealtimePayload,
  observeChannel,
  setDriverLive,
} from '@/lib/realtime';
import { playCarStartSound, startRideRequestAlert, stopRideRequestAlert } from '@/lib/soundEffects';
import { useAuthStore } from '@/store/authStore';
import { useSoundStore } from '@/store/soundStore';
import { useTheme } from '@/lib/theme';
import type { Ride } from '@/store/rideStore';

const SKIP_STORAGE_PREFIX = '@deraride/skipped-rides/';
const SKIP_SNOOZE_MS = 3 * 60 * 1000;
const PENDING_RIDE_TTL_MS = 30 * 60 * 1000;
const MAX_STORED_SNOOZES = 100;
const FALLBACK_POLL_MS = 5000;

function rideTime(ride: Ride) {
  const value = new Date(ride.created_at).getTime();
  return Number.isFinite(value) ? value : 0;
}

/** Only unassigned, still-pending, unexpired requests belong in the pool. */
function isPendingRideLive(ride: Ride) {
  if (ride.status !== 'pending' || ride.driver_id) return false;
  const created = rideTime(ride);
  if (!created) return false;
  return Date.now() - created <= PENDING_RIDE_TTL_MS;
}

function pendingCutoffIso() {
  return new Date(Date.now() - PENDING_RIDE_TTL_MS).toISOString();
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

type StoredSnooze = { id: string; until: number };

async function loadStoredSnoozes(userId: string): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const raw = await AsyncStorage.getItem(`${SKIP_STORAGE_PREFIX}${userId}`);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    const entries = Array.isArray(parsed) ? parsed : [];
    const now = Date.now();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const { id, until } = entry as Partial<StoredSnooze>;
      if (typeof id === 'string' && typeof until === 'number' && until > now) {
        map.set(id, until);
      }
    }
  } catch {
    // Unreadable snooze state: start with no skipped requests.
  }
  return map;
}

async function saveStoredSnoozes(userId: string, snoozes: Map<string, number>) {
  try {
    const now = Date.now();
    const list: StoredSnooze[] = Array.from(snoozes.entries())
      .filter(([, until]) => until > now)
      .slice(-MAX_STORED_SNOOZES)
      .map(([id, until]) => ({ id, until }));
    await AsyncStorage.setItem(`${SKIP_STORAGE_PREFIX}${userId}`, JSON.stringify(list));
  } catch (error) {
    devLog('[driver-dashboard] skipped rides save failed', error);
  }
}

export default function Dashboard() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const aboveTabOffset = useAboveTabBarOffset();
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
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set());
  const [alertRideId, setAlertRideId] = useState<string | null>(null);
  const requestSoundEnabled = useSoundStore(s => s.rideRequestSound);
  const { ride: activeRide, setRide: setActiveRide, refresh: refreshActiveRide, markCancelled } =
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
  const ridesRef = useRef<Ride[]>([]);
  const latestByCustomer = useRef(new Map<string, Ride>());
  const realtimeSeq = useRef(0);
  // Hide/Skip is only a temporary popup/alert snooze (3 minutes). The request
  // stays in the pending list with a "Skipped" badge and can still be accepted.
  const snoozedUntilRef = useRef<Map<string, number>>(new Map());
  const latestCoordsRef = useRef<Coordinates | null>(null);

  const setIncoming = useCallback((ride: Ride | null) => {
    incomingRef.current = ride;
    setIncomingState(ride);
    if (!ride) setAlertRideId(null);
  }, []);

  const clearIncoming = useCallback(() => {
    incomingRef.current = null;
    setIncomingState(null);
    setAlertRideId(null);
  }, []);

  const applyPendingRide = useCallback(
    (ride: Ride, showPopup: boolean) => {
      if (!isPendingRideLive(ride)) return;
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
        const next = [ride, ...rest].sort((a, b) => rideTime(b) - rideTime(a));
        ridesRef.current = next;
        return next;
      });

      const isSnoozed = (snoozedUntilRef.current.get(ride.id) ?? 0) > Date.now();
      const shown = incomingRef.current;
      if (shown?.id === ride.id) {
        setIncoming(ride);
        return;
      }
      if (shown && shown.customer_id === ride.customer_id) {
        // The popup's ride was replaced by a newer pending ride for the same customer.
        if (rideTime(ride) >= rideTime(shown)) {
          if (isSnoozed) return;
          seenRideIds.current.add(ride.id);
          setIncoming(ride);
          if (showPopup) setAlertRideId(ride.id);
        } else {
          setIncoming(null);
        }
        return;
      }
      if (showPopup && !isSnoozed && !seenRideIds.current.has(ride.id)) {
        seenRideIds.current.add(ride.id);
        setIncoming(ride);
        setAlertRideId(ride.id);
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
      setRides(current => {
        const next = current.filter(item => item.id !== rideId);
        ridesRef.current = next;
        return next;
      });
      if (incomingRef.current?.id === rideId) clearIncoming();
      if (snoozedUntilRef.current.delete(rideId)) {
        setSkippedIds(new Set(snoozedUntilRef.current.keys()));
        if (user) void saveStoredSnoozes(user.id, snoozedUntilRef.current);
      }
    },
    [clearIncoming, user],
  );

  /**
   * Hide/Skip only dismisses the popup, stops the alert and snoozes re-alerts
   * for this driver for 3 minutes. The ride stays in Pending Requests and can
   * still be accepted or chatted from the online panel.
   */
  const hideRide = useCallback(
    (ride: Ride) => {
      if (!user) return;
      snoozedUntilRef.current.set(ride.id, Date.now() + SKIP_SNOOZE_MS);
      setSkippedIds(new Set(snoozedUntilRef.current.keys()));
      void saveStoredSnoozes(user.id, snoozedUntilRef.current);
      if (incomingRef.current?.id === ride.id) clearIncoming();
    },
    [clearIncoming, user],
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
        storedSnoozes,
      ] = await Promise.all([
        supabase.from('driver_profiles').select('is_online').eq('user_id', user.id).maybeSingle(),
        supabase
          .from('rides')
          .select('*')
          .eq('status', 'pending')
          .is('driver_id', null)
          .gte('created_at', pendingCutoffIso())
          .order('created_at', { ascending: false }),
        loadStoredSnoozes(user.id),
      ]);
      if (!mounted) return;
      if (profileError) Alert.alert('Driver profile unavailable', profileError.message);
      if (ridesError) Alert.alert('Requests unavailable', ridesError.message);
      setOnline(Boolean(profile?.is_online));

      const now = Date.now();
      snoozedUntilRef.current = new Map(
        Array.from(storedSnoozes.entries()).filter(([, until]) => until > now),
      );
      setSkippedIds(new Set(snoozedUntilRef.current.keys()));

      const valid = ((pending || []) as Ride[]).filter(isPendingRideLive);
      const latest = latestPerCustomer(valid);
      latestByCustomer.current = new Map(latest.map(ride => [ride.customer_id, ride]));
      ridesRef.current = latest;
      setRides(latest);
      // Existing requests are shown in the list/panel; only requests arriving
      // after this initial load auto-open the popup and ring the alert.
      for (const ride of latest) seenRideIds.current.add(ride.id);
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
          { event: 'INSERT', schema: 'public', table: 'rides', filter: `status=eq.pending` },
          payload => {
            if (!mounted) return;
            logRealtimePayload(label, payload);
            markEvent(payload.eventType ?? 'INSERT');
            const ride = payload.new as Ride;
            if (isPendingRideLive(ride)) applyPendingRide(ride, true);
            else removePendingRide(ride.id);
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
            // Keep skipped requests in the list; only non-pending, assigned
            // or expired rides leave the pool.
            if (isPendingRideLive(ride)) {
              applyPendingRide(ride, false);
            } else {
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
    // fetch reconciles the list, dismisses a cancelled popup and also detects
    // genuinely new requests while Realtime is unavailable.
    const poll = setInterval(() => {
      const seqAtStart = realtimeSeq.current;
      void supabase
        .from('rides')
        .select('*')
        .eq('status', 'pending')
        .is('driver_id', null)
        .gte('created_at', pendingCutoffIso())
        .order('created_at', { ascending: false })
        .then(({ data, error }) => {
          if (!mounted || error || seqAtStart !== realtimeSeq.current) return;
          const valid = ((data || []) as Ride[]).filter(isPendingRideLive);
          const present = new Set(valid.map(ride => ride.id));
          const now = Date.now();
          let snoozeChanged = false;
          for (const [id, until] of Array.from(snoozedUntilRef.current.entries())) {
            if (!present.has(id)) {
              snoozedUntilRef.current.delete(id);
              snoozeChanged = true;
            } else if (until <= now) {
              snoozedUntilRef.current.delete(id);
              seenRideIds.current.delete(id);
              snoozeChanged = true;
            }
          }
          if (snoozeChanged) {
            setSkippedIds(new Set(snoozedUntilRef.current.keys()));
            void saveStoredSnoozes(user.id, snoozedUntilRef.current);
          }
          const fresh = latestPerCustomer(valid);
          latestByCustomer.current = new Map(fresh.map(ride => [ride.customer_id, ride]));
          ridesRef.current = fresh;
          setRides(fresh);
          const shown = incomingRef.current;
          if (shown && !fresh.some(ride => ride.id === shown.id)) clearIncoming();

          // New pending request detected via polling (Realtime unavailable):
          // popup + repeating alert still fire for online drivers.
          const current = incomingRef.current;
          const candidate = fresh.find(
            ride =>
              !seenRideIds.current.has(ride.id) &&
              !((snoozedUntilRef.current.get(ride.id) ?? 0) > now),
          );
          if (candidate && (!current || candidate.id !== current.id)) {
            seenRideIds.current.add(candidate.id);
            setIncoming(candidate);
            setAlertRideId(candidate.id);
          }
        });
    }, FALLBACK_POLL_MS);

    return () => {
      mounted = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [
    user,
    applyPendingRide,
    removePendingRide,
    clearIncoming,
    setIncoming,
    markEvent,
    setRealtimeStatus,
  ]);

  // Snoozed Hide/Skip requests automatically become eligible to re-alert
  // after 3 minutes if they are still pending, without leaving the list.
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      const now = Date.now();
      const expired: Ride[] = [];
      for (const [id, until] of Array.from(snoozedUntilRef.current.entries())) {
        if (until <= now) {
          snoozedUntilRef.current.delete(id);
          seenRideIds.current.delete(id);
          const ride = ridesRef.current.find(item => item.id === id);
          if (ride) expired.push(ride);
        }
      }
      if (!expired.length) return;
      setSkippedIds(new Set(snoozedUntilRef.current.keys()));
      void saveStoredSnoozes(user.id, snoozedUntilRef.current);
      for (const ride of expired) {
        if (isPendingRideLive(ride)) applyPendingRide(ride, true);
      }
    }, FALLBACK_POLL_MS);
    return () => clearInterval(timer);
  }, [applyPendingRide, user]);

  // Loop the chime + vibration only for an auto-arrived pending request while
  // online and the driver's "Ride request sound" setting is ON. Accept, Chat,
  // Hide/Skip, manual dismissal, going offline or disabling the setting stops it.
  const incomingRideId = incoming?.id ?? null;
  const incomingRideStatus = incoming?.status ?? '';
  useEffect(() => {
    const shouldRing = Boolean(
      online &&
        requestSoundEnabled &&
        incomingRideId &&
        alertRideId === incomingRideId &&
        incomingRideStatus === 'pending',
    );
    if (!shouldRing) {
      stopRideRequestAlert();
      return;
    }
    startRideRequestAlert();
    return () => stopRideRequestAlert();
  }, [online, requestSoundEnabled, incomingRideId, incomingRideStatus, alertRideId]);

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
        // Short bundled car-start effect only after a successful Go Online.
        void playCarStartSound();
      } else {
        const { error } = await supabase.from('driver_profiles').update({ is_online: false }).eq('user_id', user.id);
        if (error) throw error;
        await setDriverLive(user.id, { latitude: 0, longitude: 0 }, false);
        setAlertRideId(null);
        stopRideRequestAlert();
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
    clearIncoming();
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
    clearIncoming();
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
    markCancelled(ride.id);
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
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: aboveTabOffset + 96 }]}>
      <View style={styles.statusCard}>
        <View style={styles.statusHeaderRow}>
          <View style={[styles.statusChip, online ? styles.statusChipOnline : styles.statusChipOffline]}>
            <View style={[styles.statusChipDot, { backgroundColor: online ? colors.success : colors.textMuted }]} />
            <Text style={[styles.statusChipText, { color: online ? colors.primary : colors.textMuted }]}>
              {online ? 'ONLINE' : 'OFFLINE'}
            </Text>
          </View>
          {busy ? <ActivityIndicator size="small" color={colors.primary} /> : null}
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
            colors={
              online
                ? ([...colors.buttonGradient] as [string, string, string])
                : ([colors.warning, colors.danger, colors.danger] as [string, string, string])
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.toggleBtn}
          >
            <Ionicons name={online ? 'power-outline' : 'flash-outline'} size={17} color={colors.onPrimary} />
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
      {loading ? <ActivityIndicator color={colors.primary} /> : rides.length === 0 ? <Text style={styles.emptyText}>No pending requests right now.</Text> : rides.map(ride => {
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
              <Ionicons name="chatbubble-ellipses-outline" size={12} color={colors.primary} />
              <Text style={styles.metaChipText}>
                {ride.distance_km !== null && ride.distance_km !== undefined ? `${Number(ride.distance_km).toFixed(1)} km · ` : ''}
                Fare: Negotiable in chat
              </Text>
            </View>
          </View>
          {skippedIds.has(ride.id) ? (
            <View style={styles.skippedRow}>
              <View style={styles.skippedBadge}>
                <Ionicons name="eye-off-outline" size={11} color={colors.textMuted} />
                <Text style={styles.skippedBadgeText}>Skipped · snoozed 3 min</Text>
              </View>
            </View>
          ) : null}
          <Pressable onPress={() => { setIncoming(ride); setAlertRideId(null); }} accessibilityRole="button" accessibilityLabel="View request" style={styles.viewRequestBtn}>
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
        style={[styles.bubble, { bottom: aboveTabOffset }]}
      >
        <LinearGradient
          pointerEvents="none"
          colors={[colors.bottomBarBg, colors.surface, colors.bottomBarBg]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.bubbleGradient}
        >
          <View
            style={[
              styles.bubbleDot,
              {
                backgroundColor: activeRide ? colors.warning : rides.length > 0 ? colors.accent : colors.textMuted,
                shadowColor: activeRide ? colors.warning : colors.accent,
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
            <Ionicons name="chevron-up" size={17} color={colors.accent} />
          </View>
        </LinearGradient>
      </Pressable>
    ) : null}

    <DriverOnlinePanel
      visible={panelOpen}
      online={online}
      activeRide={activeRide}
      pendingRides={rides}
      skippedRideIds={skippedIds}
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
      onDismiss={clearIncoming}
    />

    <BottomTabBar role="driver" active="home" />
  </View>;
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: c.background,
    },
    content: {
      paddingHorizontal: 16,
      paddingTop: 16,
      gap: 14,
    },
    heroRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    heroKicker: {
      color: '#99F6E4',
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 1,
    },
    heroTitle: {
      color: '#FFFFFF',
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
      color: '#F0FDFA',
      fontWeight: '800',
      fontSize: 11.5,
    },
    statusCard: {
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      padding: 15,
      gap: 8,
      shadowColor: c.shadow,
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
      backgroundColor: c.primarySoft,
      borderColor: c.primary,
    },
    statusChipOffline: {
      backgroundColor: c.surface,
      borderColor: c.border,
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
      color: c.text,
      fontSize: 17,
      fontWeight: '800',
    },
    statusSubtitle: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 17,
    },
    toggleWrap: {
      marginTop: 4,
      borderRadius: 16,
      overflow: 'hidden',
      shadowColor: c.primary,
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
      color: c.onPrimary,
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
      color: c.text,
    },
    countChip: {
      minWidth: 24,
      height: 24,
      borderRadius: 12,
      paddingHorizontal: 7,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    countChipText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
    emptyText: {
      color: c.textMuted,
      fontSize: 13.5,
    },
    requestCard: {
      backgroundColor: c.card,
      padding: 14,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      gap: 8,
      shadowColor: c.shadow,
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
      backgroundColor: c.primary,
    },
    routeDotDrop: {
      width: 9,
      height: 9,
      borderRadius: 5,
      marginTop: 4,
      backgroundColor: c.accent,
    },
    requestPlace: {
      flex: 1,
      fontWeight: '700',
      color: c.text,
      fontSize: 13.5,
      lineHeight: 18,
    },
    requestPlaceMuted: {
      flex: 1,
      fontWeight: '600',
      color: c.textMuted,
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
      backgroundColor: c.primarySoft,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    metaChipText: {
      color: c.text,
      fontSize: 12,
      fontWeight: '600',
    },
    skippedRow: {
      flexDirection: 'row',
    },
    skippedBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      borderRadius: 9,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    skippedBadgeText: {
      color: c.textMuted,
      fontSize: 10.5,
      fontWeight: '700',
    },
    viewRequestBtn: {
      backgroundColor: c.primary,
      paddingVertical: 11,
      borderRadius: 13,
    },
    viewRequestText: {
      color: c.onPrimary,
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
      borderColor: c.border,
      backgroundColor: c.bottomBarBg,
      elevation: 12,
      shadowColor: c.shadow,
      shadowOpacity: 0.45,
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
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '800',
    },
    bubbleSubtitle: {
      color: '#BFE8DF',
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
