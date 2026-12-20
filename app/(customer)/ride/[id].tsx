import { devLog } from '@/lib/logger';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { MapView } from '@/components/MapView';
import { RatingModal } from '@/components/RatingModal';
import { RealtimeDebugLine } from '@/components/RealtimeDebugLine';
import { RideContactCard } from '@/components/RideContactCard';
import { RideSafetyActions } from '@/components/RideSafetyActions';
import { useRealtimeDebug } from '@/hooks/useRealtimeDebug';
import { useTheme } from '@/lib/theme';
import { placeText } from '@/lib/contact';
import { haversineKm, type Coordinates } from '@/lib/location';
import { useRideLiveLocation } from '@/lib/rideLive';
import { fetchRideStartOtp } from '@/lib/rideOtp';
import { cancelRide } from '@/lib/rideActions';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { notifyRideCancelled } from '@/lib/rideSession';
import {
  EMPTY_DRIVER_SUMMARY,
  fetchRideDriverSummary,
  type RideDriverSummary,
} from '@/lib/rideShare';
import { routeBetween } from '@/lib/routing';
import { supabase } from '@/lib/supabase';
import type { Ride } from '@/store/rideStore';
import { useAuthStore } from '@/store/authStore';

const ACTIVE_STATUSES = ['accepted', 'arrived', 'in_progress'];
const FALLBACK_POLL_MS = 5000;
const STATUS_LABEL: Record<string, string> = {
  pending: 'Finding a nearby driver…',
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
  const [cancelling, setCancelling] = useState(false);
  const [ratingOpen, setRatingOpen] = useState(false);
  const [driverSummary, setDriverSummary] = useState<RideDriverSummary>(EMPTY_DRIVER_SUMMARY);
  const [route, setRoute] = useState<Coordinates[]>([]);
  const [routeInfo, setRouteInfo] = useState<{ km: number; minutes: number } | null>(null);
  const [startOtp, setStartOtp] = useState<string | null>(null);
  const [otpError, setOtpError] = useState('');
  const lastStatus = useRef<string | null>(null);
  const routeKey = useRef('');
  const {
    status: realtimeStatus,
    setStatus: setRealtimeStatus,
    lastEventAt,
    lastEventType,
    markEvent,
  } = useRealtimeDebug();

  useEffect(() => {
    if (!id) return;
    let mounted = true;
    let channel: RealtimeChannel | null = null;
    let terminal = false;
    const label = `customer-ride:${id}`;

    const applyRide = (row: Ride) => {
      if (!mounted) return;
      terminal = row.status === 'completed' || row.status === 'cancelled';
      setRide(previous => {
        if (!previous) return row;
        return JSON.stringify(previous) === JSON.stringify(row) ? previous : row;
      });
    };

    const loadRide = async () => {
      const { data, error } = await supabase.from('rides').select('*').eq('id', id).maybeSingle();
      if (!mounted) return;
      if (error) {
        devLog('[customer-ride] fallback fetch failed', error.message);
        return;
      }
      if (data) applyRide(data as Ride);
    };

    void loadRide();

    // Fallback: refresh the ride every 5 seconds while it is still active, so
    // status changes appear even when Realtime is unavailable.
    const poll = setInterval(() => {
      if (!terminal) void loadRide();
    }, FALLBACK_POLL_MS);

    void (async () => {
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
            logRealtimePayload(label, payload);
            const row = payload.new as Ride;
            if (row?.id) {
              applyRide(row);
              markEvent(payload.eventType ?? 'UPDATE');
            }
          },
        );
      channel = next;
      observeChannel(next, label, status => {
        if (mounted) setRealtimeStatus(status);
      });
    })();

    return () => {
      mounted = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [id, markEvent, setRealtimeStatus]);

  useEffect(() => {
    if (!ride?.driver_id) {
      setDriverSummary(EMPTY_DRIVER_SUMMARY);
      return;
    }
    let mounted = true;
    void fetchRideDriverSummary(ride.driver_id).then(summary => {
      if (mounted) setDriverSummary(summary);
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
    void fetchRideStartOtp(ride.id).then(result => {
      if (!active) return;
      setStartOtp(result.otp);
      setOtpError(result.error || '');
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
    active: isActive,
  });

  useEffect(() => {
    if (!ride) return;
    const previous = lastStatus.current;
    lastStatus.current = ride.status;
    if (ride.status === 'completed' && previous !== 'completed') setRatingOpen(true);
  }, [ride]);

  const pickup: Coordinates | null = ride
    ? { latitude: ride.pickup_lat, longitude: ride.pickup_lng }
    : null;
  const drop: Coordinates | null =
    ride && ride.drop_lat !== null && ride.drop_lng !== null
      ? { latitude: ride.drop_lat, longitude: ride.drop_lng }
      : null;

  // Follow the driver towards pickup, then follow the trip route to the drop.
  useEffect(() => {
    if (!ride || !pickup || !live.driver) {
      setRoute([]);
      setRouteInfo(null);
      routeKey.current = '';
      return;
    }
    const target = ride.status === 'in_progress' ? drop : pickup;
    if (!target) {
      setRoute([]);
      setRouteInfo(null);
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
        if (routeKey.current !== key) return;
        setRoute(result.coordinates);
        setRouteInfo({ km: result.distanceKm, minutes: result.durationMinutes });
      })
      .catch(() => {
        if (routeKey.current !== key) return;
        const km = haversineKm(origin, target);
        setRoute([]);
        setRouteInfo({ km, minutes: Math.max(1, Math.round(km / 0.45)) });
      });
  }, [ride, pickup, drop, live.driver]);

  // Cancellation clears local active-ride state + caches immediately, and the
  // dedicated cancelled state below appears for local, Realtime and polling
  // cancellations alike.
  useEffect(() => {
    if (ride?.id && ride.status === 'cancelled') notifyRideCancelled(ride.id);
  }, [ride?.id, ride?.status]);

  async function cancelActive() {
    if (!ride || cancelling) return;
    setCancelling(true);
    const { error } = await cancelRide(ride.id, 'customer_cancelled');
    setCancelling(false);
    if (error) {
      Alert.alert('Could not cancel ride', error);
      return;
    }
    notifyRideCancelled(ride.id);
    setRide(previous =>
      previous
        ? { ...previous, status: 'cancelled', cancelled_at: new Date().toISOString() }
        : previous,
    );
  }

  function confirmCancel() {
    if (!ride) return;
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
  }

  if (!ride) {
    return (
      <View style={[styles.screen, styles.center]}>
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.muted}>Loading ride…</Text>
      </View>
    );
  }

  if (ride.status === 'cancelled') {
    const driverCancelled = ride.cancel_reason === 'driver_cancelled';
    return (
      <View style={styles.screen}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable
            onPress={() => router.replace('/(customer)/home')}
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
              router.replace('/(customer)/home');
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
  const mapFitToken = [
    id,
    ride.driver_id ?? 'unassigned',
    live.driver ? 'driver-live' : 'waiting-driver',
    pickup ? `${pickup.latitude.toFixed(4)},${pickup.longitude.toFixed(4)}` : '',
    drop ? `${drop.latitude.toFixed(4)},${drop.longitude.toFixed(4)}` : '',
  ].join(':');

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
          <Text style={styles.headerTitle}>Your ride</Text>
          <Text numberOfLines={1} style={styles.headerSubtitle}>
            {statusText}
          </Text>
        </View>
      </View>

      <RealtimeDebugLine
        label="ride"
        status={realtimeStatus}
        lastEventAt={lastEventAt}
        lastEventType={lastEventType}
      />

      <View style={styles.mapBox}>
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
          />
        ) : null}
        {ride.status === 'pending' && (
          <View style={styles.pendingPill}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.pendingText}>Looking for a driver…</Text>
          </View>
        )}
      </View>

      <RideContactCard rideId={id} />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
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
            ? `Agreed fare: PKR ${Number(ride.agreed_fare).toFixed(0)}`
            : 'Fare: Negotiable in chat'}
        </Text>
        <Text style={styles.fareHint}>
          {ride.agreed_fare !== null && ride.agreed_fare !== undefined
            ? 'This is the price recorded by your driver after your chat. Pay it directly as agreed.'
            : `Chat with ${driverName || 'your driver'} to agree the price. Route distance is only an estimate.`}
        </Text>

        <Pressable
          onPress={() => router.push(`/(customer)/ride/${id}/chat`)}
          accessibilityRole="button"
          accessibilityLabel="Open ride chat"
          style={styles.chatBtn}
        >
          <Ionicons name="chatbubbles-outline" size={18} color={colors.onPrimary} />
          <Text style={styles.chatBtnText}>Open chat / negotiate</Text>
        </Pressable>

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
