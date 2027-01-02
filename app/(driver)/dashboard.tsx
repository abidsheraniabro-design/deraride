import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { BottomTabBar, useAboveTabBarOffset } from '@/components/BottomTabBar';
import { DriverOnlinePanel } from '@/components/DriverOnlinePanel';
import { DriverScoreBadge } from '@/components/DriverScoreBadge';
import { DriverEarningsSummary } from '@/components/DriverEarningsSummary';
import { FloatingCarMenu } from '@/components/FloatingCarMenu';
import { RequestBubbleLayer } from '@/components/RequestBubbleLayer';
import { NeonRing } from '@/components/NeonRing';
import { RealtimeDebugLine } from '@/components/RealtimeDebugLine';
import { RideStartOtpModal } from '@/components/RideStartOtpModal';
import { SkeletonBlock, SkeletonCard } from '@/components/Skeleton';
import { ScenicHero } from '@/components/ScenicBackdrop';
import { useDriverActiveRide } from '@/hooks/useDriverActiveRide';
import { useRealtimeDebugActions } from '@/hooks/useRealtimeDebug';
import { placeText } from '@/lib/contact';
import { cancelRide, releaseRide } from '@/lib/rideActions';
import { isDriverEligibleForRide } from '@/lib/rideBidding';
import { cleanupRideOffers, ensureRideOffer } from '@/lib/rideOffers';
import { notifyRideCancelled } from '@/lib/rideSession';
import { supabase } from '@/lib/supabase';
import { getCurrentLocation, watchLocation, type Coordinates } from '@/lib/location';
import { resolveOnlineTransition } from '@/lib/onlineTransition';
import {
  logRealtimePayload,
  setDriverLive,
  subscribeRealtimeChannel,
} from '@/lib/realtime';
import {
  playEngineStartSound,
  startRideRequestAlert,
  stopEngineStartSound,
  stopRideRequestAlert,
} from '@/lib/soundEffects';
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
  const [bubbleBox, setBubbleBox] = useState({ width: 0, height: 0 });
  const [online, setOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rides, setRides] = useState<Ride[]>([]);
  const [incoming, setIncomingState] = useState<Ride | null>(null);
  const [driverCoords, setDriverCoords] = useState<Coordinates | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [otpRide, setOtpRide] = useState<Ride | null>(null);
  const [updatingRide, setUpdatingRide] = useState(false);
  const [cancellingRide, setCancellingRide] = useState(false);
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set());
  const [alertRideId, setAlertRideId] = useState<string | null>(null);
  const requestSoundEnabled = useSoundStore(s => s.rideRequestSound);
  const { ride: activeRide, setRide: setActiveRide, refresh: refreshActiveRide, markCancelled } =
    useDriverActiveRide(user?.id);
  const { setStatus: setRealtimeStatus, markEvent } = useRealtimeDebugActions('requests');
  const seenRideIds = useRef(new Set<string>());
  const incomingRef = useRef<Ride | null>(null);
  const ridesRef = useRef<Ride[]>([]);
  const latestByCustomer = useRef(new Map<string, Ride>());
  const realtimeSeq = useRef(0);
  // Hide/Skip is only a temporary popup/alert snooze (3 minutes). The request
  // stays in the pending list with a "Skipped" badge and can still be accepted.
  const snoozedUntilRef = useRef<Map<string, number>>(new Map());
  const latestCoordsRef = useRef<Coordinates | null>(null);
  const openingOfferRef = useRef<string | null>(null);

  const setIncoming = useCallback((ride: Ride | null) => {
    incomingRef.current = ride;
    setIncomingState(ride);
    if (!ride) setAlertRideId(null);
  }, []);

  const closeOtp = useCallback(() => setOtpRide(null), []);
  const handleOtpStarted = useCallback(
    (started: Ride) => {
      setActiveRide(started);
      setOtpRide(null);
      setPanelOpen(false);
    },
    [setActiveRide],
  );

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

      const eligible = isDriverEligibleForRide(latestCoordsRef.current, ride);
      const isSnoozed = (snoozedUntilRef.current.get(ride.id) ?? 0) > Date.now();
      const shown = incomingRef.current;
      if (shown && !isDriverEligibleForRide(latestCoordsRef.current, shown)) {
        clearIncoming();
      }
      if (!eligible) return;
      if (shown?.id === ride.id) {
        setIncoming(ride);
        return;
      }
      if (shown && shown.customer_id === ride.customer_id) {
        // The alert's ride was replaced by a newer pending ride for the same customer.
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
    [clearIncoming, setIncoming],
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

  useFocusEffect(
    useCallback(() => {
    if (!user) return;
    let mounted = true;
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
      const isOnline = Boolean(profile?.is_online);
      setOnline(isOnline);
      if (isOnline && !latestCoordsRef.current) {
        try {
          const coords = await getCurrentLocation();
          latestCoordsRef.current = coords;
          if (mounted) setDriverCoords(coords);
        } catch {
          // watchLocation below will retry and report permission errors.
        }
      }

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
      // Existing eligible requests are shown as bubbles/list; only requests
      // arriving after this initial load ring the new-request alert.
      for (const ride of latest) {
        if (isDriverEligibleForRide(latestCoordsRef.current, ride)) {
          seenRideIds.current.add(ride.id);
        }
      }
      void cleanupRideOffers();
      setLoading(false);
    };
    void loadInitial();

    // Re-auth + unique topic per attempt + clean retry on CHANNEL_ERROR. The
    // 5-second poll below stays active as the guaranteed fallback.
    const stopRealtime = subscribeRealtimeChannel({
      label,
      baseTopic: `driver-pending-${user.id}`,
      onStatus: status => {
        if (mounted) setRealtimeStatus(status);
      },
      build: topic =>
        supabase
          .channel(topic)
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
          ),
    });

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
              isDriverEligibleForRide(latestCoordsRef.current, ride) &&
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
      stopRealtime();
    };
    }, [
      user,
      applyPendingRide,
      removePendingRide,
      clearIncoming,
      setIncoming,
      markEvent,
      setRealtimeStatus,
    ]),
  );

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
    const requestedOnline = !online;
    try {
      if (requestedOnline) {
        const coords = await getCurrentLocation();
        latestCoordsRef.current = coords;
        setDriverCoords(coords);
        const { data, error } = await supabase
          .from('driver_profiles')
          .update({ is_online: true })
          .eq('user_id', user.id)
          .select('user_id')
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('Complete driver onboarding before going online.');
        await setDriverLive(user.id, coords, true);
        const transition = resolveOnlineTransition(online, true, true);
        setOnline(transition.online);
        // Play ONLY after the Offline -> Online status update fully succeeded.
        if (transition.playEngineStart) {
          try {
            void playEngineStartSound().catch(() => {});
          } catch {
            // Audio must never break the online state.
          }
        }
      } else {
        const { error } = await supabase
          .from('driver_profiles')
          .update({ is_online: false })
          .eq('user_id', user.id);
        if (error) throw error;
        await setDriverLive(user.id, { latitude: 0, longitude: 0 }, false);
        const transition = resolveOnlineTransition(online, false, true);
        setAlertRideId(null);
        stopRideRequestAlert();
        stopEngineStartSound();
        setOnline(transition.online);
      }
    } catch (error) {
      if (requestedOnline) {
        // Status update failed: remain offline, make sure no sound lingers.
        stopEngineStartSound();
        try {
          await supabase.from('driver_profiles').update({ is_online: false }).eq('user_id', user.id);
        } catch {
          // Best-effort revert.
        }
        try {
          await setDriverLive(user.id, { latitude: 0, longitude: 0 }, false);
        } catch {
          // Best-effort revert.
        }
        setOnline(false);
      } else {
        // Going offline failed: best-effort restore the online status/row.
        try {
          await supabase.from('driver_profiles').update({ is_online: true }).eq('user_id', user.id);
          if (latestCoordsRef.current) {
            await setDriverLive(user.id, latestCoordsRef.current, true);
          }
        } catch {
          // Best-effort revert.
        }
        const transition = resolveOnlineTransition(online, false, false);
        setOnline(transition.online);
      }
      Alert.alert(
        'Could not change status',
        error instanceof Error ? error.message : 'Check location permission and driver setup.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function openOfferChat(ride: Ride) {
    if (openingOfferRef.current) return;
    openingOfferRef.current = ride.id;
    try {
      const result = await ensureRideOffer(ride.id);
      if (result.error || !result.data) {
        Alert.alert('Could not open deal chat', result.error || 'This ride request is no longer available.');
        return;
      }
      clearIncoming();
      setPanelOpen(false);
      router.push(`/(driver)/offer/${result.data.id}`);
    } finally {
      openingOfferRef.current = null;
    }
  }

  function chatRide(ride: Ride) {
    if (user && ride.driver_id === user.id) {
      clearIncoming();
      setPanelOpen(false);
      router.push(`/(driver)/ride/${ride.id}/chat`);
      return;
    }
    void openOfferChat(ride);
  }

  async function advanceActiveRide(ride: Ride) {
    if (!user || updatingRide) return;
    // arrived -> in_progress must be verified by the server RPC with the
    // customer's 4-digit OTP; direct table updates are rejected by the trigger.
    if (ride.status === 'arrived') {
      setPanelOpen(false);
      setOtpRide(ride);
      return;
    }
    const next = ride.status === 'accepted' ? 'arrived' : 'completed';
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

  const visibleRides = useMemo(
    () => rides.filter(ride => isDriverEligibleForRide(driverCoords, ride)),
    [driverCoords, rides],
  );

  const activeStatusLabel = activeRide
    ? ({ accepted: 'Heading to pickup', arrived: 'At pickup', in_progress: 'In progress' }[
        activeRide.status
      ] ?? activeRide.status.replace('_', ' '))
    : '';
  const bubbleTitle = activeRide
    ? `Active Ride · ${activeStatusLabel}`
    : visibleRides.length > 0
      ? `Pending Requests: ${visibleRides.length}`
      : 'Searching for requests…';
  const bubbleSubtitle = activeRide
    ? 'Tap for ride actions, fare and requests'
    : visibleRides.length > 0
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
      <View style={styles.heroTitleWrap}>
        <Text style={styles.heroKicker}>DERA RIDE · DRIVER</Text>
        <Text style={styles.heroTitle}>Driver dashboard</Text>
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
      <RealtimeDebugLine label="requests" />
      <DriverScoreBadge driverId={user.id} />
      <DriverEarningsSummary driverId={user.id} refreshKey={activeRide ? 1 : 2} />
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Incoming ride requests</Text>
        <View style={styles.countChip}>
          <Text style={styles.countChipText}>{visibleRides.length}</Text>
        </View>
      </View>
      {loading ? (
        <View style={styles.skeletonList} accessibilityLabel="Loading incoming ride requests">
          {[0, 1].map(index => (
            <SkeletonCard key={index} height={142} style={styles.requestSkeleton}>
              <SkeletonBlock width="82%" height={14} />
              <SkeletonBlock width="68%" height={14} />
              <SkeletonBlock width="55%" height={22} radius={10} />
              <SkeletonBlock height={38} radius={13} />
            </SkeletonCard>
          ))}
        </View>
      ) : visibleRides.length === 0 ? <Text style={styles.emptyText}>No pending requests within 30 km right now.</Text> : visibleRides.map(ride => {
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
                Fare not locked · agree in chat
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
          <Pressable onPress={() => void openOfferChat(ride)} accessibilityRole="button" accessibilityLabel="Open deal chat for request" style={styles.viewRequestBtn}>
            <Text style={styles.viewRequestText}>Open chat / deal</Text>
          </Pressable>
        </View>;
      })}
    </ScrollView>

    {online || activeRide ? (
      <View
        pointerEvents="box-none"
        style={[styles.bubbleWrap, { bottom: aboveTabOffset }]}
        onLayout={event => {
          const { width, height } = event.nativeEvent.layout;
          setBubbleBox(prev =>
            Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
              ? prev
              : { width, height },
          );
        }}
      >
        {visibleRides.length > 0 ? (
          <NeonRing
            width={Math.max(0, bubbleBox.width) + 8}
            height={Math.max(0, bubbleBox.height) + 8}
            radius={30}
            strokeWidth={2.4}
            style={styles.bubbleNeon}
          />
        ) : null}
        <Pressable
          onPress={() => setPanelOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={`${bubbleTitle}. ${bubbleSubtitle}`}
          style={({ pressed }) => [
            styles.bubble,
            activeRide
              ? { backgroundColor: colors.primary, borderColor: colors.accent }
              : visibleRides.length > 0
                ? { backgroundColor: colors.accent, borderColor: colors.primary }
                : { backgroundColor: colors.card, borderColor: colors.primary },
            pressed && styles.pressed,
          ]}
        >
          <View
            style={[
              styles.bubbleDot,
              {
                backgroundColor: activeRide
                  ? colors.onPrimary
                  : visibleRides.length > 0
                    ? colors.onAccent
                    : colors.primary,
                shadowColor: activeRide ? colors.onPrimary : colors.accent,
              },
            ]}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={[
                styles.bubbleTitle,
                {
                  color: activeRide
                    ? colors.onPrimary
                    : visibleRides.length > 0
                      ? colors.onAccent
                      : colors.text,
                },
              ]}
            >
              {bubbleTitle}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.bubbleSubtitle,
                {
                  color: activeRide
                    ? colors.onPrimary
                    : visibleRides.length > 0
                      ? colors.onAccent
                      : colors.textMuted,
                },
              ]}
            >
              {bubbleSubtitle}
            </Text>
          </View>
          <View
            style={[
              styles.bubbleChevron,
              {
                backgroundColor: activeRide
                  ? 'rgba(255,255,255,0.22)'
                  : visibleRides.length > 0
                    ? 'rgba(4,47,46,0.16)'
                    : colors.primarySoft,
              },
            ]}
          >
            <Ionicons
              name="chevron-up"
              size={17}
              color={
                activeRide
                  ? colors.onPrimary
                  : visibleRides.length > 0
                    ? colors.onAccent
                    : colors.primary
              }
            />
          </View>
        </Pressable>
      </View>
    ) : null}

    <DriverOnlinePanel
      visible={panelOpen}
      online={online}
      activeRide={activeRide}
      pendingRides={visibleRides}
      skippedRideIds={skippedIds}
      driverCoords={driverCoords}
      updating={updatingRide}
      cancelling={cancellingRide}
      onClose={() => setPanelOpen(false)}
      onChat={chatRide}
      onHide={hideRide}
      onOpenRide={ride => {
        setPanelOpen(false);
        router.push(`/(driver)/ride/${ride.id}`);
      }}
      onAdvance={ride => void advanceActiveRide(ride)}
      onCancel={ride => void cancelActiveRide(ride)}
      onRelease={ride => void releaseActiveRide(ride)}
    />

    <FloatingCarMenu role="driver" userId={user.id} />

    <RideStartOtpModal
      visible={Boolean(otpRide)}
      rideId={otpRide?.id ?? ''}
      onClose={closeOtp}
      onStarted={handleOtpStarted}
    />

    <RequestBubbleLayer
      rides={visibleRides}
      userId={user.id}
      onOpen={ride => void openOfferChat(ride)}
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
    heroTitleWrap: {
      flex: 1,
      minWidth: 0,
    },
    heroKicker: {
      color: c.onDarkMuted,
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
    skeletonList: {
      gap: 10,
    },
    requestSkeleton: {
      height: 142,
      gap: 8,
      justifyContent: 'center',
    },
    bubbleWrap: {
      position: 'absolute',
      left: 14,
      right: 14,
      zIndex: 20,
      elevation: 12,
    },
    bubbleNeon: {
      position: 'absolute',
      left: -4,
      top: -4,
    },
    bubble: {
      borderRadius: 26,
      overflow: 'visible',
      borderWidth: 2,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      paddingHorizontal: 16,
      paddingVertical: 13,
      elevation: 12,
      shadowColor: '#000000',
      shadowOpacity: 0.35,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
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
      fontSize: 14,
      fontWeight: '900',
    },
    bubbleSubtitle: {
      fontSize: 11.5,
      marginTop: 1,
      fontWeight: '600',
    },
    bubbleChevron: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
