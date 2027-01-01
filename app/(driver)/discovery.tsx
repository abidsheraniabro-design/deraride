import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { BottomTabBar, useTabBarSpace } from '@/components/BottomTabBar';
import { SkeletonBlock, SkeletonCard } from '@/components/Skeleton';
import { MapView } from '@/components/MapView';
import { ScenicHero } from '@/components/ScenicBackdrop';
import { placeText } from '@/lib/contact';
import {
  DEFAULT_MAP_CENTER,
  DISCOVERY_RADIUS_KM,
  DISCOVERY_REFRESH_MS,
  SKIP_SNOOZE_MS,
  formatDistanceKm,
  formatRelativeTime,
  loadSkippedRides,
  saveSkippedRides,
  type DemandPin,
  type MapMarker,
} from '@/lib/discovery';
import { haversineKm, getCurrentLocation, type Coordinates } from '@/lib/location';
import { ensureRealtimeAuth, observeChannel } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';
import type { Ride } from '@/store/rideStore';

const PENDING_RIDE_TTL_MS = 30 * 60 * 1000;
const DEMAND_RADIUS_KM = DISCOVERY_RADIUS_KM * 2;

type CustomerInfo = { name: string; avatarUrl: string | null };

type PresenceRow = {
  customer_id: string;
  area_label: string | null;
  approx_lat: number;
  approx_lng: number;
  city: string | null;
  updated_at: string;
  expires_at: string;
};

function rideTime(ride: Ride) {
  const value = new Date(ride.created_at).getTime();
  return Number.isFinite(value) ? value : 0;
}

function isPendingRideLive(ride: Ride) {
  if (ride.status !== 'pending' || ride.driver_id) return false;
  const created = rideTime(ride);
  if (!created) return false;
  return Date.now() - created <= PENDING_RIDE_TTL_MS;
}

function latestPerCustomer(list: Ride[]): Ride[] {
  const newest = new Map<string, Ride>();
  for (const ride of list) {
    const existing = newest.get(ride.customer_id);
    if (!existing || rideTime(ride) >= rideTime(existing)) newest.set(ride.customer_id, ride);
  }
  return [...newest.values()].sort((a, b) => rideTime(b) - rideTime(a));
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'C';
  return `${parts[0][0] ?? ''}${parts.length > 1 ? parts[parts.length - 1][0] ?? '' : ''}`.toUpperCase();
}

function isMissingTableError(error: { code?: string | null; message?: string | null }) {
  const flat = `${error.code ?? ''} ${error.message ?? ''}`;
  return /42P01|PGRST205|schema cache|customer_presence.*does not exist/i.test(flat);
}

