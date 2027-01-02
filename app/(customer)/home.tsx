import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  findNodeHandle,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomTabBar, useTabBarSpace } from '@/components/BottomTabBar';
import { CustomerActiveRideCard } from '@/components/CustomerActiveRideCard';
import { FloatingCarMenu } from '@/components/FloatingCarMenu';
import { MapView } from '@/components/MapView';
import { SavePlaceModal } from '@/components/SavePlaceModal';
import { ScenicHero } from '@/components/ScenicBackdrop';
import {
  EMPTY_PLACE,
  LocationPicker,
  type PlaceValue,
} from '@/components/LocationPicker';
import { useCustomerActiveRide } from '@/hooks/useCustomerActiveRide';
import { isValidPakistaniMobile, placeText } from '@/lib/contact';
import {
  CUSTOMER_PRESENCE_HEARTBEAT_MS,
  CUSTOMER_PRESENCE_TTL_MS,
  roundApprox,
} from '@/lib/discovery';
import { consumePendingFavouriteDrop } from '@/lib/favourites';
import { reverseGeocodeDetails } from '@/lib/geocoding';
import { getCurrentLocation, type Coordinates } from '@/lib/location';
import {
  ACTIVE_RIDE_STATUSES,
  RIDE_RPC_TIMEOUT_MS,
  cancelRide,
  withTimeout,
} from '@/lib/rideActions';
import { subscribeRideCancelled } from '@/lib/rideSession';
import { routeBetween } from '@/lib/routing';
import {
  consumeRepeatRide,
  fetchLastCustomerRide,
  loadSavedPlaces,
  rideToRepeatDraft,
  saveSavedPlace,
  type RepeatRideDraft,
  type SavedPlace,
} from '@/lib/savedPlaces';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

// Fallback map centre (Dera Murad Jamali) until GPS or a manual pickup is set.
const DEFAULT_MAP_CENTER: Coordinates = { latitude: 28.5466, longitude: 68.2231 };
const PRESENCE_STORAGE_KEY = '@deraride/customer-presence-enabled';
const BOOKING_TIMEOUT_MS = RIDE_RPC_TIMEOUT_MS;
const MAP_COLLAPSED_HEIGHT = 176;
const MAP_EXPANDED_HEIGHT = 332;
const BOOKING_TIMEOUT_MESSAGE = 'Timed out waiting for book_ride. Check your connection and try again.';

function isCoordinateLabel(value: string) {
  return /^lat\s*[-+]?\d/i.test(value.trim());
}

async function findActiveCustomerRideId(userId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from('rides')
      .select('id')
      .eq('customer_id', userId)
      .in('status', ACTIVE_RIDE_STATUSES)
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) return null;
    return (data?.[0] as { id?: string } | undefined)?.id ?? null;
  } catch {
    return null;
  }
}

