import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ActiveRideDriverInfo } from '@/hooks/useCustomerActiveRide';
import { placeText } from '@/lib/contact';
import type { Ride } from '@/store/rideStore';

type Props = {
  ride: Ride;
  driver: ActiveRideDriverInfo | null;
  cancelling: boolean;
  onOpen: () => void;
  /** Resolves to an error message, or null on success. */
  onCancel: () => Promise<string | null>;
};

const STATUS_HEADLINE: Record<string, string> = {
  pending: 'Finding driver…',
  accepted: 'Driver accepted',
  arrived: 'Driver has arrived',
  in_progress: 'Ride in progress',
};

const STATUS_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  pending: 'hourglass-outline',
  accepted: 'car-sport-outline',
  arrived: 'location-outline',
  in_progress: 'navigate-outline',
};

function formatElapsed(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/**
 * Floating card on the customer Home screen showing the customer's active or
 * pending ride, with Track & Chat and confirmed Cancel actions.
 */
export function CustomerActiveRideCard({
  ride,
  driver,
  cancelling,
  onOpen,
  onCancel,
}: Props) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = new Date(ride.created_at).getTime();
    const tick = () => {
      const value = Number.isFinite(started)
        ? Math.max(0, Math.floor((Date.now() - started) / 1000))
        : 0;
      setElapsed(value);
    };
    tick();
    if (ride.status !== 'pending') return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [ride.created_at, ride.status]);

  const isPending = ride.status === 'pending';
  const driverName = driver?.name?.trim() || '';
  const carLine = [driver?.car?.trim(), driver?.plate?.trim()].filter(Boolean).join(' · ');
  const headline = isPending
    ? `${STATUS_HEADLINE.pending} ${formatElapsed(elapsed)}`
    : ride.status === 'accepted'
      ? `${STATUS_HEADLINE.accepted} — ${driverName || 'Driver assigned'}`
      : STATUS_HEADLINE[ride.status] || ride.status.replace('_', ' ');

  const pickupText = placeText(ride.pickup_city, ride.pickup_address) || 'Pickup';
  const dropText = placeText(ride.drop_city, ride.drop_address) || 'Drop';

  function confirmCancel() {
    Alert.alert(
      isPending ? 'Cancel ride request?' : 'Cancel active ride?',
      isPending
        ? 'Drivers will stop seeing this request. You can book again afterwards.'
        : 'Your driver will be notified immediately and the ride will be cancelled.',
      [
        { text: 'Keep ride', style: 'cancel' },
        {
          text: isPending ? 'Cancel request' : 'Cancel ride',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const error = await onCancel();
              if (error) Alert.alert('Could not cancel ride', error);
            })();
          },
        },
      ],
    );
  }

  return (
    <View style={styles.card} pointerEvents="box-none">
      <LinearGradient
        pointerEvents="none"
        colors={isPending ? ['#ffffff', '#fff8e7'] : ['#ffffff', '#e9fbf5']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.topRow}>
        <View style={[styles.iconWrap, ride.status === 'pending' && styles.iconPending]}>
          <Ionicons
            name={STATUS_ICON[ride.status] || 'car-outline'}
            size={17}
            color={ride.status === 'pending' ? '#b45309' : '#ffffff'}
          />
        </View>
        <View style={styles.headlineWrap}>
          <Text numberOfLines={1} style={styles.headline}>
            {headline}
          </Text>
          {!isPending && carLine ? (
            <Text numberOfLines={1} style={styles.carLine}>
              {carLine}
            </Text>
          ) : isPending ? (
            <Text style={styles.carLine}>Waiting for a nearby driver to accept</Text>
          ) : (
            <Text style={styles.carLine}>Your driver is on the way</Text>
          )}
        </View>
        {isPending ? <ActivityIndicator size="small" color="#b45309" /> : null}
      </View>

      <Text numberOfLines={2} style={styles.route}>
        <Text style={styles.routeLabel}>Pickup: </Text>
        {pickupText}
        {'  →  '}
        <Text style={styles.routeLabel}>Drop: </Text>
        {dropText}
      </Text>

      <View style={styles.actions}>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel="Open active ride, track and chat"
          style={styles.openBtn}
        >
          <Ionicons name="navigate" size={15} color="#ffffff" />
          <Text style={styles.openBtnText}>Open Ride · Track & Chat</Text>
        </Pressable>
        <Pressable
          disabled={cancelling}
          onPress={confirmCancel}
          accessibilityRole="button"
          accessibilityLabel={isPending ? 'Cancel ride request' : 'Cancel ride'}
          style={[styles.cancelBtn, cancelling && styles.disabled]}
        >
          <Text style={styles.cancelBtnText}>
            {cancelling ? 'Cancelling…' : isPending ? 'Cancel request' : 'Cancel ride'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginTop: 10,
    backgroundColor: '#ffffff',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.55)',
    padding: 13,
    gap: 9,
    overflow: 'hidden',
    elevation: 10,
    shadowColor: '#0f766e',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 7 },
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1f8a70',
    borderWidth: 1.5,
    borderColor: 'rgba(204, 251, 241, 0.9)',
    shadowColor: '#2dd4bf',
    shadowOpacity: 0.65,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  iconPending: {
    backgroundColor: '#fef3c7',
    borderColor: '#fde68a',
    shadowColor: '#f59e0b',
  },
  headlineWrap: {
    flex: 1,
    minWidth: 0,
  },
  headline: {
    color: '#0f172a',
    fontSize: 14.5,
    fontWeight: '800',
  },
  carLine: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 1,
  },
  route: {
    color: '#334155',
    fontSize: 12.5,
    lineHeight: 17,
  },
  routeLabel: {
    color: '#0f172a',
    fontWeight: '800',
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  openBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0f766e',
    borderRadius: 14,
    paddingVertical: 11,
    shadowColor: '#0f766e',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  openBtnText: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '800',
  },
  cancelBtn: {
    paddingHorizontal: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fee2e2',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
    borderRadius: 14,
    paddingVertical: 11,
  },
  cancelBtnText: {
    color: '#b91c1c',
    fontSize: 12.5,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.6,
  },
});
