import { devLog } from '@/lib/logger';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { initials, openExternalUrl, telUrl, whatsappUrl } from '@/lib/contact';
import { cityFromAddress, getCachedCity } from '@/lib/geocoding';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { useRideLiveLocation } from '@/lib/rideLive';
import { shouldApplyRide } from '@/lib/rideSync';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';
import { useFocusedState } from '@/hooks/useFocusedState';
import { ImagePreviewModal } from './ImagePreviewModal';
import { SkeletonBlock } from './Skeleton';

type RideRow = {
  id: string;
  status: string;
  customer_id: string;
  driver_id: string | null;
  pickup_lat: number;
  pickup_lng: number;
  pickup_address: string | null;
  drop_lat: number;
  drop_lng: number;
  drop_address: string | null;
};

type OtherProfile = {
  id: string;
  full_name: string | null;
  phone: string | null;
  avatar_url: string | null;
  role: string | null;
};

type OtherCar = {
  car_model: string | null;
  car_color: string | null;
  car_year: number | null;
  number_plate: string | null;
  car_photo_url: string | null;
};

type Coords = { latitude: number; longitude: number };

const ACTIVE_STATUSES = ['accepted', 'arrived', 'in_progress'];

/**
 * Compact contact header shown above ride chat messages while a ride is active
 * (accepted / arrived / in_progress). Shows the OTHER participant's avatar,
 * name, phone (call + WhatsApp), approximate city and, when the other party is
 * the driver, the car photo, model/colour and number plate. Never rendered
 * before mutual acceptance.
 */
function ContactSkeleton({ styles }: { styles: ReturnType<typeof createStyles> }) {
  return (
    <View style={styles.skeletonCard} accessibilityLabel="Loading ride contact">
      <SkeletonBlock width={46} height={46} radius={23} />
      <View style={styles.skeletonInfo}>
        <SkeletonBlock width="58%" height={11} radius={6} />
        <SkeletonBlock width="40%" height={9} radius={5} />
      </View>
      <SkeletonBlock width={52} height={24} radius={12} />
    </View>
  );
}

