import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { FloatingCarMenu } from '@/components/FloatingCarMenu';
import { MapView } from '@/components/MapView';
import { RatingModal } from '@/components/RatingModal';
import { RideOfferThreadList } from '@/components/RideOfferThreadList';
import { RealtimeDebugLine } from '@/components/RealtimeDebugLine';
import { SkeletonBlock, SkeletonCard } from '@/components/Skeleton';
import { RideContactCard } from '@/components/RideContactCard';
import { RideSafetyActions } from '@/components/RideSafetyActions';
import { useRealtimeDebugActions } from '@/hooks/useRealtimeDebug';
import { useFocusedState } from '@/hooks/useFocusedState';
import { notifyLocal } from '@/lib/notify';
import { claimRideAcceptanceAnnouncement } from '@/lib/rideAcceptanceNotice';
import { formatPkr } from '@/lib/rideBidding';
import { useTheme } from '@/lib/theme';
import { placeText } from '@/lib/contact';
import { storePendingFavouriteDrop } from '@/lib/favourites';
import { haversineKm, type Coordinates } from '@/lib/location';
import { useRideLiveLocation } from '@/lib/rideLive';
import { fetchRideStartOtp } from '@/lib/rideOtp';
import { cancelRide } from '@/lib/rideActions';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import {
  forgetRideCancelled,
  notifyRideCancelled,
  notifyRideRefresh,
} from '@/lib/rideSession';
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
const SEARCH_SAFETY_TIMEOUT_MS = 15000;
const STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting for a driver to accept…',
  accepted: 'Driver accepted your ride',
  arrived: 'Driver has arrived',
  in_progress: 'Ride started',
  completed: 'Ride completed',
  cancelled: 'Ride cancelled',
};