export default function DriverDiscovery() {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const [driverCoords, setDriverCoords] = useState<Coordinates | null>(null);
  const [driverOnline, setDriverOnline] = useState(false);
  const [rides, setRides] = useState<Ride[]>([]);
  const [customers, setCustomers] = useState<Map<string, CustomerInfo>>(new Map());
  const [demand, setDemand] = useState<DemandPin[]>([]);
  const [demandUnsupported, setDemandUnsupported] = useState(false);
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');
  const seqRef = useRef(0);
  const lastTriggerRef = useRef(0);
  const snoozesRef = useRef<Map<string, number>>(new Map());

  const origin = driverCoords ?? DEFAULT_MAP_CENTER;

  useEffect(() => {
    let active = true;
    void getCurrentLocation()
      .then(coords => {
        if (active) setDriverCoords(coords);
      })
      .catch(error => {
        devLog(
          '[driver-discovery] location unavailable',
          error instanceof Error ? error.message : error,
        );
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void loadSkippedRides(user.id).then(map => {
      if (!active) return;
      snoozesRef.current = map;
      setSkippedIds(new Set(map.keys()));
    });
    return () => {
      active = false;
    };
  }, [user]);

  const load = useCallback(
    async (manual = false) => {
      if (!user) return;
      if (manual) setRefreshing(true);
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      const now = Date.now();
      const originPoint = origin;
      const cutoffIso = new Date(now - PENDING_RIDE_TTL_MS).toISOString();
      try {
        const [ridesResult, onlineResult, demandResult] = await Promise.all([
          supabase
            .from('rides')
            .select('*')
            .eq('status', 'pending')
            .is('driver_id', null)
            .gte('created_at', cutoffIso)
            .order('created_at', { ascending: false })
            .limit(100),
          supabase.from('driver_profiles').select('is_online').eq('user_id', user.id).maybeSingle(),
          supabase
            .from('customer_presence')
            .select('customer_id,area_label,approx_lat,approx_lng,city,updated_at,expires_at')
            .gt('expires_at', new Date(now).toISOString())
            .order('updated_at', { ascending: false })
            .limit(80),
        ]);
        if (ridesResult.error) throw ridesResult.error;
        if (onlineResult.error) devLog('[driver-discovery] online status failed', onlineResult.error.message);

        const valid = ((ridesResult.data || []) as Ride[]).filter(isPendingRideLive);
        const latest = latestPerCustomer(valid);
        const customerIds = Array.from(new Set(latest.map(ride => ride.customer_id)));
        let customerMap = new Map<string, CustomerInfo>();
        if (customerIds.length) {
          const profileResult = await supabase
            .from('profiles')
            .select('id,full_name,avatar_url')
            .in('id', customerIds);
          if (profileResult.error) {
            devLog('[driver-discovery] customer profiles failed', profileResult.error.message);
          } else {
            customerMap = new Map(
              ((profileResult.data || []) as Array<{
                id: string;
                full_name: string | null;
                avatar_url: string | null;
              }>).map(row => [
                row.id,
                { name: row.full_name?.trim() || 'Customer', avatarUrl: row.avatar_url || null },
              ]),
            );
          }
        }

        let demandList: DemandPin[] = [];
        let unsupported = false;
        if (demandResult.error) {
          if (isMissingTableError(demandResult.error)) {
            unsupported = true;
          } else {
            devLog('[driver-discovery] demand query failed', demandResult.error.message);
          }
        } else {
          demandList = ((demandResult.data || []) as PresenceRow[]).flatMap(row => {
            const latitude = Number(row.approx_lat);
            const longitude = Number(row.approx_lng);
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
            const distanceKm = haversineKm(originPoint, { latitude, longitude });
            if (distanceKm > DEMAND_RADIUS_KM) return [];
            return [
              {
                id: row.customer_id,
                areaLabel: row.area_label?.trim() || row.city?.trim() || 'Nearby area',
                city: row.city?.trim() || null,
                latitude,
                longitude,
                distanceKm,
                updatedAt: row.updated_at,
                expiresAt: row.expires_at,
              },
            ];
          });
          demandList.sort((a, b) => a.distanceKm - b.distanceKm);
        }

        if (seq !== seqRef.current) return;

        // Expire local snoozes so skipped requests can alert again after 3 min.
        let snoozeChanged = false;
        for (const [id, until] of Array.from(snoozesRef.current.entries())) {
          if (until <= now) {
            snoozesRef.current.delete(id);
            snoozeChanged = true;
          }
        }
        if (snoozeChanged) {
          setSkippedIds(new Set(snoozesRef.current.keys()));
          void saveSkippedRides(user.id, snoozesRef.current);
        }

        setRides(latest);
        setCustomers(customerMap);
        setDemand(demandList);
        setDemandUnsupported(unsupported);
        setDriverOnline(Boolean(onlineResult.data?.is_online));
        setLastUpdated(new Date().toISOString());
        setErrorMessage('');
      } catch (error) {
        if (seq !== seqRef.current) return;
        devLog('[driver-discovery] load failed', error);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Could not refresh pending requests. Check your connection and try again.',
        );
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          if (manual) setRefreshing(false);
        }
      }
    },
    [origin, user],
  );

  const loadRef = useRef(load);
  loadRef.current = load;

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      let active = true;
      let channel: RealtimeChannel | null = null;
      void load();
      const timer = setInterval(() => {
        if (active) void loadRef.current();
      }, DISCOVERY_REFRESH_MS);
      const trigger = () => {
        if (!active) return;
        const current = Date.now();
        if (current - lastTriggerRef.current < 4000) return;
        lastTriggerRef.current = current;
        void loadRef.current();
      };

      void (async () => {
        const authed = await ensureRealtimeAuth('driver-discovery');
        if (!authed || !active) return;
        const next = supabase
          .channel(`driver-discovery-${user.id}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'rides' },
            payload => {
              logRealtimeOnly(payload);
              trigger();
            },
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'customer_presence' },
            payload => {
              logRealtimeOnly(payload);
              trigger();
            },
          );
        channel = next;
        observeChannel(next, 'driver-discovery');
      })();

      return () => {
        active = false;
        clearInterval(timer);
        if (channel) void supabase.removeChannel(channel);
      };
    }, [load, user]),
  );

  function hideRide(ride: Ride) {
    if (!user) return;
    snoozesRef.current.set(ride.id, Date.now() + SKIP_SNOOZE_MS);
    setSkippedIds(new Set(snoozesRef.current.keys()));
    void saveSkippedRides(user.id, snoozesRef.current);
  }

  async function acceptRide(ride: Ride) {
    if (!user || acceptingId) return;
    setAcceptingId(ride.id);
    const { data, error } = await supabase
      .from('rides')
      .update({
        driver_id: user.id,
        status: 'accepted',
        accepted_at: new Date().toISOString(),
      })
      .eq('id', ride.id)
      .eq('status', 'pending')
      .is('driver_id', null)
      .select('id')
      .maybeSingle();
    setAcceptingId(null);
    if (error) {
      Alert.alert('Could not accept ride', error.message);
      return;
    }
    if (!data) {
      Alert.alert('Request no longer available', 'Another driver may have accepted it.');
      void loadRef.current();
      return;
    }
    router.push(`/(driver)/ride/${ride.id}`);
  }

  function chatRide(ride: Ride) {
    router.push(`/(driver)/ride/${ride.id}/chat`);
  }

  const markers = useMemo<MapMarker[]>(() => {
    const list: MapMarker[] = [];
    if (driverCoords) {
      list.push({
        id: 'me',
        latitude: driverCoords.latitude,
        longitude: driverCoords.longitude,
        kind: 'driver',
        label: 'ME',
      });
    }
    for (const ride of rides) {
      list.push({
        id: `ride-${ride.id}`,
        latitude: Number(ride.pickup_lat),
        longitude: Number(ride.pickup_lng),
        kind: 'pickup',
        label: 'P',
      });
    }
    for (const pin of demand) {
      list.push({
        id: `demand-${pin.id}`,
        latitude: pin.latitude,
        longitude: pin.longitude,
        kind: 'demand',
        label: 'D',
      });
    }
    return list;
  }, [demand, driverCoords, rides]);

  const fitToken = useMemo(
    () =>
      `${origin.latitude.toFixed(3)},${origin.longitude.toFixed(3)}:${rides
        .map(ride => ride.id.slice(0, 6))
        .join(',')}:${demand.map(pin => pin.id.slice(0, 6)).join(',')}`,
    [demand, origin.latitude, origin.longitude, rides],
  );

  return (
    <View style={styles.root}>
      <ScenicHero style={{ paddingTop: insets.top + 10, paddingBottom: 14, paddingHorizontal: 16 }}>
        <View style={styles.heroRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.heroKicker}>DERA RIDE · DISCOVERY</Text>
            <Text style={styles.heroTitle}>Customers</Text>
          </View>
          <Pressable
            onPress={() => void load(true)}
            accessibilityRole="button"
            accessibilityLabel="Refresh customers and pending requests"
            style={styles.heroBtn}
          >
            <Ionicons name="refresh" size={15} color="#F0FDFA" />
            <Text style={styles.heroBtnText}>Refresh</Text>
          </Pressable>
        </View>
      </ScenicHero>

      <View style={styles.mapBox}>
        <MapView
          center={origin}
          markers={markers}
          fit
          fitToken={fitToken}
          mapDark={isDark}
          mapBackground={colors.mapBackground}
        />
        <View style={styles.mapLegend} pointerEvents="none">
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
            <Text style={styles.legendText}>You</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.mapPickup }]} />
            <Text style={styles.legendText}>Pickup</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.accent }]} />
            <Text style={styles.legendText}>Demand</Text>
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingBottom: tabSpace + 24 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {!driverOnline ? (
          <View style={styles.offlineBanner}>
            <Ionicons name="cloud-offline-outline" size={16} color={colors.warning} />
            <Text style={styles.offlineBannerText}>
              You are offline. Go Online on Home before accepting a request.
            </Text>
          </View>
        ) : null}

        <Text style={styles.updatedText}>
          {lastUpdated
            ? `Updated ${formatRelativeTime(lastUpdated)} · auto-refreshes every 15s`
            : 'Refreshing nearby requests…'}
        </Text>
        {Boolean(errorMessage) && (
          <View style={styles.errorBox}>
            <Ionicons name="cloud-offline-outline" size={16} color={colors.danger} />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        )}

        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleWrap}>
            <Ionicons name="receipt-outline" size={18} color={colors.primary} />
            <Text style={styles.sectionTitle}>Pending ride requests</Text>
          </View>
          <View style={styles.countChip}>
            <Text style={styles.countChipText}>{rides.length}</Text>
          </View>
        </View>
        <Text style={styles.sectionHint}>
          Unassigned customer requests near you. Fares are negotiated in chat.
        </Text>

        {loading ? (
          <View style={styles.skeletonList} accessibilityLabel="Loading pending requests">
            {[0, 1, 2].map(index => (
              <SkeletonCard key={index} height={158} style={styles.requestSkeleton}>
                <View style={styles.driverSkeletonTop}>
                  <SkeletonBlock width={46} height={46} radius={23} />
                  <View style={{ flex: 1, gap: 6 }}>
                    <SkeletonBlock width="50%" height={14} />
                    <SkeletonBlock width="35%" height={11} />
                  </View>
                </View>
                <SkeletonBlock width="80%" height={12} />
                <SkeletonBlock width="66%" height={12} />
                <SkeletonBlock height={36} radius={12} />
              </SkeletonCard>
            ))}
          </View>
        ) : rides.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="car-outline" size={26} color={colors.primary} />
            <Text style={styles.emptyTitle}>No pending requests right now.</Text>
            <Text style={styles.emptyHint}>
              New requests appear automatically while you stay on this tab.
            </Text>
          </View>
        ) : (
          rides.map(ride => {
            const customer = customers.get(ride.customer_id);
            const customerName = customer?.name || 'Customer';
            const pickupDistance = haversineKm(origin, {
              latitude: Number(ride.pickup_lat),
              longitude: Number(ride.pickup_lng),
            });
            const skipped = skippedIds.has(ride.id);
            const busy = acceptingId === ride.id;
            return (
              <View key={ride.id} style={styles.requestCard}>
                <View style={styles.customerRow}>
                  {customer?.avatarUrl ? (
                    <Image source={{ uri: customer.avatarUrl }} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatar, styles.avatarFallback]}>
                      <Text style={styles.avatarFallbackText}>{initials(customerName)}</Text>
                    </View>
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={styles.customerName}>
                      {customerName}
                    </Text>
                    <Text style={styles.requestTime}>
                      Requested {formatRelativeTime(ride.created_at)}
                    </Text>
                  </View>
                  <View style={styles.distanceChip}>
                    <Ionicons name="navigate-outline" size={12} color={colors.primary} />
                    <Text style={styles.distanceText}>{formatDistanceKm(pickupDistance)}</Text>
                  </View>
                </View>

                <View style={styles.routeBox}>
                  <View style={styles.routeRow}>
                    <View style={styles.pickupDot} />
                    <Text style={styles.routeText}>
                      <Text style={styles.routeLabel}>Pickup: </Text>
                      {placeText(ride.pickup_city, ride.pickup_address) || 'Not provided'}
                    </Text>
                  </View>
                  <View style={styles.routeLine} />
                  <View style={styles.routeRow}>
                    <View style={styles.dropDot} />
                    <Text style={styles.routeTextMuted}>
                      <Text style={styles.routeLabel}>Drop: </Text>
                      {placeText(ride.drop_city, ride.drop_address) || 'Not provided'}
                    </Text>
                  </View>
                </View>

                <View style={styles.metaRow}>
                  <View style={styles.fareChip}>
                    <Ionicons name="chatbubble-ellipses-outline" size={12} color={colors.primary} />
                    <Text style={styles.fareChipText}>Fare: Negotiable in chat</Text>
                  </View>
                  {ride.distance_km !== null && ride.distance_km !== undefined ? (
                    <Text style={styles.tripDistance}>
                      Trip {Number(ride.distance_km).toFixed(1)} km
                    </Text>
                  ) : null}
                </View>

                {skipped ? (
                  <View style={styles.skippedBadge}>
                    <Ionicons name="eye-off-outline" size={12} color={colors.textMuted} />
                    <Text style={styles.skippedBadgeText}>Skipped · 3 min snooze</Text>
                  </View>
                ) : null}

                <View style={styles.actionsRow}>
                  <Pressable
                    disabled={busy}
                    onPress={() => void acceptRide(ride)}
                    accessibilityRole="button"
                    accessibilityLabel={`Accept ride from ${customerName}`}
                    style={[styles.acceptBtn, busy && styles.disabled]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.onPrimary} />
                    ) : (
                      <Ionicons name="checkmark-circle-outline" size={16} color={colors.onPrimary} />
                    )}
                    <Text style={styles.acceptBtnText}>{busy ? 'Accepting…' : 'Accept'}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => chatRide(ride)}
                    accessibilityRole="button"
                    accessibilityLabel={`Chat with ${customerName}`}
                    style={styles.chatBtn}
                  >
                    <Ionicons name="chatbubble-outline" size={15} color={colors.primary} />
                    <Text style={styles.chatBtnText}>Chat</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => hideRide(ride)}
                    accessibilityRole="button"
                    accessibilityLabel="Hide or skip this request for 3 minutes"
                    style={styles.skipBtn}
                  >
                    <Ionicons name="eye-off-outline" size={15} color={colors.textMuted} />
                    <Text style={styles.skipBtnText}>Hide/Skip</Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}

        <View style={[styles.sectionHeader, styles.demandHeader]}>
          <View style={styles.sectionTitleWrap}>
            <Ionicons name="flame-outline" size={18} color={colors.accent} />
            <Text style={styles.sectionTitle}>Looking for a ride</Text>
          </View>
          <View style={styles.demandCountChip}>
            <Text style={styles.demandCountText}>{demand.length}</Text>
          </View>
        </View>
        <Text style={styles.sectionHint}>
          Customers who opted in to share their approximate area. No exact GPS or phone numbers.
        </Text>

        {demandUnsupported ? (
          <View style={styles.infoBox}>
            <Ionicons name="information-circle-outline" size={16} color={colors.textMuted} />
            <Text style={styles.infoText}>
              Customer demand sharing appears here once the 0011_customer_presence.sql migration is
              applied.
            </Text>
          </View>
        ) : demand.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="flame-outline" size={24} color={colors.accent} />
            <Text style={styles.emptyTitle}>No customers sharing demand right now.</Text>
            <Text style={styles.emptyHint}>
              Customers can turn on “Show me to nearby drivers (area only)” from their Home screen.
            </Text>
          </View>
        ) : (
          demand.map(pin => (
            <View key={pin.id} style={styles.demandCard}>
              <View style={styles.demandBadge}>
                <Ionicons name="flame" size={12} color={colors.onAccent} />
                <Text style={styles.demandBadgeText}>Demand</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={styles.demandArea}>
                  {pin.areaLabel}
                </Text>
                <Text style={styles.demandMeta}>
                  {pin.city ? `${pin.city} · ` : ''}
                  {formatDistanceKm(pin.distanceKm)} away · {formatRelativeTime(pin.updatedAt)}
                </Text>
                <Text style={styles.demandPrivacy}>Approximate area only · expires automatically</Text>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <BottomTabBar role="driver" active="discovery" />
    </View>
  );
}

function logRealtimeOnly(payload: unknown) {
  const value = payload as { eventType?: string } | null;
  devLog(`[driver-discovery] realtime ${value?.eventType ?? 'event'}`);
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: c.background,
    },
    flex: {
      flex: 1,
    },
    heroRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    heroKicker: {
      color: '#99F6E4',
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
    heroBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: 'rgba(255, 255, 255, 0.16)',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: 'rgba(94, 234, 212, 0.42)',
      borderRadius: 14,
      paddingHorizontal: 11,
      paddingVertical: 8,
    },
    heroBtnText: {
      color: '#F0FDFA',
      fontWeight: '800',
      fontSize: 12,
    },
    mapBox: {
      height: 230,
      marginHorizontal: 14,
      marginTop: 12,
      borderRadius: 24,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.mapBackground,
    },
    mapLegend: {
      position: 'absolute',
      left: 10,
      bottom: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      backgroundColor: c.overlay,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 12,
    },
    legendItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    legendDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
      borderWidth: 1.5,
      borderColor: c.onDark,
    },
    legendText: {
      color: c.onDark,
      fontSize: 10.5,
      fontWeight: '700',
    },
    content: {
      paddingHorizontal: 14,
      paddingTop: 12,
      gap: 10,
    },
    offlineBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: c.warningSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.warning,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    offlineBannerText: {
      flex: 1,
      color: c.warning,
      fontSize: 12,
      fontWeight: '700',
    },
    updatedText: {
      color: c.textMuted,
      fontSize: 11.5,
      marginTop: -2,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: c.dangerSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.danger,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    errorText: {
      flex: 1,
      color: c.danger,
      fontSize: 12,
      fontWeight: '600',
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 4,
    },
    demandHeader: {
      marginTop: 16,
    },
    sectionTitleWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      flex: 1,
      minWidth: 0,
    },
    sectionTitle: {
      color: c.text,
      fontSize: 18,
      fontWeight: '800',
    },
    countChip: {
      minWidth: 26,
      height: 26,
      borderRadius: 13,
      paddingHorizontal: 8,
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
    demandCountChip: {
      minWidth: 26,
      height: 26,
      borderRadius: 13,
      paddingHorizontal: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    demandCountText: {
      color: c.accent,
      fontSize: 12,
      fontWeight: '800',
    },
    sectionHint: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
      marginTop: -4,
    },
    centerBox: {
      alignItems: 'center',
      gap: 8,
      paddingVertical: 30,
    },
    centerText: {
      color: c.textMuted,
      fontSize: 13,
    },
    skeletonList: {
      gap: 10,
    },
    requestSkeleton: {
      height: 158,
      gap: 9,
      justifyContent: 'center',
    },
    driverSkeletonTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    emptyCard: {
      alignItems: 'center',
      gap: 7,
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 20,
      paddingVertical: 22,
    },
    emptyTitle: {
      color: c.text,
      fontSize: 14.5,
      fontWeight: '800',
      textAlign: 'center',
    },
    emptyHint: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
      textAlign: 'center',
    },
    requestCard: {
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      padding: 13,
      gap: 10,
      shadowColor: c.shadow,
      shadowOpacity: 0.08,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 3,
    },
    customerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    avatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: c.primarySoft,
    },
    avatarFallback: {
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: c.border,
    },
    avatarFallbackText: {
      color: c.primary,
      fontSize: 15,
      fontWeight: '900',
    },
    customerName: {
      color: c.text,
      fontSize: 14.5,
      fontWeight: '800',
    },
    requestTime: {
      color: c.textMuted,
      fontSize: 11.5,
      marginTop: 2,
    },
    distanceChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: c.primarySoft,
      borderRadius: 10,
      paddingHorizontal: 7,
      paddingVertical: 4,
    },
    distanceText: {
      color: c.primary,
      fontSize: 11,
      fontWeight: '800',
    },
    routeBox: {
      backgroundColor: c.surface,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 10,
      paddingVertical: 9,
      gap: 4,
    },
    routeRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    pickupDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
      marginTop: 4,
      backgroundColor: c.primary,
    },
    dropDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
      marginTop: 4,
      backgroundColor: c.accent,
    },
    routeLine: {
      marginLeft: 4,
      width: 1,
      height: 8,
      backgroundColor: c.border,
    },
    routeText: {
      flex: 1,
      color: c.text,
      fontSize: 12.5,
      lineHeight: 18,
      fontWeight: '600',
    },
    routeTextMuted: {
      flex: 1,
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
      fontWeight: '600',
    },
    routeLabel: {
      color: c.text,
      fontWeight: '800',
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 7,
    },
    fareChip: {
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
    fareChipText: {
      color: c.primary,
      fontSize: 11.5,
      fontWeight: '800',
    },
    tripDistance: {
      color: c.textMuted,
      fontSize: 11.5,
      fontWeight: '600',
    },
    skippedBadge: {
      alignSelf: 'flex-start',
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
    actionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    acceptBtn: {
      flex: 1.1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: c.primary,
      borderRadius: 13,
      paddingVertical: 11,
      paddingHorizontal: 8,
    },
    acceptBtnText: {
      color: c.onPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    chatBtn: {
      flex: 0.85,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.primary,
      borderRadius: 13,
      paddingVertical: 10,
      paddingHorizontal: 8,
    },
    chatBtnText: {
      color: c.primary,
      fontSize: 12.5,
      fontWeight: '800',
    },
    skipBtn: {
      flex: 1.05,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 13,
      paddingVertical: 10,
      paddingHorizontal: 8,
    },
    skipBtnText: {
      color: c.textMuted,
      fontSize: 12,
      fontWeight: '800',
    },
    disabled: {
      opacity: 0.6,
    },
    infoBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      borderRadius: 14,
      paddingHorizontal: 11,
      paddingVertical: 10,
    },
    infoText: {
      flex: 1,
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
    },
    demandCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
    },
    demandBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.accent,
      borderRadius: 10,
      paddingHorizontal: 7,
      paddingVertical: 5,
    },
    demandBadgeText: {
      color: c.onAccent,
      fontSize: 10.5,
      fontWeight: '900',
      letterSpacing: 0.2,
    },
    demandArea: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    demandMeta: {
      color: c.textMuted,
      fontSize: 12,
      marginTop: 2,
    },
    demandPrivacy: {
      color: c.textMuted,
      fontSize: 10.5,
      marginTop: 3,
      opacity: 0.85,
    },
  });