export const RideContactCard = memo(function RideContactCard({ rideId }: { rideId: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const focused = useFocusedState();
  const [ride, setRide] = useState<RideRow | null>(null);
  const [rideLoaded, setRideLoaded] = useState(false);
  const rideRef = useRef<RideRow | null>(null);
  const lastRealtimeAtRef = useRef(0);
  const [profile, setProfile] = useState<OtherProfile | null>(null);
  const [profileDone, setProfileDone] = useState(false);
  const [car, setCar] = useState<OtherCar | null>(null);
  const [city, setCity] = useState('');
  const [cityLoading, setCityLoading] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState('');
  const [brokenCarPhoto, setBrokenCarPhoto] = useState('');
  const [preview, setPreview] = useState<{ uri: string; title: string } | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [rideId]);

  const loadRide = useCallback(async () => {
    const startedAt = Date.now();
    try {
      const { data, error } = await supabase
        .from('rides')
        .select(
          'id,status,customer_id,driver_id,pickup_lat,pickup_lng,pickup_address,drop_lat,drop_lng,drop_address',
        )
        .eq('id', rideId)
        .maybeSingle();
      if (error) {
        devLog('[ride-contact] ride load failed', error.message);
        return null;
      }
      if (lastRealtimeAtRef.current > startedAt) return null;
      return (data as RideRow | null) ?? null;
    } catch (error) {
      devLog(
        '[ride-contact] ride load failed',
        error instanceof Error ? error.message : String(error),
      );
      return null;
    }
  }, [rideId]);

  const applyRide = useCallback((row: RideRow | null) => {
    if (!row) return;
    const previous = rideRef.current;
    const candidate = previous ? { ...previous, ...row } : row;
    if (!shouldApplyRide(previous, candidate)) return;
    rideRef.current = candidate;
    setRide(candidate);
  }, []);

  // ---- Ride row (status + participants) with realtime status updates ----
  // Pauses polling/channel while the screen is blurred (e.g. chat pushed on
  // top) and resubscribes on focus.
  useFocusEffect(
    useCallback(() => {
      if (!rideId || !user) return;
      let active = true;
      let channel: RealtimeChannel | null = null;
      const label = `ride-contact:${rideId}`;

      void loadRide().then(row => {
        if (!active) return;
        applyRide(row);
        setRideLoaded(true);
      });

      // 5s fallback so the contact card still flips to the driver once assigned
      // even if the Realtime channel cannot connect.
      const poll = setInterval(() => {
        if (active) void loadRide().then(row => (active ? applyRide(row) : undefined));
      }, 5000);

      void (async () => {
        try {
          const authed = await ensureRealtimeAuth(label);
          if (!active || !authed) return;
          const next = supabase
            .channel(`ride-contact-ride-${rideId}`)
            .on(
              'postgres_changes',
              { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${rideId}` },
              payload => {
                if (!active) return;
                lastRealtimeAtRef.current = Date.now();
                logRealtimePayload(label, payload);
                const row = payload.new as Partial<RideRow>;
                if (!row?.id) return;
                applyRide(row as RideRow);
              },
            );
          if (!active) {
            void supabase.removeChannel(next);
            return;
          }
          channel = next;
          observeChannel(next, label);
        } catch (error) {
          devLog(
            '[ride-contact] realtime subscribe failed',
            error instanceof Error ? error.message : String(error),
          );
        }
      })();

      return () => {
        active = false;
        clearInterval(poll);
        if (channel) void supabase.removeChannel(channel);
      };
    }, [rideId, user, loadRide, applyRide]),
  );

  const otherId =
    ride && user ? (ride.customer_id === user.id ? ride.driver_id : ride.customer_id) : null;
  const otherIsDriver = Boolean(ride && user && ride.customer_id === user.id && ride.driver_id);
  const viewerIsDriver = Boolean(ride && user && ride.customer_id !== user.id);
  const viewerIsParticipant = Boolean(
    ride &&
      user &&
      (ride.customer_id === user.id ||
        ride.driver_id === user.id ||
        (ride.status === 'pending' && ride.driver_id === null)),
  );
  // Contact header is only rendered after mutual acceptance. Pre-accept
  // negotiation lives in the dedicated OfferChat screen, where the
  // counterparty is read-only and phone/WhatsApp stay hidden.
  const active = Boolean(ride && ACTIVE_STATUSES.includes(ride.status));

  // ---- Other participant's profile (and driver profile + car when driver) ----
  useEffect(() => {
    if (!otherId || !active) {
      setProfile(null);
      setCar(null);
      setProfileDone(false);
      return;
    }
    let mounted = true;
    setProfile(null);
    setCar(null);
    setProfileDone(false);

    void (async () => {
      try {
        const { data: profileData, error: profileError } = await supabase
          .from('profiles')
          .select('id,full_name,phone,avatar_url,role')
          .eq('id', otherId)
          .maybeSingle();
        if (!mounted) return;
        if (profileError) devLog('[ride-contact] profile load failed', profileError.message);
        setProfile((profileData as OtherProfile | null) ?? null);

        if (otherIsDriver) {
          const { data: carData, error: carError } = await supabase
            .from('driver_profiles')
            .select('car_model,car_color,car_year,number_plate,car_photo_url')
            .eq('user_id', otherId)
            .maybeSingle();
          if (!mounted) return;
          if (carError) devLog('[ride-contact] driver profile load failed', carError.message);
          setCar((carData as OtherCar | null) ?? null);
        }
      } catch (error) {
        devLog(
          '[ride-contact] participant load failed',
          error instanceof Error ? error.message : String(error),
        );
      } finally {
        if (mounted) setProfileDone(true);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [otherId, active, otherIsDriver]);

  // Shared two-way live location: the customer sees the driver's position and
  // the driver sees the customer's position while the ride is active.
  const liveState = useRideLiveLocation({
    rideId,
    role: viewerIsDriver ? 'driver' : 'customer',
    userId: user?.id,
    driverId: ride?.driver_id ?? null,
    active: Boolean(focused && ride && ACTIVE_STATUSES.includes(ride.status)),
  });
  const peerLive = otherIsDriver ? liveState.driver : liveState.customer;

  // Where the other party is: live position when available, pickup otherwise.
  const targetCoords = useMemo<Coords | null>(() => {
    if (!ride || !active) return null;
    const source: Coords =
      peerLive ?? { latitude: ride.pickup_lat, longitude: ride.pickup_lng };
    // ~100 m precision: avoids refetching for tiny GPS jitter.
    return {
      latitude: Number(source.latitude.toFixed(3)),
      longitude: Number(source.longitude.toFixed(3)),
    };
  }, [ride, active, peerLive]);

  // ---- City name: Nominatim reverse geocode, cached 24h per ride + user ----
  useEffect(() => {
    if (!active || !otherId || !targetCoords) {
      setCity('');
      setCityLoading(false);
      return;
    }
    let mounted = true;
    setCityLoading(true);
    getCachedCity(`${rideId}:${otherId}`, targetCoords)
      .then(value => {
        if (mounted) setCity(value);
      })
      .catch(error => {
        if (mounted) setCity('');
        devLog('[ride-contact] city lookup failed', error);
      })
      .finally(() => {
        if (mounted) setCityLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [active, otherId, rideId, targetCoords]);

  if (!ride) {
    if (rideLoaded) return null;
    return <ContactSkeleton styles={styles} />;
  }
  if (!active || !viewerIsParticipant) return null;
  if (!otherId || !profileDone) return <ContactSkeleton styles={styles} />;

  const driverView = otherIsDriver;
  // Contact details are unlocked only after mutual acceptance (active ride).
  // Before acceptance the counterparty is read-only (photo + name).
  const contactUnlocked = Boolean(ride && ACTIVE_STATUSES.includes(ride.status));
  const displayName =
    profile?.full_name?.trim() || (driverView ? 'Driver' : 'Customer');
  const phone = contactUnlocked ? profile?.phone?.trim() || '' : '';
  const avatarUrl = profile?.avatar_url?.trim() || '';
  const carPhotoUrl = car?.car_photo_url?.trim() || '';
  const avatarOk = Boolean(avatarUrl) && brokenAvatar !== avatarUrl;
  const carPhotoOk = Boolean(carPhotoUrl) && brokenCarPhoto !== carPhotoUrl;
  const carTitle = [car?.car_color, car?.car_model, car?.car_year]
    .map(value => (value === null || value === undefined ? '' : String(value).trim()))
    .filter(Boolean)
    .join(' ');
  const plate = car?.number_plate?.trim() || '';
  const fallbackArea = cityFromAddress(ride.pickup_address || ride.drop_address);
  const locationText = city
    ? peerLive
      ? `${driverView ? 'Driver' : 'Customer'} live: ${city}`
      : `Pickup area: ${city}`
    : fallbackArea
      ? `Pickup area: ${fallbackArea}`
      : cityLoading
        ? 'Location: Locating…'
        : 'Location: Not provided';
  const showMutedLocation = !city && !fallbackArea;

  return (
    <>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <Pressable
            disabled={!avatarOk}
            onPress={() => setPreview({ uri: avatarUrl, title: displayName })}
            accessibilityRole="imagebutton"
            accessibilityLabel={`View ${displayName} profile photo`}
            style={styles.avatarWrap}
          >
            {avatarOk ? (
              <Image
                source={{ uri: avatarUrl }}
                style={styles.avatar}
                onError={() => setBrokenAvatar(avatarUrl)}
              />
            ) : (
              <Text style={styles.avatarInitials}>{initials(displayName)}</Text>
            )}
          </Pressable>

          <View style={styles.info}>
            <View style={styles.nameRow}>
              <Text numberOfLines={1} style={styles.name}>
                {displayName}
              </Text>
              <View style={styles.rolePill}>
                <View style={styles.roleDot} />
                <Text style={styles.rolePillText}>
                  {driverView ? 'DRIVER' : 'CUSTOMER'}
                </Text>
              </View>
            </View>

            <View style={styles.metaRow}>
              <Ionicons name="location-outline" size={13} color={colors.primary} />
              <Text
                numberOfLines={1}
                style={[styles.metaText, showMutedLocation && styles.muted]}
              >
                {locationText}
              </Text>
            </View>
          </View>

          {phone ? (
            <Pressable
              onPress={() => void openExternalUrl(telUrl(phone), 'Call')}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Call ${displayName}`}
              style={styles.callButton}
            >
              <Ionicons name="call" size={12} color={colors.onPrimary} />
              <Text style={styles.callButtonText}>Call</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setExpanded(value => !value)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Hide contact details' : 'Show contact details'}
            accessibilityState={{ expanded }}
            style={styles.expandButton}
          >
            <Ionicons
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors.textMuted}
            />
          </Pressable>
        </View>

        {expanded ? (
          <View style={styles.details}>
            <View style={styles.metaRow}>
              <Ionicons name="call-outline" size={13} color={colors.primary} />
              {phone ? (
                <>
                  <Text numberOfLines={1} style={styles.phoneText}>
                    {phone}
                  </Text>
                  <Pressable
                    onPress={() => void openExternalUrl(whatsappUrl(phone), 'WhatsApp')}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`WhatsApp ${displayName}`}
                    style={styles.waButton}
                  >
                    <Ionicons name="logo-whatsapp" size={13} color={colors.success} />
                  </Pressable>
                </>
              ) : (
                <Text style={[styles.metaText, styles.muted]}>
                  {contactUnlocked
                    ? 'Phone not provided'
                    : 'Phone / WhatsApp unlock after mutual accept'}
                </Text>
              )}
            </View>

            {otherIsDriver ? (
              <View style={styles.carRow}>
                <Pressable
                  disabled={!carPhotoOk}
                  onPress={() =>
                    setPreview({ uri: carPhotoUrl, title: `${displayName}'s car` })
                  }
                  accessibilityRole="imagebutton"
                  accessibilityLabel="View car photo"
                  style={styles.carThumbWrap}
                >
                  {carPhotoOk ? (
                    <Image
                      source={{ uri: carPhotoUrl }}
                      style={styles.carThumb}
                      onError={() => setBrokenCarPhoto(carPhotoUrl)}
                    />
                  ) : (
                    <Ionicons name="car-sport-outline" size={24} color={colors.textMuted} />
                  )}
                </Pressable>

                <View style={styles.carInfo}>
                  <Text numberOfLines={1} style={[styles.carTitle, !carTitle && styles.muted]}>
                    {carTitle || 'Vehicle details not provided'}
                  </Text>
                  <View style={styles.plateRow}>
                    <Text style={styles.plateLabel}>Plate</Text>
                    <Text numberOfLines={1} style={[styles.plate, !plate && styles.muted]}>
                      {plate || 'Not provided'}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      <ImagePreviewModal
        visible={Boolean(preview)}
        uri={preview?.uri ?? null}
        title={preview?.title}
        onClose={() => setPreview(null)}
      />
    </>
  );
});

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    card: {
      marginHorizontal: 12,
      marginTop: 8,
      marginBottom: 4,
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 13,
      paddingVertical: 10,
      gap: 7,
      shadowColor: c.shadow,
      shadowOpacity: 0.1,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 4,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    expandButton: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    details: {
      gap: 7,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    skeletonCard: {
      marginHorizontal: 12,
      marginTop: 8,
      marginBottom: 4,
      height: 66,
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 13,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    skeletonAvatar: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: c.primarySoft,
    },
    skeletonInfo: {
      flex: 1,
      gap: 6,
    },
    skeletonLine: {
      height: 11,
      width: '58%',
      borderRadius: 6,
      backgroundColor: c.primarySoft,
    },
    skeletonLineShort: {
      height: 9,
      width: '40%',
      borderRadius: 5,
      backgroundColor: c.surface,
    },
    skeletonPill: {
      width: 52,
      height: 24,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
    },
    rolePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: c.primarySoft,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    roleDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: c.accent,
    },
    rolePillText: {
      color: c.primary,
      fontSize: 9.5,
      fontWeight: '900',
      letterSpacing: 0.7,
    },
    topRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    avatarWrap: {
      width: 46,
      height: 46,
      borderRadius: 23,
      overflow: 'hidden',
      backgroundColor: c.primarySoft,
      borderWidth: 2,
      borderColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: c.accent,
      shadowOpacity: 0.45,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 0 },
      elevation: 3,
    },
    avatar: {
      width: 46,
      height: 46,
    },
    avatarInitials: {
      color: c.primary,
      fontSize: 17,
      fontWeight: '800',
    },
    info: {
      flex: 1,
      minWidth: 0,
    },
    name: {
      flexShrink: 1,
      color: c.text,
      fontSize: 15.5,
      fontWeight: '800',
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 2,
    },
    metaText: {
      flexShrink: 1,
      color: c.text,
      fontSize: 13,
    },
    phoneText: {
      color: c.text,
      fontSize: 13,
      fontWeight: '600',
    },
    muted: {
      color: c.textMuted,
      fontWeight: '400',
    },
    waButton: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    callButton: {
      marginLeft: 'auto',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 15,
      backgroundColor: c.primary,
      shadowColor: c.shadow,
      shadowOpacity: 0.3,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 3 },
      elevation: 2,
    },
    callButtonText: {
      color: c.onPrimary,
      fontSize: 12,
      fontWeight: '700',
    },
    carRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.surface,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    carThumbWrap: {
      width: 60,
      height: 40,
      borderRadius: 9,
      overflow: 'hidden',
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    carThumb: {
      width: 60,
      height: 40,
    },
    carInfo: {
      flex: 1,
      minWidth: 0,
    },
    carTitle: {
      color: c.text,
      fontSize: 13,
      fontWeight: '700',
    },
    plateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 2,
    },
    plateLabel: {
      color: c.textMuted,
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 0.6,
      textTransform: 'uppercase',
    },
    plate: {
      flexShrink: 1,
      color: c.primary,
      fontSize: 13,
      fontWeight: '800',
      letterSpacing: 0.4,
    },
  });
