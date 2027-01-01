import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { BottomTabBar, useTabBarSpace } from '@/components/BottomTabBar';
import { SkeletonBlock, SkeletonCard } from '@/components/Skeleton';
import { ImagePreviewModal } from '@/components/ImagePreviewModal';
import { MapView } from '@/components/MapView';
import { ScenicHero } from '@/components/ScenicBackdrop';
import {
  DEFAULT_MAP_CENTER,
  DISCOVERY_RADIUS_KM,
  DISCOVERY_REFRESH_MS,
  DRIVER_STALE_MS,
  formatDistanceKm,
  formatRelativeTime,
  isWithinRadius,
  nearestCityName,
  type MapMarker,
  type NearbyDriver,
} from '@/lib/discovery';
import { haversineKm, getCurrentLocation, type Coordinates } from '@/lib/location';
import { ensureRealtimeAuth, observeChannel } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

type LiveRow = {
  driver_id: string;
  lat: number;
  lng: number;
  updated_at: string;
};

type DriverProfileRow = {
  user_id: string;
  car_model: string | null;
  car_color: string | null;
  number_plate: string | null;
  car_photo_url: string | null;
  avg_rating: number | string | null;
  is_online: boolean | null;
};

type ProfileRow = {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'D';
  return `${parts[0][0] ?? ''}${parts.length > 1 ? parts[parts.length - 1][0] ?? '' : ''}`.toUpperCase();
}

