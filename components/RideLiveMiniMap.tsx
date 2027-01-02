import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MapView } from './MapView';
import { useFocusedState } from '@/hooks/useFocusedState';
import { haversineKm, type Coordinates } from '@/lib/location';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { useRideLiveLocation } from '@/lib/rideLive';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

type RideRow = {
  id: string;
  status: string;
  customer_id: string;
  driver_id: string | null;
  pickup_lat: number;
  pickup_lng: number;
  drop_lat: number | null;
  drop_lng: number | null;
};

const ACTIVE_STATUSES = ['accepted', 'arrived', 'in_progress'];

/**
 * Expandable live-location mini-map for the ride chat. The customer shares
 * their position and watches the driver; the driver shares their position and
 * watches the customer. Hidden outside an active ride.
 */
export function RideLiveMiniMap({ rideId }: { rideId: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const focused = useFocusedState();
  const [ride, setRide] = useState<RideRow | null>(null);
  const [expanded, setExpanded] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!rideId || !user) return;
      let mounted = true;
      let channel: RealtimeChannel | null = null;
      const label = `ride-live-mini:${rideId}`;

      const loadRide = async () => {
        const { data } = await supabase
          .from('rides')
          .select('id,status,customer_id,driver_id,pickup_lat,pickup_lng,drop_lat,drop_lng')
          .eq('id', rideId)
          .maybeSingle();
        if (mounted && data) setRide(data as RideRow);
      };

      void loadRide();
      // 5s fallback so the mini-map still appears/updates without Realtime.
      const poll = setInterval(() => {
        if (mounted) void loadRide();
      }, 5000);

      void (async () => {
        const authed = await ensureRealtimeAuth(label);
        if (!mounted || !authed) return;
        const next = supabase
          .channel(`ride-live-mini-${rideId}`)
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${rideId}` },
            payload => {
              if (!mounted) return;
              logRealtimePayload(label, payload);
              const row = payload.new as Partial<RideRow>;
              setRide(previous => (previous ? { ...previous, ...row } : (row as RideRow)));
            },
          );
        channel = next;
        observeChannel(next, label);
      })();

      return () => {
        mounted = false;
        clearInterval(poll);
        if (channel) void supabase.removeChannel(channel);
      };
    }, [rideId, user]),
  );

  const role = ride && user && ride.customer_id === user.id ? 'customer' : 'driver';
  const active = Boolean(ride && ACTIVE_STATUSES.includes(ride.status));
  const live = useRideLiveLocation({
    rideId,
    role,
    userId: user?.id,
    driverId: ride?.driver_id ?? null,
    active: Boolean(focused && active && ride),
  });

  const pickup = useMemo<Coordinates | null>(
    () => (ride ? { latitude: ride.pickup_lat, longitude: ride.pickup_lng } : null),
    [ride],
  );
  const drop = useMemo<Coordinates | null>(
    () =>
      ride && ride.drop_lat !== null && ride.drop_lng !== null
        ? { latitude: ride.drop_lat, longitude: ride.drop_lng }
        : null,
    [ride],
  );

  if (!ride || !active || !user) return null;

  const self = role === 'customer' ? live.customer : live.driver;
  const center = live.driver ?? pickup ?? self;
  const distance =
    role === 'customer' && live.driver && pickup
      ? haversineKm(live.driver, pickup)
      : role === 'driver' && live.customer && live.driver
        ? haversineKm(live.driver, live.customer)
        : null;
  const etaMinutes =
    distance !== null ? Math.max(1, Math.round(distance / 0.45)) : null;
  const statusText =
    role === 'customer'
      ? live.driver
        ? `Driver ${distance !== null ? `${distance.toFixed(1)} km` : 'live'}${
            etaMinutes !== null ? ` · ~${etaMinutes} min to pickup` : ''
          }`
        : 'Waiting for driver live location…'
      : live.customer
        ? `Customer live${distance !== null ? ` · ${distance.toFixed(1)} km away` : ''}`
        : 'Waiting for customer live location…';

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => setExpanded(value => !value)}
        accessibilityRole="button"
        accessibilityLabel={expanded ? 'Hide live location map' : 'Show live location map'}
        style={styles.header}
      >
        <View style={styles.liveDot} />
        <Ionicons name="navigate-outline" size={15} color={colors.primary} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Live Location</Text>
          <Text numberOfLines={1} style={styles.subtitle}>
            {statusText}
          </Text>
        </View>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
      </Pressable>

      {expanded && center ? (
        <View style={styles.mapBox}>
          <MapView
            center={center}
            pickup={pickup ?? undefined}
            drop={drop ?? undefined}
            driver={live.driver ?? undefined}
            customer={role === 'driver' ? (live.customer ?? undefined) : undefined}
            fit={false}
            recenter
            mapDark={colors.mapDark}
            mapBackground={colors.mapBackground}
          />
        </View>
      ) : null}

      {Boolean(live.error) && <Text style={styles.error}>{live.error}</Text>}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    wrap: {
      backgroundColor: c.card,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    liveDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: c.success,
    },
    title: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '800',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 10.5,
    },
    mapBox: {
      height: 190,
    },
    error: {
      color: c.warning,
      fontSize: 10.5,
      paddingHorizontal: 12,
      paddingBottom: 5,
    },
  });
