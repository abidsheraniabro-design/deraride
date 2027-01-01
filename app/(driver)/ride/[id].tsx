import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  findNodeHandle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { FloatingCarMenu } from '@/components/FloatingCarMenu';
import { MapView } from '@/components/MapView';
import { RealtimeDebugLine } from '@/components/RealtimeDebugLine';
import { RideContactCard } from '@/components/RideContactCard';
import { RideSafetyActions } from '@/components/RideSafetyActions';
import { RideStartOtpModal } from '@/components/RideStartOtpModal';
import { SkeletonBlock, SkeletonCard } from '@/components/Skeleton';
import { useRealtimeDebugActions } from '@/hooks/useRealtimeDebug';
import { useFocusedState } from '@/hooks/useFocusedState';
import { useTheme } from '@/lib/theme';
import { placeText } from '@/lib/contact';
import { haversineKm, type Coordinates } from '@/lib/location';
import { openMapsNavigation } from '@/lib/navigation';
import { cancelRide, releaseRide } from '@/lib/rideActions';
import { useRideLiveLocation } from '@/lib/rideLive';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { notifyRideCancelled } from '@/lib/rideSession';
import {
  EMPTY_DRIVER_SUMMARY,
  fetchRideDriverSummary,
  type RideDriverSummary,
} from '@/lib/rideShare';
import { routeBetween } from '@/lib/routing';
import { useRegisterRideScreenMounted } from '@/lib/rideScreenPresence';
import { shouldApplyRide } from '@/lib/rideSync';
import { supabase } from '@/lib/supabase';
import type { Ride } from '@/store/rideStore';
import { useAuthStore } from '@/store/authStore';

const ACTIVE_STATUSES = ['accepted', 'arrived', 'in_progress'];
const FALLBACK_POLL_MS = 5000;
const STATUS_LABEL: Record<string, string> = {
  accepted: 'Heading to pickup',
  arrived: 'Waiting at pickup',
  in_progress: 'Ride in progress',
  completed: 'Ride completed',
  cancelled: 'Ride cancelled',
};

const NEXT_ACTION: Record<string, string> = {
  accepted: 'Mark arrived at pickup',
  arrived: 'Start Ride (OTP)',
  in_progress: 'Complete ride',
};