export default function CustomerDiscovery() {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const [center, setCenter] = useState<Coordinates>(DEFAULT_MAP_CENTER);
  const [locationNote, setLocationNote] = useState('');
  const [locationReady, setLocationReady] = useState(false);
  const [drivers, setDrivers] = useState<NearbyDriver[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');
  const [preview, setPreview] = useState<{ uri: string; title: string } | null>(null);
  const seqRef = useRef(0);
  const lastTriggerRef = useRef(0);
  const loadedOnceRef = useRef(false);

  useEffect(() => {
    let active = true;
    void getCurrentLocation()
      .then(coords => {
        if (!active) return;
        setCenter(coords);
        setLocationNote('');
      })
      .catch(error => {
        if (!active) return;
        devLog('[customer-discovery] location unavailable', error instanceof Error ? error.message : error);
        setCenter(DEFAULT_MAP_CENTER);
        setLocationNote('Location is off — showing drivers around Dera Murad Jamali.');
      })
      .finally(() => {
        if (active) setLocationReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(
    async (manual = false) => {
      if (!user || !locationReady) return;
      if (manual) setRefreshing(true);
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      const origin = center;
      const cutoff = new Date(Date.now() - DRIVER_STALE_MS).toISOString();
      try {
        const { data: live, error } = await supabase
          .from('drivers_live')
          .select('driver_id,lat,lng,updated_at')
          .gt('updated_at', cutoff)
          .order('updated_at', { ascending: false })
          .limit(200);
        if (error) throw error;
        const rows = ((live || []) as LiveRow[]).filter(row => {
          if (!row?.driver_id || row.driver_id === user.id) return false;
          if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) return false;
          return isWithinRadius(origin, { latitude: row.lat, longitude: row.lng });
        });
        if (!rows.length) {
          if (seq === seqRef.current) {
            setDrivers([]);
            setLastUpdated(new Date().toISOString());
            setErrorMessage('');
            setLoading(false);
          }
          return;
        }

        const ids = Array.from(new Set(rows.map(row => row.driver_id)));
        const [driverResult, profileResult] = await Promise.all([
          supabase
            .from('driver_profiles')
            .select('user_id,car_model,car_color,number_plate,car_photo_url,avg_rating,is_online')
            .in('user_id', ids),
          supabase.from('profiles').select('id,full_name,avatar_url').in('id', ids),
        ]);
        if (driverResult.error) throw driverResult.error;
        if (profileResult.error) throw profileResult.error;
        if (seq !== seqRef.current) return;

        const driverProfiles = new Map(
          ((driverResult.data || []) as DriverProfileRow[]).map(row => [row.user_id, row]),
        );
        const profiles = new Map(
          ((profileResult.data || []) as ProfileRow[]).map(row => [row.id, row]),
        );

        const list: NearbyDriver[] = rows
          .flatMap(row => {
            const car = driverProfiles.get(row.driver_id);
            if (!car || !car.is_online) return [];
            const profile = profiles.get(row.driver_id);
            const latitude = Number(row.lat);
            const longitude = Number(row.lng);
            const ratingValue = Number(car.avg_rating);
            return [
              {
                id: row.driver_id,
                name: profile?.full_name?.trim() || 'Dera Ride driver',
                avatarUrl: profile?.avatar_url || null,
                carModel: car.car_model?.trim() || 'Car',
                carColor: car.car_color?.trim() || '',
                carPhotoUrl: car.car_photo_url || '',
                plate: car.number_plate?.trim() || '',
                rating: Number.isFinite(ratingValue) ? Math.max(0, Math.min(5, ratingValue)) : 5,
                latitude,
                longitude,
                distanceKm: haversineKm(origin, { latitude, longitude }),
                area: nearestCityName(latitude, longitude),
                updatedAt: row.updated_at,
              },
            ];
          })
          .filter(driver => driver.distanceKm <= DISCOVERY_RADIUS_KM)
          .sort((a, b) => a.distanceKm - b.distanceKm);

        setDrivers(list);
        setLastUpdated(new Date().toISOString());
        setErrorMessage('');
      } catch (error) {
        if (seq !== seqRef.current) return;
        devLog('[customer-discovery] load failed', error);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Could not refresh nearby drivers. Check your connection and try again.',
        );
      } finally {
        if (seq === seqRef.current) {
          loadedOnceRef.current = true;
          setLoading(false);
          if (manual) setRefreshing(false);
        }
      }
    },
    [center, locationReady, user],
  );

  const loadRef = useRef(load);
  loadRef.current = load;

  useFocusEffect(
    useCallback(() => {
      if (!locationReady || !user) return;
      let active = true;
      let channel: RealtimeChannel | null = null;
      void load();
      const timer = setInterval(() => {
        if (active) void loadRef.current();
      }, DISCOVERY_REFRESH_MS);

      // Realtime is a best-effort accelerator; the 15s poll above is the
      // guaranteed refresh path, and fixed logcat output stays quiet.
      void (async () => {
        const authed = await ensureRealtimeAuth('customer-discovery');
        if (!authed || !active) return;
        const next = supabase
          .channel(`customer-discovery-${user.id}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'drivers_live' },
            () => {
              if (!active) return;
              const now = Date.now();
              if (now - lastTriggerRef.current < 4000) return;
              lastTriggerRef.current = now;
              void loadRef.current();
            },
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'driver_profiles' },
            () => {
              if (!active) return;
              const now = Date.now();
              if (now - lastTriggerRef.current < 4000) return;
              lastTriggerRef.current = now;
              void loadRef.current();
            },
          );
        channel = next;
        observeChannel(next, 'customer-discovery');
      })();

      return () => {
        active = false;
        clearInterval(timer);
        if (channel) void supabase.removeChannel(channel);
      };
    }, [locationReady, load, user]),
  );

  const markers = useMemo<MapMarker[]>(
    () =>
      drivers.map(driver => ({
        id: driver.id,
        latitude: driver.latitude,
        longitude: driver.longitude,
        kind: 'driver',
        label: 'D',
      })),
    [drivers],
  );
  const fitToken = useMemo(
    () =>
      `${center.latitude.toFixed(3)},${center.longitude.toFixed(3)}:${drivers
        .map(driver => driver.id.slice(0, 6))
        .join(',')}`,
    [center, drivers],
  );

  return (
    <View style={styles.root}>
      <ScenicHero style={{ paddingTop: insets.top + 10, paddingBottom: 14, paddingHorizontal: 16 }}>
        <View style={styles.heroRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.heroKicker}>DERA RIDE · DISCOVERY</Text>
            <Text style={styles.heroTitle}>Drivers near you</Text>
          </View>
          <Pressable
            onPress={() => void load(true)}
            accessibilityRole="button"
            accessibilityLabel="Refresh nearby drivers"
            style={styles.heroBtn}
          >
            <Ionicons name="refresh" size={15} color="#F0FDFA" />
            <Text style={styles.heroBtnText}>Refresh</Text>
          </Pressable>
        </View>
      </ScenicHero>

      <View style={styles.mapBox}>
        <MapView
          center={center}
          markers={markers}
          fit
          fitToken={fitToken}
          mapDark={isDark}
          mapBackground={colors.mapBackground}
        />
        <View style={styles.mapLegend} pointerEvents="none">
          <View style={styles.legendDot} />
          <Text style={styles.legendText}>Online driver</Text>
        </View>
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingBottom: tabSpace + 22 }]}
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
        <View style={styles.summaryRow}>
          <View style={styles.countChip}>
            <View style={styles.onlineDot} />
            <Text style={styles.countChipText}>
              {drivers.length} online nearby · within {DISCOVERY_RADIUS_KM} km
            </Text>
          </View>
        </View>
        <Text style={styles.updatedText}>
          {lastUpdated
            ? `Updated ${formatRelativeTime(lastUpdated)} · auto-refreshes every 15s`
            : 'Checking online drivers…'}
        </Text>
        {Boolean(locationNote) && <Text style={styles.noteText}>{locationNote}</Text>}
        {Boolean(errorMessage) && (
          <View style={styles.errorBox}>
            <Ionicons name="cloud-offline-outline" size={16} color={colors.danger} />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        )}

        {loading ? (
          <View style={styles.skeletonList} accessibilityLabel="Loading nearby drivers">
            {[0, 1, 2].map(index => (
              <SkeletonCard key={index} height={136} style={styles.driverSkeleton}>
                <View style={styles.driverSkeletonTop}>
                  <SkeletonBlock width={48} height={48} radius={24} />
                  <View style={{ flex: 1, gap: 7 }}>
                    <SkeletonBlock width="56%" height={14} />
                    <SkeletonBlock width="38%" height={11} />
                    <SkeletonBlock width="72%" height={11} />
                  </View>
                </View>
                <SkeletonBlock height={34} radius={11} />
              </SkeletonCard>
            ))}
          </View>
        ) : drivers.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="car-outline" size={28} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>No drivers online nearby right now.</Text>
            <Text style={styles.emptyHint}>
              Pull down to refresh. Drivers appear here only while they are online and their live
              location is fresh (updated within 2 minutes).
            </Text>
          </View>
        ) : (
          drivers.map(driver => (
            <View key={driver.id} style={styles.driverCard}>
              <View style={styles.driverTopRow}>
                {driver.avatarUrl ? (
                  <Image source={{ uri: driver.avatarUrl }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarFallback]}>
                    <Text style={styles.avatarFallbackText}>{initials(driver.name)}</Text>
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.nameRow}>
                    <Text numberOfLines={1} style={styles.driverName}>
                      {driver.name}
                    </Text>
                    <View style={styles.onlineBadge}>
                      <View style={styles.onlineDotSmall} />
                      <Text style={styles.onlineBadgeText}>Online</Text>
                    </View>
                  </View>
                  <View style={styles.metaRow}>
                    <View style={styles.ratingPill}>
                      <Ionicons name="star" size={12} color={colors.warning} />
                      <Text style={styles.ratingText}>{driver.rating.toFixed(1)}</Text>
                    </View>
                    <Ionicons name="location-outline" size={13} color={colors.textMuted} />
                    <Text numberOfLines={1} style={styles.metaText}>
                      {driver.area} · {formatDistanceKm(driver.distanceKm)} away
                    </Text>
                  </View>
                </View>
              </View>

              <View style={styles.carRow}>
                <Pressable
                  disabled={!driver.carPhotoUrl}
                  onPress={() =>
                    driver.carPhotoUrl &&
                    setPreview({ uri: driver.carPhotoUrl, title: `${driver.name} · ${driver.carModel}` })
                  }
                  accessibilityRole="imagebutton"
                  accessibilityLabel={`View ${driver.carModel} photo`}
                  style={styles.carPhotoBtn}
                >
                  {driver.carPhotoUrl ? (
                    <Image source={{ uri: driver.carPhotoUrl }} style={styles.carPhoto} />
                  ) : (
                    <View style={[styles.carPhoto, styles.carPhotoFallback]}>
                      <Ionicons name="car-sport-outline" size={22} color={colors.primary} />
                    </View>
                  )}
                  {driver.carPhotoUrl ? (
                    <View style={styles.carPhotoZoom}>
                      <Ionicons name="expand-outline" size={10} color={colors.onDark} />
                    </View>
                  ) : null}
                </Pressable>
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Text numberOfLines={1} style={styles.carModel}>
                    {driver.carModel}
                    {driver.carColor ? ` · ${driver.carColor}` : ''}
                  </Text>
                  {driver.plate ? (
                    <View style={styles.plateChip}>
                      <Text numberOfLines={1} style={styles.plateText}>
                        {driver.plate}
                      </Text>
                    </View>
                  ) : null}
                  <Text style={styles.carHint}>Tap the car photo to enlarge</Text>
                </View>
              </View>
            </View>
          ))
        )}
        <Text style={styles.privacyNote}>
          Driver contact details stay private. Chat and phone sharing become available only inside
          an accepted ride.
        </Text>
      </ScrollView>

      <BottomTabBar role="customer" active="discovery" />

      <ImagePreviewModal
        visible={Boolean(preview)}
        uri={preview?.uri ?? ''}
        title={preview?.title}
        onClose={() => setPreview(null)}
      />
    </View>
  );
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
      height: 236,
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
      gap: 5,
      backgroundColor: c.overlay,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 12,
    },
    legendDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
      backgroundColor: c.primary,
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
    summaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    countChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    onlineDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: c.success,
    },
    countChipText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
    updatedText: {
      color: c.textMuted,
      fontSize: 11.5,
      marginTop: -2,
    },
    noteText: {
      color: c.warning,
      fontSize: 11.5,
      fontWeight: '600',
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
    centerBox: {
      alignItems: 'center',
      gap: 8,
      paddingVertical: 34,
    },
    centerText: {
      color: c.textMuted,
      fontSize: 13,
    },
    skeletonList: {
      gap: 10,
    },
    driverSkeleton: {
      height: 136,
      gap: 10,
      justifyContent: 'center',
    },
    driverSkeletonTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    emptyCard: {
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 22,
      paddingVertical: 28,
      shadowColor: c.shadow,
      shadowOpacity: 0.08,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 3,
    },
    emptyIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    emptyTitle: {
      color: c.text,
      fontSize: 15.5,
      fontWeight: '800',
      textAlign: 'center',
    },
    emptyHint: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
      textAlign: 'center',
    },
    driverCard: {
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      padding: 13,
      gap: 11,
      shadowColor: c.shadow,
      shadowOpacity: 0.08,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 3,
    },
    driverTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
    },
    avatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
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
      fontSize: 16,
      fontWeight: '900',
    },
    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    driverName: {
      flex: 1,
      color: c.text,
      fontSize: 15,
      fontWeight: '800',
    },
    onlineBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: c.primarySoft,
      borderRadius: 10,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    onlineDotSmall: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: c.success,
    },
    onlineBadgeText: {
      color: c.primary,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.3,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 4,
    },
    ratingPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.warningSoft,
      borderRadius: 8,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    ratingText: {
      color: c.warning,
      fontSize: 11.5,
      fontWeight: '800',
    },
    metaText: {
      flex: 1,
      color: c.textMuted,
      fontSize: 12,
      fontWeight: '600',
    },
    carRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      backgroundColor: c.surface,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      padding: 8,
    },
    carPhotoBtn: {
      width: 88,
      height: 64,
      borderRadius: 12,
      overflow: 'hidden',
    },
    carPhoto: {
      width: '100%',
      height: '100%',
      backgroundColor: c.primarySoft,
    },
    carPhotoFallback: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    carPhotoZoom: {
      position: 'absolute',
      right: 4,
      bottom: 4,
      width: 18,
      height: 18,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.overlay,
    },
    carModel: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '800',
    },
    plateChip: {
      alignSelf: 'flex-start',
      backgroundColor: c.card,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    plateText: {
      color: c.text,
      fontSize: 11.5,
      fontWeight: '800',
      letterSpacing: 0.8,
    },
    carHint: {
      color: c.textMuted,
      fontSize: 10.5,
    },
    privacyNote: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 17,
      textAlign: 'center',
      paddingHorizontal: 10,
      marginTop: 2,
    },
  });