export default function Home() {
  const { colors, isDark } = useTheme();
  const user = useAuthStore(s => s.session?.user);
  const profile = useAuthStore(s => s.profile);
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const styles = useMemo(() => createStyles(colors), [colors]);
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
  const [presenceEnabled, setPresenceEnabled] = useState(false);
  const [presenceBusy, setPresenceBusy] = useState(false);
  const [presenceNote, setPresenceNote] = useState('');
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [saveTarget, setSaveTarget] = useState<{
    kind: 'pickup' | 'drop';
    place: PlaceValue;
  } | null>(null);
  const [repeatBusy, setRepeatBusy] = useState(false);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [mapResizeTick, setMapResizeTick] = useState(0);
  const mapHeightAnim = useRef(new Animated.Value(0)).current;
  const mounted = useRef(true);
  const pickupTouchedRef = useRef(false);
  const routeSeq = useRef(0);
  const tapSeq = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const presenceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const presenceEnabledRef = useRef(false);
  const presenceFocusedRef = useRef(false);
  const pickupRef = useRef(pickup);
  pickupRef.current = pickup;
  const BOOK_COOLDOWN_SECONDS = 12;
  const {
    ride: activeRide,
    driver: activeDriver,
    cancelling: cancellingRide,
    cancel: cancelActiveRide,
    refresh: refreshActiveRide,
  } = useCustomerActiveRide(user?.id);

  const applyRepeatDraft = useCallback((draft: RepeatRideDraft) => {
    pickupTouchedRef.current = true;
    setPickup(
      draft.pickup.address || draft.pickup.coords
        ? {
            address: draft.pickup.address,
            city: draft.pickup.city,
            coords: draft.pickup.coords,
            source: 'repeat',
          }
        : EMPTY_PLACE,
    );
    setDrop(
      draft.drop.address || draft.drop.coords
        ? {
            address: draft.drop.address,
            city: draft.drop.city,
            coords: draft.drop.coords,
            source: 'repeat',
          }
        : EMPTY_PLACE,
    );
    setMapTarget('drop');
  }, []);

  // Re-check active rides whenever Home regains focus (for example after a
  // cancellation on another screen) and reset booking UI on every cancellation.
  useFocusEffect(
    useCallback(() => {
      void refreshActiveRide();
      if (!user?.id) return;
      let active = true;
      void consumeRepeatRide(user.id)
        .then(draft => {
          if (!active || !draft) return;
          applyRepeatDraft(draft);
          setBookingNotice('Last ride loaded. Adjust pickup or drop if needed.');
        })
        .catch(error => {
          devLog(
            '[customer-home] repeat ride load failed',
            error instanceof Error ? error.message : String(error),
          );
        });
      void consumePendingFavouriteDrop(user.id)
        .then(place => {
          if (!active || !place) return;
          setDrop({
            address: place.address,
            city: place.city || '',
            coords: place.coords ?? null,
            source: 'saved',
          });
          setMapTarget('drop');
          setBookingNotice(`Favourite drop "${place.label}" loaded.`);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [applyRepeatDraft, refreshActiveRide, user?.id]),
  );

  function toggleMapSize() {
    const next = !mapExpanded;
    setMapExpanded(next);
    Animated.timing(mapHeightAnim, {
      toValue: next ? 1 : 0,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    // Trigger Leaflet invalidateSize at the start and once the height settle completes.
    setMapResizeTick(tick => tick + 1);
    setTimeout(() => {
      if (mounted.current) setMapResizeTick(tick => tick + 1);
    }, 310);
  }

  useEffect(() => {
    if (!user?.id) {
      setSavedPlaces([]);
      return;
    }
    let active = true;
    void loadSavedPlaces(user.id)
      .then(list => {
        if (active) setSavedPlaces(list);
      })
      .catch(error => {
        devLog(
          '[customer-home] saved places load failed',
          error instanceof Error ? error.message : String(error),
        );
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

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
      if (error) {
        if (mounted.current) {
          setBooking(false);
          setBookingNotice('');
        }
        return error;
      }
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

  const loadPickupFromGps = useCallback(async (force = false) => {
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
      if (!mounted.current || (!force && pickupTouchedRef.current)) return;
      pickupTouchedRef.current = false;
      setPickup({ address, city, coords: current, source: 'gps' });
    } catch (error) {
      if (!mounted.current || (!force && pickupTouchedRef.current)) return;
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
      pickupTouchedRef.current = true;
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

  // ---- Opt-in coarse demand presence --------------------------------------
  const stopPresenceHeartbeat = useCallback(() => {
    if (presenceTimerRef.current) {
      clearInterval(presenceTimerRef.current);
      presenceTimerRef.current = null;
    }
  }, []);

  const publishPresence = useCallback(async () => {
    if (!user) throw new Error('Please sign in again.');
    const place = pickupRef.current;
    let coords = place.coords;
    let city = place.city;
    let address = place.address;
    if (!coords) {
      coords = await getCurrentLocation();
      if (!city || !address) {
        try {
          const details = await reverseGeocodeDetails(coords);
          if (!city) city = details.city;
          if (!address) address = details.displayName;
        } catch {
          // A coarse "Nearby area" label is enough when geocoding is offline.
        }
      }
    }
    // Only rounded (~1 km) coordinates ever leave the device for demand pins.
    const approx = roundApprox(coords);
    const cityLabel = (city || '').trim();
    const firstPart = (address || '').split(',')[0]?.trim() || '';
    const safeArea = firstPart && !isCoordinateLabel(firstPart) ? firstPart : '';
    let areaLabel = 'Nearby area';
    if (cityLabel && safeArea && safeArea.toLowerCase() !== cityLabel.toLowerCase()) {
      areaLabel = `${cityLabel} - ${safeArea}`;
    } else if (cityLabel) {
      areaLabel = cityLabel;
    } else if (safeArea) {
      areaLabel = safeArea;
    }
    const now = new Date();
    const { error } = await supabase.from('customer_presence').upsert(
      {
        customer_id: user.id,
        area_label: areaLabel.slice(0, 80),
        approx_lat: approx.latitude,
        approx_lng: approx.longitude,
        city: cityLabel || null,
        updated_at: now.toISOString(),
        expires_at: new Date(now.getTime() + CUSTOMER_PRESENCE_TTL_MS).toISOString(),
      },
      { onConflict: 'customer_id' },
    );
    if (error) throw error;
  }, [user]);

  const startPresenceHeartbeat = useCallback(() => {
    stopPresenceHeartbeat();
    presenceTimerRef.current = setInterval(() => {
      if (!presenceEnabledRef.current) return;
      void publishPresence().catch(error =>
        devLog(
          '[customer-presence] heartbeat failed',
          error instanceof Error ? error.message : error,
        ),
      );
    }, CUSTOMER_PRESENCE_HEARTBEAT_MS);
  }, [publishPresence, stopPresenceHeartbeat]);

  useEffect(() => {
    if (!user) {
      presenceEnabledRef.current = false;
      setPresenceEnabled(false);
      return;
    }
    let active = true;
    void AsyncStorage.getItem(PRESENCE_STORAGE_KEY)
      .then(async stored => {
        if (!active) return;
        let enabled = stored === '1';
        try {
          const { data } = await supabase
            .from('customer_presence')
            .select('expires_at')
            .eq('customer_id', user.id)
            .maybeSingle();
          const row = data as { expires_at?: string } | null;
          if (row?.expires_at && new Date(row.expires_at).getTime() > Date.now()) enabled = true;
        } catch {
          // The preference still works once the presence table is available.
        }
        if (!active) return;
        presenceEnabledRef.current = enabled;
        setPresenceEnabled(enabled);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    presenceEnabledRef.current = presenceEnabled;
    if (presenceEnabled && presenceFocusedRef.current) {
      void publishPresence().catch(error =>
        devLog(
          '[customer-presence] publish failed',
          error instanceof Error ? error.message : error,
        ),
      );
      startPresenceHeartbeat();
    } else if (!presenceEnabled) {
      stopPresenceHeartbeat();
    }
  }, [presenceEnabled, publishPresence, startPresenceHeartbeat, stopPresenceHeartbeat]);

  useFocusEffect(
    useCallback(() => {
      presenceFocusedRef.current = true;
      if (presenceEnabledRef.current) {
        void publishPresence().catch(error =>
          devLog(
            '[customer-presence] republish failed',
            error instanceof Error ? error.message : error,
          ),
        );
        startPresenceHeartbeat();
      }
      return () => {
        presenceFocusedRef.current = false;
        stopPresenceHeartbeat();
      };
    }, [publishPresence, startPresenceHeartbeat, stopPresenceHeartbeat]),
  );

  useEffect(() => () => stopPresenceHeartbeat(), [stopPresenceHeartbeat]);

  async function togglePresence(next: boolean) {
    if (!user || presenceBusy) return;
    setPresenceBusy(true);
    setPresenceNote('');
    if (!next) {
      presenceEnabledRef.current = false;
      setPresenceEnabled(false);
      stopPresenceHeartbeat();
      void AsyncStorage.setItem(PRESENCE_STORAGE_KEY, '0').catch(() => {});
      try {
        await supabase.from('customer_presence').delete().eq('customer_id', user.id);
      } catch (error) {
        devLog('[customer-presence] clear failed', error);
      }
      setPresenceNote('Demand sharing is off. Drivers can no longer see your area.');
      setPresenceBusy(false);
      return;
    }
    try {
      await publishPresence();
      presenceEnabledRef.current = true;
      setPresenceEnabled(true);
      void AsyncStorage.setItem(PRESENCE_STORAGE_KEY, '1').catch(() => {});
      startPresenceHeartbeat();
      setPresenceNote(
        `Visible to nearby drivers as an approximate area for ${Math.round(
          CUSTOMER_PRESENCE_TTL_MS / 60000,
        )} minutes. Exact GPS stays private.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      devLog('[customer-presence] enable failed', message);
      const missingTable = /customer_presence|schema cache|does not exist|relation/i.test(message);
      Alert.alert(
        'Could not enable demand sharing',
        missingTable
          ? 'Apply supabase/migrations/0011_customer_presence.sql in the Supabase SQL editor, then try again.'
          : message || 'Check your connection and try again.',
      );
    } finally {
      setPresenceBusy(false);
    }
  }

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
      const placeBooking = () =>
        withTimeout(supabase.rpc('book_ride', bookingArgs), BOOKING_TIMEOUT_MS, BOOKING_TIMEOUT_MESSAGE);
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
      const message =
        error instanceof Error && error.message ? error.message : 'Please try again.';
      if (/Timed out waiting for book_ride/i.test(message)) {
        // The request may still have reached the DB: reconcile before asking
        // the customer to retry so we never create a duplicate pending ride.
        const pendingId = await findActiveCustomerRideId(user.id);
        if (!mounted.current) return;
        if (pendingId) {
          booked = true;
          router.push(`/(customer)/ride/${pendingId}`);
          return;
        }
        Alert.alert(
          'Booking is taking longer than expected',
          'We could not confirm your ride request within 15 seconds. Check your connection, then retry or cancel.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Retry',
              onPress: () => {
                if (mounted.current) {
                  setCooldown(0);
                  void book();
                }
              },
            },
          ],
        );
        return;
      }
      if (mounted.current) {
        Alert.alert('Booking failed', message);
      }
    } finally {
      if (mounted.current) {
        setBooking(false);
        setCooldown(booked ? BOOK_COOLDOWN_SECONDS : 0);
      }
    }
  }

  async function repeatLastRide() {
    if (!user?.id || repeatBusy) return;
    setRepeatBusy(true);
    try {
      const last = await fetchLastCustomerRide(user.id);
      if (!mounted.current) return;
      if (!last) {
        Alert.alert(
          'No previous ride',
          'Complete or cancel a ride first, then you can repeat it here.',
        );
        return;
      }
      applyRepeatDraft(rideToRepeatDraft(last));
      setBookingNotice('Last ride loaded. Adjust pickup or drop if needed.');
    } catch (error) {
      if (mounted.current) {
        Alert.alert(
          'Could not load last ride',
          error instanceof Error ? error.message : 'Please try again.',
        );
      }
    } finally {
      if (mounted.current) setRepeatBusy(false);
    }
  }

  async function handleSavePlace(label: string) {
    if (!user?.id || !saveTarget || !saveTarget.place.coords) return;
    try {
      const updated = await saveSavedPlace(user.id, {
        label,
        address: saveTarget.place.address,
        city: saveTarget.place.city,
        coords: saveTarget.place.coords,
      });
      if (!mounted.current) return;
      setSavedPlaces(updated);
      setBookingNotice(`Saved "${label.trim()}" to Saved Places.`);
      setSaveTarget(null);
    } catch (error) {
      Alert.alert(
        'Could not save place',
        error instanceof Error ? error.message : 'Please try again.',
      );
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
          <View style={styles.heroTitleWrap}>
            <Text style={styles.heroKicker}>DERA RIDE · CUSTOMER</Text>
            <Text style={styles.heroTitle}>Book a ride</Text>
          </View>
        </ScenicHero>

        <Animated.View
          style={[
            styles.mapBox,
            {
              height: mapHeightAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [MAP_COLLAPSED_HEIGHT, MAP_EXPANDED_HEIGHT],
              }),
            },
          ]}
        >
          <MapView
            center={mapCenter}
            drop={drop.coords ?? undefined}
            route={route}
            mapDark={isDark}
            mapBackground={colors.mapBackground}
            invalidateKey={`${mapExpanded ? 'big' : 'small'}-${mapResizeTick}`}
            onPress={location => void handleMapTap(location)}
          />
          <View style={styles.mapHint} pointerEvents="none">
            <Ionicons name="hand-left-outline" size={12} color="#ffffff" />
            <Text style={styles.mapHintText}>
              Tap map to set {mapTarget === 'pickup' ? 'Pickup' : 'Drop'}
            </Text>
          </View>
          <Pressable
            onPress={toggleMapSize}
            accessibilityRole="button"
            accessibilityLabel={mapExpanded ? 'Collapse inline map' : 'Expand inline map'}
            style={styles.mapToggleBtn}
          >
            <Ionicons
              name={mapExpanded ? 'contract-outline' : 'expand-outline'}
              size={16}
              color="#ffffff"
            />
          </Pressable>
        </Animated.View>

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
          contentContainerStyle={[styles.panel, { paddingBottom: tabSpace + 56 }]}
          scrollIndicatorInsets={{ bottom: tabSpace + 12 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          onScrollBeginDrag={Keyboard.dismiss}
        >
          {!profileComplete && (
            <View style={styles.profileBanner}>
              <Ionicons name="person-circle-outline" size={18} color={colors.warning} />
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
              <Ionicons name="checkmark-circle-outline" size={17} color={colors.success} />
              <Text style={styles.noticeText}>{bookingNotice}</Text>
            </View>
          ) : null}

          <View style={styles.presenceCard}>
            <View style={styles.presenceIconWrap}>
              <Ionicons name="flame-outline" size={18} color={colors.accent} />
            </View>
            <View style={styles.presenceBody}>
              <Text style={styles.presenceTitle}>Show me to nearby drivers (area only)</Text>
              <Text style={styles.presenceHint}>
                Off by default. Shares only your approximate area for 12 minutes — never your exact
                GPS or phone number.
              </Text>
              {Boolean(presenceNote) ? <Text style={styles.presenceNote}>{presenceNote}</Text> : null}
            </View>
            <Switch
              value={presenceEnabled}
              onValueChange={value => void togglePresence(value)}
              disabled={presenceBusy}
              accessibilityLabel="Show me to nearby drivers, area only"
              accessibilityRole="switch"
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor={presenceEnabled ? colors.primary : colors.surface}
              ios_backgroundColor={colors.border}
            />
          </View>

          <View style={styles.quickToolsRow}>
            <Text style={styles.quickToolsTitle}>Saved Places</Text>
            <Pressable
              onPress={() => void repeatLastRide()}
              disabled={repeatBusy}
              accessibilityRole="button"
              accessibilityLabel="Repeat last ride"
              style={[styles.repeatBtn, repeatBusy && styles.repeatBtnDisabled]}
            >
              <Ionicons name="repeat-outline" size={15} color={colors.primary} />
              <Text style={styles.repeatBtnText}>
                {repeatBusy ? 'Loading last ride…' : 'Repeat Last Ride'}
              </Text>
            </Pressable>
          </View>
          {savedPlaces.length === 0 ? (
            <Text style={styles.savedHint}>
              Save a pinned place with "Save place" to create Home, Work or custom quick chips
              under Pickup and Drop.
            </Text>
          ) : null}

          <LocationPicker
            label="Pickup"
            value={pickup}
            onChange={value => {
              pickupTouchedRef.current = true;
              setPickup(value);
            }}
            onUseGps={() => void loadPickupFromGps(true)}
            gpsBusy={gpsBusy}
            onPickOnMap={() => setMapTarget('pickup')}
            mapActive={mapTarget === 'pickup'}
            placeholder="Search pickup address or area"
            noCoordsHint="Pickup needs a pin — choose a suggestion, a city chip, or tap the map."
            onInputFocus={scrollInputAboveKeyboard}
            savedPlaces={savedPlaces}
            onSavePlace={place => setSaveTarget({ kind: 'pickup', place })}
          />
          {Boolean(locationError) && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{locationError}</Text>
              <Pressable onPress={() => void loadPickupFromGps(true)}>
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
            savedPlaces={savedPlaces}
            onSavePlace={place => setSaveTarget({ kind: 'drop', place })}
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
              colors={[...colors.buttonGradient] as [string, string, string]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.bookBtnInner}
            >
              <Ionicons name="car-sport" size={17} color={colors.onPrimary} />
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

        <BottomTabBar role="customer" active="home" />
        <FloatingCarMenu
          role="customer"
          userId={user?.id}
          currentDrop={{
            address: drop.address,
            city: drop.city,
            coords: drop.coords,
          }}
          onPickDrop={place => {
            setDrop({
              address: place.address,
              city: place.city || '',
              coords: place.coords ?? null,
              source: 'saved',
            });
            setMapTarget('drop');
            setBookingNotice(`Favourite drop "${place.label}" loaded.`);
          }}
        />
      </View>

      <SavePlaceModal
        visible={Boolean(saveTarget)}
        targetLabel={saveTarget?.kind === 'pickup' ? 'Pickup' : 'Drop'}
        place={saveTarget?.place ?? null}
        existingLabels={savedPlaces.map(place => place.label)}
        onSave={label => void handleSavePlace(label)}
        onClose={() => setSaveTarget(null)}
      />
    </KeyboardAvoidingView>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    root: {
      flex: 1,
      backgroundColor: c.background,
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
      fontSize: 26,
      fontWeight: '900',
      letterSpacing: -0.5,
      marginTop: 2,
    },
    mapBox: {
      minHeight: MAP_COLLAPSED_HEIGHT,
      marginHorizontal: 12,
      marginTop: 10,
      borderRadius: 22,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.mapBackground,
    },
    mapHint: {
      position: 'absolute',
      top: 10,
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: c.overlay,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 14,
    },
    mapHintText: {
      color: '#FFFFFF',
      fontSize: 11,
      fontWeight: '700',
    },
    mapToggleBtn: {
      position: 'absolute',
      top: 8,
      right: 8,
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(15, 23, 42, 0.72)',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.28)',
    },
    panelScroll: {
      flex: 1,
      minHeight: 0,
    },
    panel: {
      paddingHorizontal: 14,
      paddingTop: 14,
      gap: 12,
    },
    quickToolsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    quickToolsTitle: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '800',
    },
    repeatBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    repeatBtnDisabled: {
      opacity: 0.6,
    },
    repeatBtnText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
    savedHint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
      marginTop: -5,
    },
    link: {
      color: c.primary,
      fontWeight: '700',
      fontSize: 13,
    },
    profileBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.warningSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.warning,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    profileBannerText: {
      flex: 1,
      color: c.text,
      fontSize: 12,
      fontWeight: '600',
    },
    profileBannerBtn: {
      backgroundColor: c.warning,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
    },
    profileBannerBtnText: {
      color: c.onWarning,
      fontSize: 12,
      fontWeight: '800',
    },
    noticeBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 9,
    },
    noticeText: {
      flex: 1,
      color: c.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    presenceCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
      shadowColor: c.shadow,
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    presenceIconWrap: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentSoft,
    },
    presenceBody: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    presenceTitle: {
      color: c.text,
      fontSize: 13,
      fontWeight: '800',
      lineHeight: 17,
    },
    presenceHint: {
      color: c.textMuted,
      fontSize: 11,
      lineHeight: 15.5,
    },
    presenceNote: {
      color: c.primary,
      fontSize: 11,
      fontWeight: '700',
      marginTop: 3,
      lineHeight: 15,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      backgroundColor: c.dangerSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.danger,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    errorText: {
      flex: 1,
      color: c.danger,
      fontSize: 12,
    },
    summary: {
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      padding: 13,
      gap: 5,
      shadowColor: c.shadow,
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    summaryLine: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
    },
    summaryLabel: {
      fontWeight: '800',
      color: c.text,
    },
    fareText: {
      fontSize: 17,
      fontWeight: '700',
      color: c.text,
    },
    negotiableHint: {
      color: c.textMuted,
      fontSize: 12,
      marginTop: -6,
    },
    bookBtn: {
      borderRadius: 18,
      overflow: 'hidden',
      backgroundColor: c.primary,
      shadowColor: c.primary,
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
      color: c.onPrimary,
      fontWeight: '800',
      fontSize: 15,
    },
  });