export default function DriverRide() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const [ride, setRide] = useState<Ride>();
  const rideRef = useRef<Ride | undefined>(undefined);
  const realtimeStampRef = useRef(0);
  const setRideState = useCallback((next: Ride | undefined) => {
    rideRef.current = next;
    setRide(next);
  }, []);
  const [updating, setUpdating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [agreedFare, setAgreedFare] = useState('');
  const [savingFare, setSavingFare] = useState(false);
  const [otpOpen, setOtpOpen] = useState(false);
  const [route, setRoute] = useState<Coordinates[]>([]);
  const [routeInfo, setRouteInfo] = useState<{ km: number; minutes: number } | null>(null);
  const [driverSummary, setDriverSummary] = useState<RideDriverSummary>(EMPTY_DRIVER_SUMMARY);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [mapResizeTick, setMapResizeTick] = useState(0);
  const mapHeightAnim = useRef(new Animated.Value(0)).current;
  const routeKey = useRef('');
  const mountedRef = useRef(true);
  const { setStatus: setRealtimeStatus, markEvent } = useRealtimeDebugActions('ride');
  useRegisterRideScreenMounted();
  const focused = useFocusedState();
  const scrollRef = useRef<ScrollView>(null);
  const fareInputRef = useRef<TextInput>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (focusTimer.current) clearTimeout(focusTimer.current);
    };
  }, []);

  function scrollFareInputAboveKeyboard() {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(fareInputRef.current);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 150, true);
      }
    }, 280);
  }

  useFocusEffect(
    useCallback(() => {
    if (!id) return;
    let mounted = true;
    let channel: RealtimeChannel | null = null;
    let terminal = false;
    const label = `driver-ride:${id}`;

    const applyRide = (row: Ride) => {
      if (!mounted) return false;
      if (!shouldApplyRide(rideRef.current, row)) return false;
      terminal = row.status === 'completed' || row.status === 'cancelled';
      setRideState(row);
      return true;
    };

    const loadRide = async () => {
      const startedAt = Date.now();
      try {
        const { data, error } = await supabase.from('rides').select('*').eq('id', id).maybeSingle();
        if (!mounted) return;
        if (error) {
          devLog('[driver-ride] fallback fetch failed', error.message);
          return;
        }
        // A Realtime event arrived while this request was in flight: its row
        // is newer than the poll snapshot.
        if (realtimeStampRef.current > startedAt) return;
        if (data) applyRide(data as Ride);
      } catch (error) {
        devLog(
          '[driver-ride] fallback fetch failed',
          error instanceof Error ? error.message : String(error),
        );
      }
    };

    void loadRide();

    // Fallback: refresh the ride every 5 seconds while pending/active so
    // customer cancellations and status changes still show up without Realtime.
    const poll = setInterval(() => {
      if (!terminal) void loadRide();
    }, FALLBACK_POLL_MS);

    void (async () => {
      try {
        // Set the Realtime access token BEFORE creating/subscribing the channel.
        const authed = await ensureRealtimeAuth(label);
        if (!mounted) return;
        if (!authed) {
          setRealtimeStatus('CHANNEL_ERROR');
          return;
        }
        const next = supabase
          .channel(`driver-ride-db-${id}`)
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${id}` },
            payload => {
              if (!mounted) return;
              realtimeStampRef.current = Date.now();
              logRealtimePayload(label, payload);
              const row = payload.new as Ride;
              if (row?.id) {
                if (applyRide(row)) markEvent(payload.eventType ?? 'UPDATE');
              }
            },
          );
        if (!mounted) {
          void supabase.removeChannel(next);
          return;
        }
        channel = next;
        observeChannel(next, label, status => {
          if (mounted) setRealtimeStatus(status);
        });
      } catch (error) {
        if (!mounted) return;
        devLog(
          '[driver-ride] realtime subscribe failed',
          error instanceof Error ? error.message : String(error),
        );
        setRealtimeStatus('CHANNEL_ERROR');
      }
    })();

    return () => {
      mounted = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
    }, [id, markEvent, setRideState, setRealtimeStatus]),
  );

  const isActive = Boolean(ride && ACTIVE_STATUSES.includes(ride.status));
  const live = useRideLiveLocation({
    rideId: id,
    role: 'driver',
    userId: user?.id,
    driverId: ride?.driver_id ?? null,
    active: focused && isActive,
  });

  useEffect(() => {
    const driverId = ride?.driver_id ?? user?.id;
    if (!driverId) {
      setDriverSummary(EMPTY_DRIVER_SUMMARY);
      return;
    }
    let mounted = true;
    void fetchRideDriverSummary(driverId)
      .then(summary => {
        if (mounted) setDriverSummary(summary);
      })
      .catch(error => {
        devLog(
          '[driver-ride] driver summary failed',
          error instanceof Error ? error.message : String(error),
        );
      });
    return () => {
      mounted = false;
    };
  }, [ride?.driver_id, user?.id]);

  // Memoized so the route effect below is not re-run on every render.
  const pickup = useMemo<Coordinates | null>(
    () => (ride ? { latitude: ride.pickup_lat, longitude: ride.pickup_lng } : null),
    [ride?.pickup_lat, ride?.pickup_lng],
  );
  const drop = useMemo<Coordinates | null>(
    () =>
      ride && ride.drop_lat !== null && ride.drop_lng !== null
        ? { latitude: ride.drop_lat, longitude: ride.drop_lng }
        : null,
    [ride?.drop_lat, ride?.drop_lng],
  );

  useEffect(() => {
    setAgreedFare(
      ride?.agreed_fare !== null && ride?.agreed_fare !== undefined
        ? String(ride.agreed_fare)
        : '',
    );
  }, [ride?.agreed_fare]);

  useEffect(() => {
    if (!ride || !pickup || !live.driver) {
      routeKey.current = '';
      setRoute(previous => (previous.length === 0 ? previous : []));
      setRouteInfo(previous => (previous === null ? previous : null));
      return;
    }
    const target = ride.status === 'in_progress' ? drop ?? pickup : pickup;
    if (!target) {
      routeKey.current = '';
      setRoute(previous => (previous.length === 0 ? previous : []));
      setRouteInfo(previous => (previous === null ? previous : null));
      return;
    }
    const origin = live.driver;
    const key = [
      ride.status,
      origin.latitude.toFixed(2),
      origin.longitude.toFixed(2),
      target.latitude.toFixed(2),
      target.longitude.toFixed(2),
    ].join(':');
    if (key === routeKey.current) return;
    routeKey.current = key;
    void routeBetween(origin, target)
      .then(result => {
        if (!mountedRef.current || routeKey.current !== key) return;
        setRoute(result.coordinates);
        setRouteInfo({ km: result.distanceKm, minutes: result.durationMinutes });
      })
      .catch(() => {
        if (!mountedRef.current || routeKey.current !== key) return;
        const km = haversineKm(origin, target);
        setRoute(previous => (previous.length === 0 ? previous : []));
        setRouteInfo({ km, minutes: Math.max(1, Math.round(km / 0.45)) });
      });
  }, [ride, pickup, drop, live.driver]);

  async function navigateTo(target: 'pickup' | 'drop') {
    if (!ride) return;
    const coords = target === 'pickup' ? pickup : drop;
    if (!coords) {
      Alert.alert('No map pin', `This ride has no map pin for the ${target}.`);
      return;
    }
    const label =
      target === 'pickup'
        ? placeText(ride.pickup_city, ride.pickup_address) || 'Pickup'
        : placeText(ride.drop_city, ride.drop_address) || 'Drop';
    try {
      await openMapsNavigation(coords, label);
    } catch {
      Alert.alert(
        'Could not open maps',
        `Open your maps app manually for ${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}.`,
      );
    }
  }

  async function saveAgreedFare() {
    if (!user || !ride || savingFare) return;
    const value = Number(agreedFare.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(value) || value <= 0) {
      Alert.alert('Agreed fare', 'Enter the price you agreed with the customer in chat.');
      return;
    }
    setSavingFare(true);
    try {
      const { data, error } = await supabase
        .from('rides')
        .update({ agreed_fare: value })
        .eq('id', ride.id)
        .eq('driver_id', user.id)
        .select('*')
        .maybeSingle();
      if (!mountedRef.current) return;
      if (error) {
        Alert.alert('Could not save the agreed fare', error.message);
        return;
      }
      if (data) setRideState(data as Ride);
      Alert.alert('Agreed fare saved', `PKR ${value.toFixed(0)} is visible to the customer.`);
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert(
          'Could not save the agreed fare',
          error instanceof Error && error.message ? error.message : 'Please try again.',
        );
      }
    } finally {
      if (mountedRef.current) setSavingFare(false);
    }
  }

  useEffect(() => {
    if (ride?.id && ride.status === 'cancelled') notifyRideCancelled(ride.id);
  }, [ride?.id, ride?.status]);

  async function cancelActiveRide() {
    if (!user || !ride || cancelling) return;
    setCancelling(true);
    try {
      const { error } = await cancelRide(ride.id, 'driver_cancelled');
      if (!mountedRef.current) return;
      if (error) {
        Alert.alert('Could not cancel ride', error);
        return;
      }
      notifyRideCancelled(ride.id);
      const previous = rideRef.current;
      setRideState(
        previous
          ? { ...previous, status: 'cancelled', cancelled_at: new Date().toISOString() }
          : previous,
      );
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert(
          'Could not cancel ride',
          error instanceof Error && error.message ? error.message : 'Please try again.',
        );
      }
    } finally {
      if (mountedRef.current) setCancelling(false);
    }
  }

  async function releaseActiveRide() {
    if (!user || !ride || cancelling) return;
    setCancelling(true);
    try {
      const { error } = await releaseRide(ride.id);
      if (!mountedRef.current) return;
      if (error) {
        Alert.alert('Could not release ride', error);
        return;
      }
      const previous = rideRef.current;
      setRideState(
        previous
          ? { ...previous, status: 'pending', driver_id: null, accepted_at: null }
          : previous,
      );
      Alert.alert('Ride released', 'This request is back in the pending pool for other drivers.');
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert(
          'Could not release ride',
          error instanceof Error && error.message ? error.message : 'Please try again.',
        );
      }
    } finally {
      if (mountedRef.current) setCancelling(false);
    }
  }

  function confirmCancelOrRelease() {
    if (!ride || cancelling) return;
    const canRelease = ride.status === 'accepted' || ride.status === 'arrived';
    Alert.alert(
      canRelease ? 'Cancel or release this ride?' : 'Cancel this active ride?',
      canRelease
        ? 'Release returns the request to the pending pool for other drivers. Cancel ends the ride for the customer too.'
        : 'The customer will be notified immediately and the ride will be cancelled.',
      [
        { text: 'Keep ride', style: 'cancel' },
        ...(canRelease
          ? [
              {
                text: 'Release to pending',
                onPress: () => void releaseActiveRide(),
              },
            ]
          : []),
        {
          text: 'Cancel ride',
          style: 'destructive' as const,
          onPress: () => void cancelActiveRide(),
        },
      ],
    );
  }

  async function advance() {
    if (!user || !ride || updating) return;
    const current = ride.status;
    // arrived -> in_progress is server-gated behind start_ride_with_otp().
    if (current === 'arrived') {
      setOtpOpen(true);
      return;
    }
    const next = current === 'accepted' ? 'arrived' : 'completed';
    setUpdating(true);
    try {
      const { data, error } = await supabase
        .from('rides')
        .update({
          status: next,
          ...(next === 'completed' ? { completed_at: new Date().toISOString() } : {}),
        })
        .eq('id', id)
        .eq('driver_id', user.id)
        .select('*')
        .maybeSingle();
      if (!mountedRef.current) return;
      if (error) {
        Alert.alert('Could not update ride', error.message);
        return;
      }
      if (data) setRideState(data as Ride);
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert(
          'Could not update ride',
          error instanceof Error && error.message ? error.message : 'Please try again.',
        );
      }
    } finally {
      if (mountedRef.current) setUpdating(false);
    }
  }

  const closeOtp = useCallback(() => setOtpOpen(false), []);
  const handleOtpStarted = useCallback(
    (started: Ride) => {
      setRideState(started);
      setOtpOpen(false);
    },
    [setRideState],
  );

  if (!ride) {
    return (
      <View style={styles.screen}>
        <View style={styles.rideSkeleton} accessibilityLabel="Loading ride">
          <View style={styles.rideSkeletonHeader}>
            <SkeletonBlock width={34} height={34} radius={17} />
            <View style={{ flex: 1, gap: 6 }}>
              <SkeletonBlock width="42%" height={16} />
              <SkeletonBlock width="28%" height={11} />
            </View>
          </View>
          <SkeletonBlock height={220} radius={0} />
          <SkeletonCard height={132} style={styles.rideSkeletonCard}>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <SkeletonBlock width={46} height={46} radius={23} />
              <View style={{ flex: 1, gap: 7 }}>
                <SkeletonBlock width="55%" height={14} />
                <SkeletonBlock width="40%" height={11} />
              </View>
            </View>
            <SkeletonBlock width="80%" height={12} />
            <SkeletonBlock width="64%" height={12} />
          </SkeletonCard>
        </View>
      </View>
    );
  }

  if (ride.status === 'cancelled') {
    const customerCancelled = ride.cancel_reason !== 'driver_cancelled';
    return (
      <View style={styles.screen}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable
            onPress={() => router.replace('/(driver)/dashboard')}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Back to Dashboard"
            style={styles.backBtn}
          >
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Active ride</Text>
            <Text numberOfLines={1} style={styles.headerSubtitle}>
              Ride cancelled
            </Text>
          </View>
        </View>
        <View style={styles.cancelledWrap}>
          <View style={styles.cancelledIcon}>
            <Ionicons name="close-circle" size={38} color={colors.danger} />
          </View>
          <Text style={styles.cancelledTitle}>Ride cancelled</Text>
          <Text style={styles.cancelledBody}>
            {customerCancelled
              ? 'The customer cancelled this ride. It has been released from your active ride — you can accept new requests.'
              : 'You cancelled this ride. It has been cleared from your active ride.'}
          </Text>
          <Pressable
            onPress={() => {
              notifyRideCancelled(ride.id);
              router.replace('/(driver)/dashboard');
            }}
            accessibilityRole="button"
            accessibilityLabel="Back to Dashboard"
            style={styles.newRideBtn}
          >
            <Ionicons name="speedometer-outline" size={18} color={colors.onPrimary} />
            <Text style={styles.newRideBtnText}>Back to Dashboard</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const mapCenter = live.driver ?? pickup ?? drop ?? live.customer ?? undefined;
  const statusText = STATUS_LABEL[ride.status] || ride.status.replace('_', ' ');
  const customerDistance =
    live.driver && live.customer ? haversineKm(live.driver, live.customer) : null;
  const routeTarget = ride.status === 'in_progress' ? drop : pickup;
  const routeTargetKey = routeTarget
    ? `${routeTarget.latitude.toFixed(4)},${routeTarget.longitude.toFixed(4)}`
    : '';
  const mapFitToken = [
    id,
    ride.status,
    routeTargetKey,
    ride.driver_id ?? 'unassigned',
    live.driver ? 'driver-live' : 'waiting-driver',
    live.customer ? 'customer-live' : 'waiting-customer',
    pickup ? `${pickup.latitude.toFixed(4)},${pickup.longitude.toFixed(4)}` : '',
    drop ? `${drop.latitude.toFixed(4)},${drop.longitude.toFixed(4)}` : '',
  ].join(':');

  function toggleMapSize() {
    const next = !mapExpanded;
    setMapExpanded(next);
    Animated.timing(mapHeightAnim, {
      toValue: next ? 1 : 0,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    setMapResizeTick(tick => tick + 1);
    setTimeout(() => setMapResizeTick(tick => tick + 1), 310);
  }

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Active ride</Text>
          <Text numberOfLines={1} style={styles.headerSubtitle}>
            {statusText}
          </Text>
        </View>
      </View>

      <RealtimeDebugLine label="ride" />

      <Animated.View
        style={[
          styles.mapBox,
          {
            height: mapHeightAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [240, 350],
            }),
          },
        ]}
      >
        {mapCenter ? (
          <MapView
            center={mapCenter}
            pickup={pickup ?? undefined}
            drop={drop ?? undefined}
            driver={live.driver ?? undefined}
            customer={live.customer ?? undefined}
            route={route.length > 1 ? route : undefined}
            fit
            fitToken={mapFitToken}
            recenter={false}
            mapDark={isDark}
            mapBackground={colors.mapBackground}
            invalidateKey={`${otpOpen}-${mapExpanded ? 'big' : 'small'}-${mapResizeTick}`}
          />
        ) : null}
        <Pressable
          onPress={toggleMapSize}
          accessibilityRole="button"
          accessibilityLabel={mapExpanded ? 'Collapse ride map' : 'Expand ride map'}
          style={styles.mapToggleBtn}
        >
          <Ionicons name={mapExpanded ? 'contract-outline' : 'expand-outline'} size={16} color="#ffffff" />
        </Pressable>
      </Animated.View>

      <RideContactCard rideId={id} />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 34 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          onScrollBeginDrag={Keyboard.dismiss}
        >
        <View style={styles.statusCard}>
          <View style={styles.statusDot} />
          <View style={{ flex: 1 }}>
            <Text style={styles.statusTitle}>{statusText}</Text>
            <Text style={styles.statusBody}>
              {ride.status === 'completed'
                ? 'This ride is complete. Thanks for driving with Dera Ride.'
                : live.customer
                  ? customerDistance !== null
                    ? `Customer live location is ${customerDistance.toFixed(2)} km away.`
                    : 'Customer is sharing live location.'
                  : 'Waiting for the customer to share live location…'}
            </Text>
            {isActive && routeInfo ? (
              <Text style={styles.etaText}>
                {ride.status === 'in_progress'
                  ? `To drop: ~${routeInfo.minutes} min · ${routeInfo.km.toFixed(1)} km`
                  : `To pickup: ~${routeInfo.minutes} min · ${routeInfo.km.toFixed(1)} km`}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.placeBox}>
          <View style={styles.placeRow}>
            <View style={[styles.dot, { backgroundColor: colors.primary }]} />
            <View style={styles.placeBody}>
              <Text style={styles.placeLabel}>Pickup</Text>
              <Text style={styles.placeText}>
                {placeText(ride.pickup_city, ride.pickup_address) || 'Not provided'}
              </Text>
            </View>
          </View>
          <View style={styles.placeDivider} />
          <View style={styles.placeRow}>
            <View style={[styles.dot, { backgroundColor: colors.accent }]} />
            <View style={styles.placeBody}>
              <Text style={styles.placeLabel}>Drop / Destination</Text>
              <Text style={styles.placeText}>
                {placeText(ride.drop_city, ride.drop_address) || 'Not provided'}
              </Text>
            </View>
          </View>
        </View>

        {isActive ? (
          <RideSafetyActions ride={ride} driver={driverSummary} statusLabel={statusText} />
        ) : null}

        {isActive && (pickup || drop) ? (
          <View style={styles.navigateRow}>
            {pickup ? (
              <Pressable
                onPress={() => void navigateTo('pickup')}
                accessibilityRole="button"
                accessibilityLabel="Navigate to pickup"
                style={styles.navigateBtn}
              >
                <Ionicons name="navigate-outline" size={15} color={colors.primary} />
                <Text numberOfLines={1} style={styles.navigateText}>
                  Navigate · Pickup
                </Text>
              </Pressable>
            ) : null}
            {drop ? (
              <Pressable
                onPress={() => void navigateTo('drop')}
                accessibilityRole="button"
                accessibilityLabel="Navigate to drop"
                style={styles.navigateBtn}
              >
                <Ionicons name="navigate-outline" size={15} color={colors.primary} />
                <Text numberOfLines={1} style={styles.navigateText}>
                  Navigate · Drop
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <Text style={styles.fareText}>
          {ride.agreed_fare !== null && ride.agreed_fare !== undefined
            ? `Agreed fare: PKR ${Number(ride.agreed_fare).toFixed(0)}`
            : 'Fare: Negotiable in chat'}
        </Text>
        <Text style={styles.fareHint}>
          Agree the price with the customer in chat, then record it here if you want a shared
          receipt in the app. Booking never waits for a fare.
        </Text>
        {isActive || ride.status === 'completed' ? (
          <View style={styles.agreeRow}>
            <TextInput
              ref={fareInputRef}
              value={agreedFare}
              onChangeText={setAgreedFare}
              onFocus={scrollFareInputAboveKeyboard}
              keyboardType="numeric"
              placeholder="Agreed fare (PKR)"
              placeholderTextColor={colors.textMuted}
              style={styles.agreeInput}
              accessibilityLabel="Agreed fare in Pakistani rupees"
            />
            <Pressable
              disabled={savingFare}
              onPress={() => void saveAgreedFare()}
              accessibilityRole="button"
              accessibilityLabel="Save agreed fare"
              style={[styles.agreeBtn, savingFare && styles.disabled]}
            >
              {savingFare ? (
                <ActivityIndicator color={colors.onPrimary} size="small" />
              ) : (
                <Text style={styles.agreeBtnText}>Save</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        <Pressable
          onPress={() => router.push(`/(driver)/ride/${id}/chat`)}
          accessibilityRole="button"
          accessibilityLabel="Open ride chat"
          style={styles.chatBtn}
        >
          <Ionicons name="chatbubbles-outline" size={18} color={colors.primary} />
          <Text style={styles.chatBtnText}>Open chat / negotiate</Text>
        </Pressable>

        {NEXT_ACTION[ride.status] ? (
          <Pressable
            disabled={updating}
            onPress={() => void advance()}
            accessibilityRole="button"
            accessibilityLabel={NEXT_ACTION[ride.status]}
            style={[styles.primaryBtn, updating && styles.disabled]}
          >
            {updating ? (
              <ActivityIndicator color={colors.onPrimary} />
            ) : (
              <Text style={styles.primaryText}>{NEXT_ACTION[ride.status]}</Text>
            )}
          </Pressable>
        ) : null}

        {isActive ? (
          <Pressable
            disabled={cancelling}
            onPress={confirmCancelOrRelease}
            accessibilityRole="button"
            accessibilityLabel="Cancel or release this ride"
            style={[styles.cancelBtn, cancelling && styles.disabled]}
          >
            <Text style={styles.cancelText}>
              {cancelling
                ? 'Working…'
                : ride.status === 'accepted' || ride.status === 'arrived'
                  ? 'Cancel / Release Ride'
                  : 'Cancel Ride'}
            </Text>
          </Pressable>
        ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <FloatingCarMenu role="driver" userId={user?.id} />
      <RideStartOtpModal
        visible={otpOpen}
        rideId={id}
        onClose={closeOtp}
        onStarted={handleOtpStarted}
      />
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: c.background,
    },
    center: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    rideSkeleton: {
      flex: 1,
      gap: 12,
    },
    rideSkeletonHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 48,
    },
    rideSkeletonCard: {
      marginHorizontal: 16,
      height: 132,
      gap: 9,
      justifyContent: 'center',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      paddingBottom: 10,
      backgroundColor: c.card,
    },
    backBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
    },
    headerTitle: {
      color: c.text,
      fontSize: 20,
      fontWeight: '800',
    },
    headerSubtitle: {
      color: c.textMuted,
      fontSize: 12,
      marginTop: 1,
    },
    mapBox: {
      height: 240,
      backgroundColor: c.mapBackground,
    },
    mapToggleBtn: {
      position: 'absolute',
      top: 10,
      right: 10,
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(15, 23, 42, 0.72)',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.28)',
    },
    content: {
      padding: 16,
      paddingBottom: 34,
      gap: 12,
    },
    statusCard: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      backgroundColor: c.card,
      borderRadius: 14,
      padding: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    statusDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      marginTop: 5,
      backgroundColor: c.success,
    },
    statusTitle: {
      color: c.text,
      fontSize: 17,
      fontWeight: '800',
    },
    statusBody: {
      color: c.textMuted,
      fontSize: 13,
      lineHeight: 18,
      marginTop: 3,
    },
    etaText: {
      color: c.primary,
      fontSize: 12.5,
      fontWeight: '800',
      marginTop: 5,
    },
    placeBox: {
      backgroundColor: c.card,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 12,
    },
    placeRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 9,
      paddingVertical: 10,
    },
    dot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      marginTop: 4,
    },
    placeBody: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    placeLabel: {
      color: c.textMuted,
      fontSize: 10.5,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    placeText: {
      color: c.text,
      fontSize: 14,
      fontWeight: '600',
      lineHeight: 19,
    },
    placeDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.border,
    },
    fareText: {
      color: c.text,
      fontSize: 17,
      fontWeight: '800',
    },
    navigateRow: {
      flexDirection: 'row',
      gap: 8,
    },
    navigateBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 10,
      borderRadius: 11,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    navigateText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
      flexShrink: 1,
    },
    fareHint: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
      marginTop: -6,
    },
    agreeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    agreeInput: {
      flex: 1,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: c.text,
      backgroundColor: c.inputBg,
    },
    agreeBtn: {
      backgroundColor: c.primary,
      borderRadius: 10,
      paddingHorizontal: 16,
      paddingVertical: 11,
      minWidth: 72,
      alignItems: 'center',
    },
    agreeBtnText: {
      color: c.onPrimary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    chatBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.primary,
      borderRadius: 12,
      paddingVertical: 14,
    },
    chatBtnText: {
      color: c.primary,
      fontSize: 14.5,
      fontWeight: '800',
    },
    primaryBtn: {
      backgroundColor: c.primary,
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: 'center',
    },
    primaryText: {
      color: c.onPrimary,
      fontSize: 14.5,
      fontWeight: '800',
    },
    cancelBtn: {
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: c.dangerSoft,
      alignItems: 'center',
    },
    cancelText: {
      color: c.danger,
      fontSize: 14,
      fontWeight: '800',
    },
    disabled: {
      opacity: 0.65,
    },
    muted: {
      color: c.textMuted,
      fontSize: 13,
    },
    cancelledWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 28,
      gap: 10,
    },
    cancelledIcon: {
      width: 74,
      height: 74,
      borderRadius: 37,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.dangerSoft,
      marginBottom: 4,
    },
    cancelledTitle: {
      color: c.text,
      fontSize: 24,
      fontWeight: '900',
    },
    cancelledBody: {
      color: c.textMuted,
      fontSize: 14,
      lineHeight: 20,
      textAlign: 'center',
      marginBottom: 6,
    },
    newRideBtn: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: c.primary,
      borderRadius: 15,
      paddingVertical: 15,
      shadowColor: c.shadow,
      shadowOpacity: 0.3,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 4,
    },
    newRideBtnText: {
      color: c.onPrimary,
      fontSize: 15.5,
      fontWeight: '900',
    },
  });
