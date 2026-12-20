import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, usePathname } from 'expo-router';
import { RatingModal } from './RatingModal';
import { notifyLocal } from '@/lib/notify';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { isRideRecentlyCancelled } from '@/lib/rideSession';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

type RideAlertRow = {
  id: string;
  status: string;
  customer_id: string;
  driver_id: string | null;
  created_at: string;
};

type AlertPayload = {
  kind: 'accepted' | 'arrived' | 'in_progress' | 'completed' | 'cancelled';
  title: string;
  body: string;
  rideId: string;
  driverId: string | null;
  driverName: string;
};

const POLL_MS = 8000;

function driverLabel(name?: string | null) {
  return name?.trim() || 'Your driver';
}

/**
 * Customer-facing ride status alerts. Mounted once at the app root so the
 * customer sees accepted / arrived / started / completed events even while
 * browsing another screen or chatting. The ride screen handles its own rating
 * modal on completion; other screens get a "Rate ride" action.
 */
export function RideStatusAlerts() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const profile = useAuthStore(s => s.profile);
  const pathname = usePathname();
  const isCustomer = profile?.role === 'customer';
  const [alert, setAlert] = useState<AlertPayload | null>(null);
  const [ratingRide, setRatingRide] = useState<AlertPayload | null>(null);
  const currentRef = useRef<{ id: string; status: string } | null>(null);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const announce = useCallback(async (ride: RideAlertRow) => {
    let driverName = '';
    if (ride.driver_id) {
      try {
        const { data } = await supabase
          .from('profiles')
          .select('full_name')
          .eq('id', ride.driver_id)
          .maybeSingle();
        driverName = data?.full_name?.trim() || '';
      } catch {
        // Fall back to the generic driver label when the profile lookup fails.
      }
    }
    const name = driverLabel(driverName);
    let next: AlertPayload | null = null;
    if (ride.status === 'accepted') {
      next = {
        kind: 'accepted',
        title: 'Driver accepted your ride',
        body: `${name} is on the way to your pickup point.`,
        rideId: ride.id,
        driverId: ride.driver_id,
        driverName,
      };
    } else if (ride.status === 'arrived') {
      next = {
        kind: 'arrived',
        title: 'Driver has arrived',
        body: `${name} is waiting at your pickup point.`,
        rideId: ride.id,
        driverId: ride.driver_id,
        driverName,
      };
    } else if (ride.status === 'in_progress') {
      next = {
        kind: 'in_progress',
        title: 'Ride started',
        body: 'Your driver has started the ride. Live location is being shared.',
        rideId: ride.id,
        driverId: ride.driver_id,
        driverName,
      };
    } else if (ride.status === 'completed') {
      next = {
        kind: 'completed',
        title: 'Ride completed',
        body: 'Thanks for riding with Dera Ride. Please rate your driver.',
        rideId: ride.id,
        driverId: ride.driver_id,
        driverName,
      };
    } else if (ride.status === 'cancelled') {
      next = {
        kind: 'cancelled',
        title: 'Ride cancelled',
        body: 'This ride was cancelled.',
        rideId: ride.id,
        driverId: ride.driver_id,
        driverName,
      };
    }
    if (!next) return;

    if (next.kind === 'completed') {
      // The ride screen opens its own rating modal as soon as it sees the
      // completed status. Elsewhere, open the rating modal automatically and
      // skip the generic alert so two modals never stack.
      void notifyLocal(next.title, next.body);
      if (pathnameRef.current.includes('/ride/')) return;
      setRatingRide(next);
      return;
    }
    setAlert(next);
    void notifyLocal(next.title, next.body);
  }, []);

  const handleRide = useCallback(
    (ride: RideAlertRow) => {
      const previous = currentRef.current;
      if (!previous || previous.id !== ride.id) {
        currentRef.current = { id: ride.id, status: ride.status };
        return;
      }
      if (previous.status === ride.status) return;
      currentRef.current = { id: ride.id, status: ride.status };
      if (ride.status === 'cancelled') {
        // Self-initiated cancellations already reset Home/History; the open
        // customer ride screen renders its own dedicated "Ride cancelled" state.
        const onRideScreen =
          pathnameRef.current.includes('/ride/') && !pathnameRef.current.endsWith('/chat');
        if (isRideRecentlyCancelled(ride.id) || onRideScreen) return;
      }
      void announce(ride);
    },
    [announce],
  );

  useEffect(() => {
    if (!user || !isCustomer) {
      currentRef.current = null;
      setAlert(null);
      setRatingRide(null);
      return;
    }
    let mounted = true;
    let channel: RealtimeChannel | null = null;
    const label = `customer-ride-alerts:${user.id}`;

    const loadLatest = () => {
      void (async () => {
        try {
          const { data, error } = await supabase
            .from('rides')
            .select('id,status,customer_id,driver_id,created_at')
            .eq('customer_id', user.id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (!mounted || error || !data) return;
          handleRide(data as RideAlertRow);
        } catch {
          // Polling is best-effort; the next tick or Realtime event retries.
        }
      })();
    };

    loadLatest();
    const poll = setInterval(loadLatest, POLL_MS);

    void (async () => {
      try {
        // Auth token must be set before subscribe or postgres_changes is dropped.
        const authed = await ensureRealtimeAuth(label);
        if (!mounted || !authed) return;
        const next = supabase
          .channel(`customer-ride-alerts-${user.id}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'rides', filter: `customer_id=eq.${user.id}` },
            payload => {
              if (!mounted) return;
              logRealtimePayload(label, payload);
              handleRide(payload.new as RideAlertRow);
            },
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'rides', filter: `customer_id=eq.${user.id}` },
            payload => {
              if (!mounted) return;
              logRealtimePayload(label, payload);
              handleRide(payload.new as RideAlertRow);
            },
          );
        if (!mounted) {
          void supabase.removeChannel(next);
          return;
        }
        channel = next;
        observeChannel(next, label);
      } catch {
        // Polling continues to deliver alerts if Realtime cannot subscribe.
      }
    })();

    return () => {
      mounted = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [user, isCustomer, handleRide]);

  if (!user || !isCustomer) return null;

  const icon =
    alert?.kind === 'accepted'
      ? 'car-sport'
      : alert?.kind === 'arrived'
        ? 'location'
        : alert?.kind === 'in_progress'
          ? 'navigate'
          : alert?.kind === 'completed'
            ? 'checkmark-circle'
            : 'close-circle';

  return (
    <>
      <Modal
        visible={Boolean(alert)}
        transparent
        animationType="fade"
        onRequestClose={() => setAlert(null)}
      >
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <View style={styles.iconCircle}>
              <Ionicons name={icon} size={28} color={colors.primary} />
            </View>
            <Text style={styles.title}>{alert?.title}</Text>
            <Text style={styles.body}>{alert?.body}</Text>
            <View style={styles.actions}>
              <Pressable
                onPress={() => {
                  setAlert(null);
                  if (alert?.kind === 'completed') {
                    setRatingRide(alert);
                  }
                }}
                style={[styles.button, styles.primary]}
              >
                <Text style={styles.primaryText}>
                  {alert?.kind === 'completed' ? 'Rate ride' : 'OK'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const rideId = alert?.rideId;
                  setAlert(null);
                  if (rideId) router.push(`/(customer)/ride/${rideId}`);
                }}
                style={[styles.button, styles.secondary]}
              >
                <Text style={styles.secondaryText}>View ride</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <RatingModal
        visible={Boolean(ratingRide)}
        rideId={ratingRide?.rideId ?? null}
        driverId={ratingRide?.driverId ?? null}
        driverName={ratingRide?.driverName}
        onClose={() => setRatingRide(null)}
        onSubmitted={() => setRatingRide(null)}
      />
    </>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'center',
      padding: 24,
      backgroundColor: c.overlay,
    },
    card: {
      backgroundColor: c.card,
      borderRadius: 20,
      padding: 20,
      alignItems: 'center',
    },
    iconCircle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      marginBottom: 10,
    },
    title: {
      color: c.text,
      fontSize: 20,
      fontWeight: '800',
      textAlign: 'center',
    },
    body: {
      color: c.textMuted,
      fontSize: 13.5,
      lineHeight: 19,
      textAlign: 'center',
      marginTop: 6,
    },
    actions: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 18,
      width: '100%',
    },
    button: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: 'center',
    },
    primary: {
      backgroundColor: c.primary,
    },
    primaryText: {
      color: c.onPrimary,
      fontSize: 14,
      fontWeight: '800',
    },
    secondary: {
      backgroundColor: c.background,
    },
    secondaryText: {
      color: c.text,
      fontSize: 14,
      fontWeight: '700',
    },
  });