export default function CustomerRide() {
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
  const [cancelling, setCancelling] = useState(false);
  const [ratingOpen, setRatingOpen] = useState(false);
  const [driverSummary, setDriverSummary] = useState<RideDriverSummary>(EMPTY_DRIVER_SUMMARY);
  const [route, setRoute] = useState<Coordinates[]>([]);
  const [routeInfo, setRouteInfo] = useState<{ km: number; minutes: number } | null>(null);
  const [startOtp, setStartOtp] = useState<string | null>(null);
  const [otpError, setOtpError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [searchTimedOut, setSearchTimedOut] = useState(false);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [mapResizeTick, setMapResizeTick] = useState(0);
  const mapHeightAnim = useRef(new Animated.Value(0)).current;
  const lastStatus = useRef<string | null>(null);
  const routeKey = useRef('');
  const mountedRef = useRef(true);
  const cancellingRef = useRef(false);
  const { setStatus: setRealtimeStatus, markEvent } = useRealtimeDebugActions('ride');
  useRegisterRideScreenMounted();
  const focused = useFocusedState();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Polling + Realtime stay alive together. searchAttempt re-runs this effect
  // when the customer taps Retry after the 15s searching safety timeout.
  useFocusEffect(
    useCallback(() => {
    if (!id) return;
    let mounted = true;
    let channel: RealtimeChannel | null = null;
    let terminal = false;
    const label = `customer-ride:${id}`;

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
        // A Realtime event arrived while this request was in flight: its row
        // is newer than the poll snapshot.
        if (realtimeStampRef.current > startedAt) return;
        if (error) {
          devLog('[customer-ride] fallback fetch failed', error.message);
          setLoadError(previous => previous || error.message || 'Could not load your ride.');
          return;
        }
        if (data) {
          setLoadError('');
          applyRide(data as Ride);
        }
      } catch (error) {
        if (!mounted) return;
        devLog(
          '[customer-ride] fallback fetch failed',
          error instanceof Error ? error.message : String(error),
        );
        setLoadError(previous => previous || 'Could not load your ride. Check your connection.');
      }
    };

    setLoadError('');
    void loadRide();

    // Fallback: refresh the ride every 5 seconds while it is still active, so
    // status changes appear even when Realtime is unavailable.
    const poll = setInterval(() => {
      if (!terminal) void loadRide();
    }, FALLBACK_POLL_MS);

    void (async () => {
      try {
        // 1) Resolve the session and set the Realtime access token BEFORE
        //    creating/subscribing the channel, otherwise RLS is skipped and all
        //    postgres_changes events are silently dropped.
        const authed = await ensureRealtimeAuth(label);
        if (!mounted) return;
        if (!authed) {
          setRealtimeStatus('CHANNEL_ERROR');
          return;
        }
        // 2) Only now create the channel and subscribe.
        const next = supabase
          .channel(`ride-db-${id}`)
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${id}` },
            payload => {
              if (!mounted) return;
              realtimeStampRef.current = Date.now();
              logRealtimePayload(label, payload);
              const row = payload.new as Ride;
              if (row?.id) {
                setLoadError('');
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
          '[customer-ride] realtime subscribe failed',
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
    }, [id, markEvent, setRideState, setRealtimeStatus, searchAttempt]),
  );

  useEffect(() => {
    if (!ride?.driver_id) {
      setDriverSummary(EMPTY_DRIVER_SUMMARY);
      return;
    }
    let mounted = true;
    void fetchRideDriverSummary(ride.driver_id)
      .then(summary => {
        if (mounted) setDriverSummary(summary);
      })
      .catch(error => {
        devLog(
          '[customer-ride] driver summary failed',
          error instanceof Error ? error.message : String(error),
        );
      });
    return () => {
      mounted = false;
    };
  }, [ride?.driver_id]);

  const driverName = driverSummary.name;

  const isActive = Boolean(ride && ACTIVE_STATUSES.includes(ride.status));

  useEffect(() => {
    if (!ride?.id || !user?.id) {
      setStartOtp(null);
      setOtpError('');
      return;
    }
    if (ride.status !== 'accepted' && ride.status !== 'arrived') {
      setStartOtp(null);
      setOtpError('');
      return;
    }
    let active = true;
    void fetchRideStartOtp(ride.id)
      .then(result => {
        if (!active) return;
        setStartOtp(result.otp);
        setOtpError(result.error || '');
      })
      .catch(error => {
        if (!active) return;
        devLog(
          '[customer-ride] start OTP fetch failed',
          error instanceof Error ? error.message : String(error),
        );
        setStartOtp(null);
        setOtpError('Could not load the ride start code. Retry by reopening this ride.');
      });
    return () => {
      active = false;
    };
  }, [ride?.id, ride?.status, user?.id]);
  const live = useRideLiveLocation({
    rideId: id,
    role: 'customer',
    userId: user?.id,
    driverId: ride?.driver_id ?? null,
    active: focused && isActive,
  });

  useEffect(() => {
    if (!ride) return;
    const previous = lastStatus.current;
    lastStatus.current = ride.status;
    if (ride.status === 'completed' && previous !== 'completed') setRatingOpen(true);
    if (
      ride.status === 'accepted' &&
      previous === 'pending' &&
      claimRideAcceptanceAnnouncement(ride.id)
    ) {
      const hasFare = ride.agreed_fare !== null && ride.agreed_fare !== undefined;
      const title = hasFare
        ? `Driver accepted PKR ${formatPkr(ride.agreed_fare)}`
        : 'Driver accepted your ride';
      Alert.alert(title, hasFare ? 'Agreed fare is locked. Contact and live location are unlocked.' : 'Your driver is heading to pickup.');
      void notifyLocal(title, hasFare ? 'Agreed fare locked. Open the ride to see contact and live location.' : 'Your driver is heading to pickup.');
    }
  }, [ride]);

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

  // Follow the driver towards pickup, then follow the trip route to the drop.
  // While pending there is no driver location yet: clear once without creating
  // a new []/object every render (which previously looped and froze the JS thread).
  useEffect(() => {
    if (!ride || !pickup || !live.driver) {
      routeKey.current = '';
      setRoute(previous => (previous.length === 0 ? previous : []));
      setRouteInfo(previous => (previous === null ? previous : null));
      return;
    }
    const target = ride.status === 'in_progress' ? drop : pickup;
    if (!target) {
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

  // Cancellation clears local active-ride state + caches immediately, and the
  // dedicated cancelled state below appears for local, Realtime and polling
  // cancellations alike.
  useEffect(() => {
    if (ride?.id && ride.status === 'cancelled') notifyRideCancelled(ride.id);
  }, [ride?.id, ride?.status]);

  // Safety timeout: a pending search never hangs silently. After ~15s show
  // Retry / Cancel actions while polling + Realtime keep running.
  useEffect(() => {
    if (ride?.status !== 'pending') {
      setSearchTimedOut(false);
      return;
    }
    setSearchTimedOut(false);
    const timer = setTimeout(() => {
      if (mountedRef.current) setSearchTimedOut(true);
    }, SEARCH_SAFETY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [ride?.id, ride?.status, searchAttempt]);

  const goHome = useCallback(() => {
    router.replace('/(customer)/home');
  }, []);

  const retrySearch = useCallback(() => {
    setLoadError('');
    setSearchTimedOut(false);
    setSearchAttempt(value => value + 1);
  }, []);

  const cancelActive = useCallback(async () => {
    if (!ride || cancellingRef.current) return;
    const targetId = ride.id;
    cancellingRef.current = true;
    setCancelling(true);
    // Optimistically clear local state/caches and leave immediately; the RPC
    // result is handled in the background so Cancel always responds at once.
    notifyRideCancelled(targetId);
    const previous = rideRef.current;
    setRideState(
      previous && previous.id === targetId
        ? {
            ...previous,
            status: 'cancelled',
            cancelled_at: new Date().toISOString(),
            cancel_reason: 'customer_cancelled',
          }
        : previous,
    );
    router.replace('/(customer)/home');
    try {
      const { error } = await cancelRide(targetId, 'customer_cancelled');
      if (error) {
        // Roll back the optimistic cancellation so DB-authoritative state wins.
        forgetRideCancelled(targetId);
        notifyRideRefresh();
        Alert.alert('Could not cancel ride', error);
      }
    } catch (error) {
      forgetRideCancelled(targetId);
      notifyRideRefresh();
      Alert.alert(
        'Could not cancel ride',
        error instanceof Error && error.message ? error.message : 'Please try again.',
      );
    } finally {
      cancellingRef.current = false;
      if (mountedRef.current) setCancelling(false);
    }
  }, [ride]);

  const confirmCancel = useCallback(() => {
    if (!ride || cancellingRef.current) return;
    const pending = ride.status === 'pending';
    Alert.alert(
      pending ? 'Cancel ride request?' : 'Cancel active ride?',
      pending
        ? 'Drivers will stop seeing this request. You can book again afterwards.'
        : 'Your driver will be notified immediately and the ride will be cancelled.',
      [
        { text: 'Keep ride', style: 'cancel' },
        {
          text: pending ? 'Cancel request' : 'Cancel ride',
          style: 'destructive',
          onPress: () => void cancelActive(),
        },
      ],
    );
  }, [ride, cancelActive]);

  // Hardware Back: return to Home cleanly (including while searching); modal
  // and other unhandled cases return false so they can handle the press.
  const handleBack = useCallback(() => {
    if (cancellingRef.current) return true;
    if (ratingOpen) return false;
    goHome();
    return true;
  }, [goHome, ratingOpen]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', handleBack);
      return () => sub.remove();
    }, [handleBack]),
  );

  if (!ride) {
    return (
      <View style={[styles.screen, styles.center]}>
        {loadError ? (
          <>
            <Ionicons name="cloud-offline-outline" size={34} color={colors.textMuted} />
            <Text style={styles.loadErrorText}>Could not load your ride</Text>
            <Text style={styles.muted}>{loadError}</Text>
            <View style={styles.loadActions}>
              <Pressable
                onPress={retrySearch}
                accessibilityRole="button"
                accessibilityLabel="Retry loading your ride"
                style={styles.retryBtn}
              >
                <Text style={styles.retryBtnText}>Retry</Text>
              </Pressable>
              <Pressable
                onPress={goHome}
                accessibilityRole="button"
                accessibilityLabel="Back to Home"
                style={styles.homeBtn}
              >
                <Text style={styles.homeBtnText}>Back to Home</Text>
              </Pressable>
            </View>
          </>
        ) : (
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
        )}
      </View>
    );
  }

  if (ride.status === 'cancelled') {
    const driverCancelled = ride.cancel_reason === 'driver_cancelled';
    return (
      <View style={styles.screen}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable
            onPress={goHome}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Back to Home"
            style={styles.backBtn}
          >
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Your ride</Text>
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
            {driverCancelled
              ? 'Your driver cancelled this ride. You can book another ride right away.'
              : 'This ride was cancelled and no longer blocks new bookings.'}
          </Text>
          <Pressable
            onPress={() => {
              notifyRideCancelled(ride.id);
              goHome();
            }}
            accessibilityRole="button"
            accessibilityLabel="Book New Ride"
            style={styles.newRideBtn}
          >
            <Ionicons name="car-sport" size={18} color={colors.onPrimary} />
            <Text style={styles.newRideBtnText}>Book New Ride</Text>
          </Pressable>
          <Text style={styles.cancelledHint}>
            Cleared your active ride. Home is ready for a fresh booking.
          </Text>
        </View>
      </View>
    );
  }

  const statusText = STATUS_LABEL[ride.status] || ride.status.replace('_', ' ');
  const mapCenter = live.driver ?? pickup ?? drop ?? undefined;
  const distanceToPickup =
    live.driver && pickup ? haversineKm(live.driver, pickup) : null;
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
          onPress={goHome}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Your ride</Text>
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
              outputRange: [240, 360],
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
            route={route.length > 1 ? route : undefined}
            fit
            fitToken={mapFitToken}
            recenter={false}
            mapDark={isDark}
            mapBackground={colors.mapBackground}
            invalidateKey={`${mapExpanded ? 'big' : 'small'}-${mapResizeTick}`}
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
        {ride.status === 'pending' && (
          <View style={styles.pendingPill}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.pendingText}>Waiting for driver confirmation…</Text>
          </View>
        )}
      </Animated.View>

      <RideContactCard rideId={id} />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 34 }]}
        showsVerticalScrollIndicator={false}
      >
        {ride.status === 'pending' && searchTimedOut ? (
          <View style={styles.timeoutCard}>
            <View style={styles.timeoutHeader}>
              <Ionicons name="time-outline" size={19} color={colors.warning} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.timeoutTitle}>No driver has accepted yet</Text>
                <Text style={styles.timeoutBody}>
                  Your request is still live. Keep chatting in driver chats above to agree a fare,
                  or refresh/cancel and book again.
                </Text>
              </View>
            </View>
            <View style={styles.timeoutActions}>
              <Pressable
                onPress={retrySearch}
                accessibilityRole="button"
                accessibilityLabel="Refresh driver search"
                style={[styles.timeoutBtn, styles.timeoutRetry]}
              >
                <Ionicons name="refresh" size={15} color={colors.primary} />
                <Text style={styles.timeoutRetryText}>Refresh</Text>
              </Pressable>
              <Pressable
                disabled={cancelling}
                onPress={confirmCancel}
                accessibilityRole="button"
                accessibilityLabel="Cancel ride request"
                style={[styles.timeoutBtn, styles.timeoutCancel, cancelling && styles.disabled]}
              >
                <Text style={styles.timeoutCancelText}>
                  {cancelling ? 'Cancelling…' : 'Cancel search'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {ride.status === 'pending' ? (
          <View style={{ marginBottom: 12 }}>
            <RideOfferThreadList rideId={id} />
          </View>
        ) : null}

        <View style={styles.statusCard}>
          <View style={[styles.statusDot, ride.status === 'completed' && styles.statusDone]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.statusTitle}>{statusText}</Text>
            <Text style={styles.statusBody}>
              {ride.status === 'pending'
                ? 'Drivers near you can see this request. You can chat to agree the fare.'
                : ride.status === 'completed'
                  ? 'Thanks for riding with Dera Ride. Please rate your driver.'
                  : ride.status === 'cancelled'
                    ? 'This ride was cancelled.'
                    : live.driver
                      ? distanceToPickup !== null && ride.status !== 'in_progress'
                        ? `Driver is ${distanceToPickup.toFixed(1)} km from your pickup point.`
                        : 'Your driver is sharing live location.'
                      : 'Waiting for your driver to share live location…'}
            </Text>
            {isActive && routeInfo ? (
              <Text style={styles.etaText}>
                {ride.status === 'in_progress'
                  ? `Driver ~${routeInfo.minutes} min to drop · ${routeInfo.km.toFixed(1)} km`
                  : `Driver ~${routeInfo.km.toFixed(1)} km away · ~${routeInfo.minutes} min to pickup`}
              </Text>
            ) : null}
          </View>
        </View>

        {ride.status === 'accepted' || ride.status === 'arrived' ? (
          <View style={styles.otpCard}>
            <View style={styles.otpIconWrap}>
              <Ionicons name="key-outline" size={19} color={colors.primary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.otpTitle}>Ride start OTP</Text>
              {startOtp ? (
                <>
                  <Text selectable style={styles.otpText}>
                    Share this code with driver before starting:{' '}
                    <Text style={styles.otpCode}>{startOtp}</Text>
                  </Text>
                  <Text style={styles.otpHint}>
                    Only share this 4-digit code once your driver has arrived and you are ready to
                    start the ride.
                  </Text>
                </>
              ) : otpError ? (
                <Text style={styles.otpError}>{otpError}</Text>
              ) : (
                <Text style={styles.otpHint}>Loading your start code…</Text>
              )}
            </View>
          </View>
        ) : null}

        {['pending', 'accepted', 'arrived', 'in_progress'].includes(ride.status) ? (
          <RideSafetyActions ride={ride} driver={driverSummary} statusLabel={statusText} />
        ) : null}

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

        <Text style={styles.fareText}>
          {ride.agreed_fare !== null && ride.agreed_fare !== undefined
            ? `Agreed Fare: PKR ${formatPkr(ride.agreed_fare)}`
            : ride.status === 'pending'
              ? 'Fare: not locked yet'
              : 'Fare: to be agreed'}
        </Text>
        <Text style={styles.fareHint}>
          {ride.agreed_fare !== null && ride.agreed_fare !== undefined
            ? 'This fare was locked when the deal was mutually accepted. Pay it directly as agreed.'
            : ride.status === 'pending'
              ? 'Open a driver chat above to agree a price. The fare is locked only after you accept.'
              : `Agree the price in chat with ${driverName || 'your driver'}. Route distance is only an estimate.`}
        </Text>

        {['accepted', 'arrived', 'in_progress', 'completed'].includes(ride.status) ? (
          <Pressable
            onPress={() => router.push(`/(customer)/ride/${id}/chat`)}
            accessibilityRole="button"
            accessibilityLabel="Open ride chat"
            style={styles.chatBtn}
          >
            <Ionicons name="chatbubbles-outline" size={18} color={colors.onPrimary} />
            <Text style={styles.chatBtnText}>Open ride chat (text & voice)</Text>
          </Pressable>
        ) : null}

        {['pending', 'accepted', 'arrived', 'in_progress'].includes(ride.status) && (
          <Pressable
            disabled={cancelling}
            onPress={confirmCancel}
            accessibilityRole="button"
            accessibilityLabel={ride.status === 'pending' ? 'Cancel ride request' : 'Cancel ride'}
            style={[styles.cancelBtn, cancelling && styles.disabled]}
          >
            <Text style={styles.cancelText}>
              {cancelling
                ? 'Cancelling…'
                : ride.status === 'pending'
                  ? 'Cancel ride request'
                  : 'Cancel ride'}
            </Text>
          </Pressable>
        )}

        {ride.status === 'completed' && (
          <Pressable
            onPress={() => setRatingOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Rate your driver"
            style={styles.rateBtn}
          >
            <Ionicons name="star" size={17} color={colors.warning} />
            <Text style={styles.rateText}>Rate your driver</Text>
          </Pressable>
        )}
      </ScrollView>

      {ride.status === 'pending' && (
        <View style={[styles.searchFooter, { paddingBottom: Math.max(insets.bottom, 10) + 6 }]}>
          <Text style={styles.searchFooterHint}>Searching for a nearby driver...</Text>
          <Pressable
            disabled={cancelling}
            onPress={confirmCancel}
            accessibilityRole="button"
            accessibilityLabel="Cancel search and ride request"
            style={[styles.searchFooterBtn, cancelling && styles.disabled]}
          >
            <Ionicons name="close-circle-outline" size={18} color={colors.onPrimary} />
            <Text style={styles.searchFooterBtnText}>
              {cancelling ? 'Cancelling…' : 'Cancel search'}
            </Text>
          </Pressable>
        </View>
      )}

      <FloatingCarMenu
        role="customer"
        userId={user?.id}
        currentDrop={
          drop
            ? { address: ride.drop_address || '', city: ride.drop_city || '', coords: { latitude: drop.latitude, longitude: drop.longitude } }
            : { address: ride.drop_address || '', city: ride.drop_city || '', coords: null }
        }
        onPickDrop={place => {
          if (user?.id) {
            void storePendingFavouriteDrop(user.id, place).then(() => {
              router.push('/(customer)/home');
            });
          }
        }}
      />

      <RatingModal
        visible={ratingOpen}
        rideId={id}
        driverId={ride.driver_id}
        driverName={driverName}
        onClose={() => setRatingOpen(false)}
        onSubmitted={() => setRatingOpen(false)}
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
      width: '100%',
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
    pendingPill: {
      position: 'absolute',
      left: 16,
      right: 16,
      bottom: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      backgroundColor: c.card,
      borderRadius: 20,
      paddingVertical: 8,
    },
    pendingText: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    scroll: {
      flex: 1,
    },
    content: {
      padding: 16,
      paddingBottom: 34,
      gap: 12,
    },
    searchFooter: {
      paddingHorizontal: 16,
      paddingTop: 10,
      gap: 7,
      backgroundColor: c.card,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    searchFooterHint: {
      color: c.textMuted,
      fontSize: 12,
      fontWeight: '600',
      textAlign: 'center',
    },
    searchFooterBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      backgroundColor: c.danger,
      borderRadius: 13,
      paddingVertical: 14,
    },
    searchFooterBtnText: {
      color: c.onPrimary,
      fontSize: 15,
      fontWeight: '800',
    },
    timeoutCard: {
      backgroundColor: c.warningSoft,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.warning,
      padding: 14,
      gap: 10,
    },
    timeoutHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 9,
    },
    timeoutTitle: {
      color: c.text,
      fontSize: 14.5,
      fontWeight: '800',
    },
    timeoutBody: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 17,
      marginTop: 2,
    },
    timeoutActions: {
      flexDirection: 'row',
      gap: 9,
    },
    timeoutBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 11,
      borderRadius: 11,
    },
    timeoutRetry: {
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.primary,
    },
    timeoutRetryText: {
      color: c.primary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    timeoutCancel: {
      backgroundColor: c.danger,
    },
    timeoutCancelText: {
      color: c.onPrimary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    loadErrorText: {
      color: c.text,
      fontSize: 17,
      fontWeight: '800',
      marginTop: 4,
    },
    loadActions: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 8,
    },
    retryBtn: {
      paddingHorizontal: 20,
      paddingVertical: 11,
      borderRadius: 11,
      backgroundColor: c.primary,
    },
    retryBtnText: {
      color: c.onPrimary,
      fontSize: 14,
      fontWeight: '800',
    },
    homeBtn: {
      paddingHorizontal: 20,
      paddingVertical: 11,
      borderRadius: 11,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    homeBtnText: {
      color: c.text,
      fontSize: 14,
      fontWeight: '700',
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
    statusDone: {
      backgroundColor: c.primary,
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
    otpCard: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      backgroundColor: c.card,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: c.primary,
    },
    otpIconWrap: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    otpTitle: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    otpText: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '700',
      lineHeight: 19,
      marginTop: 2,
    },
    otpCode: {
      color: c.primary,
      fontSize: 20,
      fontWeight: '900',
      letterSpacing: 3,
    },
    otpHint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
      marginTop: 3,
    },
    otpError: {
      color: c.danger,
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 17,
      marginTop: 2,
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
    fareHint: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
      marginTop: -6,
    },
    chatBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      backgroundColor: c.primary,
      borderRadius: 12,
      paddingVertical: 14,
    },
    chatBtnText: {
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
      fontWeight: '700',
    },
    disabled: {
      opacity: 0.6,
    },
    rateBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: c.warningSoft,
      borderWidth: 1,
      borderColor: c.warning,
    },
    rateText: {
      color: c.warning,
      fontSize: 14,
      fontWeight: '800',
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
    cancelledHint: {
      color: c.textMuted,
      fontSize: 12,
      textAlign: 'center',
    },
  });
