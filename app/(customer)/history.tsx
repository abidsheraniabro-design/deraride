import { devLog } from '@/lib/logger';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { RideCard } from '@/components/RideCard';
import { ACTIVE_RIDE_STATUSES, cancelRide } from '@/lib/rideActions';
import { notifyRideCancelled } from '@/lib/rideSession';
import { storeRepeatRide } from '@/lib/savedPlaces';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';
import type { Ride } from '@/store/rideStore';

export default function History() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const [rides, setRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [repeatBusy, setRepeatBusy] = useState(false);

  const load = useCallback(async () => {
    if (!user) {
      setRides([]);
      setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from('rides')
      .select('*')
      .eq('customer_id', user.id)
      .order('created_at', { ascending: false });
    if (error) devLog('[customer-history] load failed', error.message);
    setRides((data || []) as Ride[]);
    setLoading(false);
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  function confirmCancel(ride: Ride) {
    const pending = ride.status === 'pending';
    Alert.alert(
      pending ? 'Cancel ride request?' : 'Cancel active ride?',
      pending
        ? 'Drivers will stop seeing this request. You can book again afterwards.'
        : 'Your driver will be notified and the ride will be cancelled.',
      [
        { text: 'Keep ride', style: 'cancel' },
        {
          text: pending ? 'Cancel request' : 'Cancel ride',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setCancellingId(ride.id);
              const { error } = await cancelRide(ride.id, 'customer_cancelled');
              setCancellingId(null);
              if (error) {
                Alert.alert('Could not cancel ride', error);
                return;
              }
              notifyRideCancelled(ride.id);
              setRides(current =>
                current.map(item =>
                  item.id === ride.id
                    ? {
                        ...item,
                        status: 'cancelled',
                        cancelled_at: new Date().toISOString(),
                      }
                    : item,
                ),
              );
              // Return to Home with the active card dismissed, cache cleared and
              // booking cooldown reset so a new request can be placed right away.
              router.replace('/(customer)/home');
            })();
          },
        },
      ],
    );
  }

  async function repeatLastRide() {
    if (!user || repeatBusy) return;
    const last = rides.find(r => r.status === 'completed' || r.status === 'cancelled');
    if (!last) {
      Alert.alert(
        'No previous ride',
        'Complete or cancel a ride first, then you can repeat it here.',
      );
      return;
    }
    setRepeatBusy(true);
    try {
      await storeRepeatRide(user.id, last);
      router.replace('/(customer)/home');
    } catch {
      Alert.alert('Could not prepare last ride', 'Please try again.');
    } finally {
      setRepeatBusy(false);
    }
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>Ride history</Text>
        <Pressable
          disabled={loading || repeatBusy}
          onPress={() => void repeatLastRide()}
          accessibilityRole="button"
          accessibilityLabel="Repeat last ride"
          style={[styles.repeatBtn, (loading || repeatBusy) && styles.disabled]}
        >
          <Ionicons name="repeat-outline" size={15} color={colors.primary} />
          <Text style={styles.repeatBtnText}>
            {repeatBusy ? 'Loading…' : 'Repeat Last Ride'}
          </Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={rides}
          keyExtractor={ride => ride.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={styles.empty}>No rides yet.</Text>}
          renderItem={({ item }) => {
            const active = ACTIVE_RIDE_STATUSES.includes(item.status);
            const busy = cancellingId === item.id;
            return (
              <View style={styles.row}>
                <Pressable
                  disabled={!active}
                  onPress={() => router.push(`/(customer)/ride/${item.id}`)}
                  accessibilityRole={active ? 'button' : undefined}
                  accessibilityLabel={
                    active ? `Open active ride, status ${item.status}` : undefined
                  }
                >
                  <RideCard ride={item} />
                </Pressable>
                {active ? (
                  <View style={styles.actions}>
                    <Pressable
                      onPress={() => router.push(`/(customer)/ride/${item.id}`)}
                      accessibilityRole="button"
                      accessibilityLabel="Open active ride, track and chat"
                      style={[styles.actionBtn, styles.openBtn]}
                    >
                      <Ionicons name="navigate-outline" size={15} color={colors.onPrimary} />
                      <Text style={styles.openBtnText}>Continue · Track & Chat</Text>
                    </Pressable>
                    <Pressable
                      disabled={busy}
                      onPress={() => confirmCancel(item)}
                      accessibilityRole="button"
                      accessibilityLabel="Cancel this ride"
                      style={[styles.actionBtn, styles.cancelBtn, busy && styles.disabled]}
                    >
                      <Text style={styles.cancelBtnText}>
                        {busy ? 'Cancelling…' : 'Cancel'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      padding: 16,
      backgroundColor: c.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginBottom: 14,
    },
    backBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
    },
    title: {
      flex: 1,
      fontSize: 26,
      fontWeight: '800',
      color: c.text,
    },
    repeatBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    repeatBtnText: {
      color: c.primary,
      fontSize: 11.5,
      fontWeight: '800',
    },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    list: {
      paddingBottom: 30,
    },
    empty: {
      color: c.textMuted,
      fontSize: 14,
    },
    row: {
      gap: 6,
      marginBottom: 10,
    },
    actions: {
      flexDirection: 'row',
      gap: 8,
    },
    actionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      borderRadius: 10,
      paddingVertical: 10,
      paddingHorizontal: 12,
    },
    openBtn: {
      flex: 1,
      backgroundColor: c.primary,
    },
    openBtnText: {
      color: c.onPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    cancelBtn: {
      backgroundColor: c.dangerSoft,
    },
    cancelBtnText: {
      color: c.danger,
      fontSize: 13,
      fontWeight: '800',
    },
    disabled: {
      opacity: 0.6,
    },
  });
