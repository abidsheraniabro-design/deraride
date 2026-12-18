import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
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
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CustomerActiveRideCard } from '@/components/CustomerActiveRideCard';
import { MapView } from '@/components/MapView';
import { ScenicHero } from '@/components/ScenicBackdrop';
import {
  EMPTY_PLACE,
  LocationPicker,
  type PlaceValue,
} from '@/components/LocationPicker';
import { useCustomerActiveRide } from '@/hooks/useCustomerActiveRide';
import { isValidPakistaniMobile, placeText } from '@/lib/contact';
import { reverseGeocodeDetails } from '@/lib/geocoding';
import { getCurrentLocation, type Coordinates } from '@/lib/location';
import { ACTIVE_RIDE_STATUSES, cancelRide } from '@/lib/rideActions';
import { subscribeRideCancelled } from '@/lib/rideSession';
import { routeBetween } from '@/lib/routing';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

// Fallback map centre (Dera Murad Jamali) until GPS or a manual pickup is set.
const DEFAULT_MAP_CENTER: Coordinates = { latitude: 28.5466, longitude: 68.2231 };

export default function Home() {
  const user = useAuthStore(s => s.session?.user);
  const profile = useAuthStore(s => s.profile);
  const insets = useSafeAreaInsets();
  const [pickup, setPickup] = useState<PlaceValue>(EMPTY_PLACE);
  const [drop, setDrop] = useState<PlaceValue>(EMPTY_PLACE);
  const [mapTarget, setMapTarget] = useState<'pickup' | 'drop'>('drop');
  const [gpsBusy, setGpsBusy] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [route, setRoute] = useState<Coordinates[]>([]);
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [routing, setRouting] = useState(false);
  const [booking, setBooking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [bookingNotice, setBookingNotice] = useState('');
  const mounted = useRef(true);
  const routeSeq = useRef(0);
  const tapSeq = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const BOOK_COOLDOWN_SECONDS = 12;
  const {
    ride: activeRide,
    driver: activeDriver,
    cancelling: cancellingRide,
    cancel: cancelActiveRide,
    refresh: refreshActiveRide,
  } = useCustomerActiveRide(user?.id);

  // Re-check active rides whenever Home regains focus (for example after a
  // cancellation on another screen) and reset booking UI on every cancellation.
  useFocusEffect(
    useCallback(() => {
      void refreshActiveRide();
    }, [refreshActiveRide]),
  );

  useEffect(
    () =>
      subscribeRideCancelled(() => {
        if (!mounted.current) return;
        setBooking(false);
        setCooldown(0);
        setBookingNotice('Ride cancelled. You can book a new ride now.');
        void refreshActiveRide();
      }),
    [refreshActiveRide],
  );

  const cancelFromHome = useCallback(
    async (rideId?: string) => {
      const error = await cancelActiveRide(rideId);
      if (error) return error;
      if (mounted.current) {
        setBooking(false);
        setCooldown(0);
        setBookingNotice('Ride cancelled. You can book a new ride now.');
      }
      await refreshActiveRide();
      router.replace('/(customer)/home');
      return null;
    },
    [cancelActiveRide, refreshActiveRide],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      routeSeq.current += 1;
      tapSeq.current += 1;
      if (focusTimer.current) clearTimeout(focusTimer.current);
    };
  }, []);

  // Keep the focused search input (and the suggestion list under it) above
  // the keyboard by scrolling it to the top of the remaining viewport.
  const scrollInputAboveKeyboard = useCallback((input: TextInput | null) => {
    if (!input) return;
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(input);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 230, true);
      }
    }, 280);
  }, []);

  function promptActiveRide(rideId?: string | null) {
    const targetId = rideId || activeRide?.id;
    Alert.alert(
      'You already have an active ride',
      'Track your current ride or cancel it before booking another.',
      [
        {
          text: 'View Active Ride',
          onPress: () => {
            if (targetId) router.push(`/(customer)/ride/${targetId}`);
          },
        },
        {
          text: 'Cancel Ride',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const error = await cancelFromHome(targetId ?? undefined);
              if (error) Alert.alert('Could not cancel ride', error);
            })();
          },
        },
      ],
    );
  }

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const loadPickupFromGps = useCallback(async () => {
    setGpsBusy(true);
    setLocationError('');
    try {
      const current = await getCurrentLocation();
      if (!mounted.current) return;
      let address = `Lat ${current.latitude.toFixed(5)}, Lng ${current.longitude.toFixed(5)}`;
      let city = '';
      try {
        const details = await reverseGeocodeDetails(current);
        if (details.displayName) address = details.displayName;
        city = details.city;
      } catch {
        // Coordinates alone are still a valid pickup address.
      }
      if (!mounted.current) return;
      setPickup({ address, city, coords: current, source: 'gps' });
    } catch (error) {
      if (!mounted.current) return;
      setLocationError(
        error instanceof Error
          ? error.message
          : 'Location unavailable. Choose pickup from search, a city chip, or the map instead.',
      );
    } finally {
      if (mounted.current) setGpsBusy(false);
    }
  }, []);

  // Pickup defaults to GPS auto-detect and stays editable afterwards.
  useEffect(() => {
    void loadPickupFromGps();
  }, [loadPickupFromGps]);

  async function handleMapTap(location: Coordinates) {
    const target = mapTarget;
    tapSeq.current += 1;
    const mine = tapSeq.current;
    let addressText = `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`;
    let city = '';
    try {
      const details = await reverseGeocodeDetails(location);
      if (details.displayName) addressText = details.displayName;
      city = details.city;
    } catch {
      // Keep the coordinate label when reverse geocoding is unavailable.
    }
    if (!mounted.current || tapSeq.current !== mine) return;
    const place: PlaceValue = { address: addressText, city, coords: location, source: 'map' };
    if (target === 'pickup') {
      setPickup(place);
      setMapTarget('drop');
    } else {
      setDrop(place);
    }
  }

  // Route + distance are still used for the map line and ETA. Price is always
  // agreed in chat, so there is deliberately no auto-calculated fare here.
  useEffect(() => {
    const from = pickup.coords;
    const to = drop.coords;
    routeSeq.current += 1;
    const mine = routeSeq.current;
    if (!from || !to) {
      setRoute([]);
      setDistanceKm(null);
      setRouting(false);
      return;
    }
    setRouting(true);
    setDistanceKm(null);
    void routeBetween(from, to)
      .then(result => {
        if (!mounted.current || routeSeq.current !== mine) return;
        setRoute(result.coordinates);
        setDistanceKm(result.distanceKm);
      })
      .catch(error => {
        if (!mounted.current || routeSeq.current !== mine) return;
        setRoute([]);
        setDistanceKm(null);
        devLog('[customer-home] route unavailable', error);
      })
      .finally(() => {
        if (mounted.current && routeSeq.current === mine) setRouting(false);
      });
  }, [pickup.coords, drop.coords]);

  const phoneOk = isValidPakistaniMobile(profile?.phone);
  const photoOk = Boolean(profile?.avatar_url);
  const profileComplete = phoneOk && photoOk;
  const hasCustomDrop = Boolean(drop.address.trim()) && !drop.coords;
  const mapCenter = pickup.coords ?? drop.coords ?? DEFAULT_MAP_CENTER;

  async function book() {
    if (!user || booking || cooldown > 0) return;
    if (activeRide) {
      promptActiveRide(activeRide.id);
      return;
    }
    if (!pickup.coords) {
      Alert.alert(
        'Pickup required',
        'Set pickup with GPS, a search suggestion, a city chip, or by tapping the map.',
      );
      return;
    }
    if (!drop.address.trim()) {
      Alert.alert('Destination required', 'Search an address, choose a city chip, or tap the map for your drop.');
      return;
    }
    if (!profileComplete) {
      const detail =
        !phoneOk && !photoOk
          ? 'Add a profile photo and a valid Pakistani mobile number (03XXXXXXXXX or +92XXXXXXXXXX) before booking.'
          : !phoneOk
            ? 'Add a valid Pakistani mobile number (03XXXXXXXXX or +92XXXXXXXXXX) before booking.'
            : 'Add a profile photo before booking so your driver can recognise you.';
      Alert.alert('Complete your profile to book', detail, [
        { text: 'Not now', style: 'cancel' },
        { text: 'Complete profile', onPress: () => router.push('/(customer)/profile') },
      ]);
      return;
    }
    setBooking(true);
    setBookingNotice('');
    let booked = false;
    try {
      // book_ride enforces one pending ride per customer atomically and
      // returns the created ride (as an object or a single-row array).
      const bookingArgs = {
        p_pickup_lat: pickup.coords.latitude,
        p_pickup_lng: pickup.coords.longitude,
        p_pickup_address: pickup.address,
        p_pickup_city: pickup.city || null,
        p_drop_lat: drop.coords ? drop.coords.latitude : null,
        p_drop_lng: drop.coords ? drop.coords.longitude : null,
        p_drop_address: drop.address.trim(),
        p_drop_city: drop.city || null,
        p_distance_km: distanceKm,
        p_fare: null,
        p_fare_negotiable: true,
      };
      const placeBooking = () => supabase.rpc('book_ride', bookingArgs);
      let { data, error } = await placeBooking();
      if (!mounted.current) return;

      if (error) {
        const flat = `${error.code || ''} ${error.message || ''}`;
        const duplicate =
          /one_pending_ride_per_customer|duplicate key|already have a pending ride|already have an active ride/i.test(
            flat,
          );
        // Migration 0010 replaces a stale pending ride inside book_ride. For
        // projects that have not applied it yet, cancel the stale pending row
        // and retry once so a cancelled/stuck request can never block booking.
        if (duplicate) {
          const { data: existing } = await supabase
            .from('rides')
            .select('id,status')
            .eq('customer_id', user.id)
            .in('status', ACTIVE_RIDE_STATUSES)
            .order('created_at', { ascending: false })
            .limit(1);
          if (!mounted.current) return;
          const stale = existing?.[0] as { id?: string; status?: string } | undefined;
          if (stale?.id && stale.status === 'pending') {
            const cancelResult = await cancelRide(stale.id, 'customer_cancelled');
            if (!mounted.current) return;
            if (!cancelResult.error) {
              const retry = await placeBooking();
              if (!mounted.current) return;
              data = retry.data;
              error = retry.error;
            }
          }
        }
      }

      if (error) {
        const flat = `${error.code || ''} ${error.message || ''}`;
        const duplicate =
          /one_pending_ride_per_customer|duplicate key|already have a pending ride|already have an active ride/i.test(
            flat,
          );
        const missingMigration = /could not find the function|PGRST202|schema cache/i.test(flat);
        if (duplicate) {
          const { data: existing } = await supabase
            .from('rides')
            .select('id')
            .eq('customer_id', user.id)
            .in('status', ACTIVE_RIDE_STATUSES)
            .order('created_at', { ascending: false })
            .limit(1);
          if (!mounted.current) return;
          void refreshActiveRide();
          promptActiveRide((existing?.[0] as { id?: string } | undefined)?.id ?? null);
          return;
        }
        Alert.alert(
          'Booking failed',
          missingMigration
            ? 'The database is missing the updated book_ride function. Run supabase/migrations/0007_live_location_ratings.sql and supabase/migrations/0010_booking_resilience.sql in the Supabase SQL editor, then try again.'
            : error.message,
        );
        return;
      }

      const ride = Array.isArray(data) ? data[0] : data;
      const rideId = ride && typeof ride === 'object' ? (ride as { id?: string }).id : undefined;
      if (!rideId) {
        Alert.alert('Booking failed', 'No ride was returned. Please try again.');
        return;
      }
      booked = true;
      router.push(`/(customer)/ride/${rideId}`);
    } catch (error) {
      if (mounted.current) {
        Alert.alert('Booking failed', error instanceof Error ? error.message : 'Please try again.');
      }
    } finally {
      if (mounted.current) {
        setBooking(false);
        setCooldown(booked ? BOOK_COOLDOWN_SECONDS : 0);
      }
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <View style={styles.root}>
        <ScenicHero
          style={{
            paddingTop: insets.top + 10,
            paddingBottom: 14,
            paddingHorizontal: 16,
          }}
        >
          <View style={styles.heroRow}>
            <View style={styles.heroTitleWrap}>
              <Text style={styles.heroKicker}>DERA RIDE · CUSTOMER</Text>
              <Text style={styles.heroTitle}>Book a ride</Text>
            </View>
            <View style={styles.topLinks}>
              <Pressable
                onPress={() => router.push('/(customer)/history')}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Ride history"
                style={styles.heroLinkBtn}
              >
                <Ionicons name="time-outline" size={14} color="#ccfbf1" />
                <Text style={styles.heroLinkText}>History</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push('/(customer)/profile')}
                hitSlop={6}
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

        <View style={styles.mapBox}>
          <MapView
            center={mapCenter}
            drop={drop.coords ?? undefined}
            route={route}
            onPress={location => void handleMapTap(location)}
          />
          <View style={styles.mapHint} pointerEvents="none">
            <Ionicons name="hand-left-outline" size={12} color="#ffffff" />
            <Text style={styles.mapHintText}>
              Tap map to set {mapTarget === 'pickup' ? 'Pickup' : 'Drop'}
            </Text>
          </View>
        </View>

        {activeRide ? (
          <CustomerActiveRideCard
            ride={activeRide}
            driver={activeDriver}
            cancelling={cancellingRide}
            onOpen={() => router.push(`/(customer)/ride/${activeRide.id}`)}
            onCancel={() => cancelFromHome(activeRide.id)}
          />
        ) : null}

        <ScrollView
          ref={scrollRef}
          style={styles.panelScroll}
          contentContainerStyle={[styles.panel, { paddingBottom: insets.bottom + 28 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          onScrollBeginDrag={Keyboard.dismiss}
        >
          {!profileComplete && (
            <View style={styles.profileBanner}>
              <Ionicons name="person-circle-outline" size={18} color="#b45309" />
              <Text style={styles.profileBannerText}>
                {!photoOk && !phoneOk
                  ? 'Add a profile photo and phone number to book.'
                  : !photoOk
                    ? 'Add a profile photo to book.'
                    : 'Add a valid phone number (03XXXXXXXXX or +92XXXXXXXXXX) to book.'}
              </Text>
              <Pressable
                onPress={() => router.push('/(customer)/profile')}
                style={styles.profileBannerBtn}
              >
                <Text style={styles.profileBannerBtnText}>Complete</Text>
              </Pressable>
            </View>
          )}

          {bookingNotice ? (
            <View style={styles.noticeBox}>
              <Ionicons name="checkmark-circle-outline" size={17} color="#1f8a70" />
              <Text style={styles.noticeText}>{bookingNotice}</Text>
            </View>
          ) : null}

          <LocationPicker
            label="Pickup"
            value={pickup}
            onChange={setPickup}
            onUseGps={() => void loadPickupFromGps()}
            gpsBusy={gpsBusy}
            onPickOnMap={() => setMapTarget('pickup')}
            mapActive={mapTarget === 'pickup'}
            placeholder="Search pickup address or area"
            noCoordsHint="Pickup needs a pin — choose a suggestion, a city chip, or tap the map."
            onInputFocus={scrollInputAboveKeyboard}
          />
          {Boolean(locationError) && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{locationError}</Text>
              <Pressable onPress={() => void loadPickupFromGps()}>
                <Text style={styles.link}>Try location again</Text>
              </Pressable>
            </View>
          )}

          <LocationPicker
            label="Drop"
            value={drop}
            onChange={setDrop}
            onPickOnMap={() => setMapTarget('drop')}
            mapActive={mapTarget === 'drop'}
            placeholder="Where to? Search address or choose a city"
            noCoordsHint="Custom destination without a pin — you can still book; fare is agreed in chat."
            onInputFocus={scrollInputAboveKeyboard}
          />

          <View style={styles.summary}>
            <Text numberOfLines={2} style={styles.summaryLine}>
              <Text style={styles.summaryLabel}>Pickup: </Text>
              {pickup.address.trim()
                ? `${placeText(pickup.city, pickup.address)}${
                    pickup.coords
                      ? ` (${pickup.coords.latitude.toFixed(4)}, ${pickup.coords.longitude.toFixed(4)})`
                      : ''
                  }`
                : 'Not set'}
            </Text>
            <Text numberOfLines={2} style={styles.summaryLine}>
              <Text style={styles.summaryLabel}>Drop: </Text>
              {drop.address.trim()
                ? `${placeText(drop.city, drop.address)}${
                    drop.coords
                      ? ` (${drop.coords.latitude.toFixed(4)}, ${drop.coords.longitude.toFixed(4)})`
                      : ''
                  }`
                : 'Not set'}
            </Text>
          </View>

          <Text style={styles.fareText}>Fare: Negotiable in chat</Text>
          <Text style={styles.negotiableHint}>
            {hasCustomDrop
              ? 'Custom destination without a map pin: you and the driver agree the fare in chat.'
              : 'You and the driver agree the price in chat. The route distance is only an estimate.'}
            {distanceKm !== null
              ? ` Route distance: ${distanceKm.toFixed(1)} km.`
              : routing
                ? ' Calculating route distance…'
                : ''}
          </Text>

          <Pressable
            disabled={booking || cooldown > 0}
            onPress={() => void book()}
            accessibilityRole="button"
            accessibilityLabel="Book ride"
            style={[
              styles.bookBtn,
              (booking || cooldown > 0) && styles.bookBtnDisabled,
            ]}
          >
            <LinearGradient
              colors={['#2dd4bf', '#1f8a70', '#0f766e']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.bookBtnInner}
            >
              <Ionicons name="car-sport" size={17} color="#ffffff" />
              <Text style={styles.bookBtnText}>
                {booking
                  ? 'Booking…'
                  : cooldown > 0
                    ? `Please wait ${cooldown}s`
                    : 'Book Ride · Fare negotiable'}
              </Text>
            </LinearGradient>
          </Pressable>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  root: {
    flex: 1,
    backgroundColor: '#f1f7f5',
  },
  heroRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  heroTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  heroKicker: {
    color: '#99f6e4',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  heroTitle: {
    color: '#ffffff',
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: -0.5,
    marginTop: 2,
  },
  heroLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(94, 234, 212, 0.42)',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  heroLinkText: {
    color: '#f0fdfa',
    fontWeight: '800',
    fontSize: 12,
  },
  mapBox: {
    height: '29%',
    minHeight: 165,
    marginHorizontal: 12,
    marginTop: 10,
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(31, 138, 112, 0.2)',
    backgroundColor: '#e8eef3',
  },
  mapHint: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  mapHintText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  panelScroll: {
    flex: 1,
  },
  panel: {
    paddingHorizontal: 14,
    paddingTop: 14,
    gap: 12,
    paddingBottom: 28,
  },
  topLinks: {
    flexDirection: 'row',
    gap: 8,
  },
  link: {
    color: '#1f8a70',
    fontWeight: '700',
    fontSize: 13,
  },
  profileBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef3c7',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#fcd34d',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  profileBannerText: {
    flex: 1,
    color: '#92400e',
    fontSize: 12,
    fontWeight: '600',
  },
  profileBannerBtn: {
    backgroundColor: '#b45309',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  profileBannerBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#ecfdf5',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#6ee7b7',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  noticeText: {
    flex: 1,
    color: '#0f766e',
    fontSize: 12.5,
    fontWeight: '700',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#fee2e2',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  errorText: {
    flex: 1,
    color: '#991b1b',
    fontSize: 12,
  },
  summary: {
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(31, 138, 112, 0.14)',
    padding: 13,
    gap: 5,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  summaryLine: {
    color: '#334155',
    fontSize: 12.5,
    lineHeight: 18,
  },
  summaryLabel: {
    fontWeight: '800',
    color: '#0f172a',
  },
  fareText: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0f172a',
  },
  negotiableHint: {
    color: '#64748b',
    fontSize: 12,
    marginTop: -6,
  },
  bookBtn: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#1f8a70',
    shadowColor: '#1f8a70',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  bookBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  bookBtnDisabled: {
    opacity: 0.55,
  },
  bookBtnText: {
    textAlign: 'center',
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 15,
  },
});
