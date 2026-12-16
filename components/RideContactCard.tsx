import { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { cityFromAddress, getCachedCity } from '@/lib/geocoding';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';
import { ImagePreviewModal } from './ImagePreviewModal';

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

type LiveRow = { lat: number; lng: number; updated_at: string | null };
type Coords = { latitude: number; longitude: number };

const ACTIVE_STATUSES = ['accepted', 'arrived', 'in_progress'];
// A driver's live row older than this is ignored and the pickup point is used.
const LIVE_STALE_MS = 10 * 60 * 1000;

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '';
  return `${first}${last}`.toUpperCase() || '?';
}

function dialNumber(phone: string) {
  return phone.replace(/[^\d+]/g, '');
}

/**
 * wa.me needs an international number. Dera Ride is Pakistan-only (PKR fares),
 * so local numbers starting with 0 (e.g. 0300…) are converted to 92300….
 */
function whatsappNumber(phone: string) {
  let digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = `92${digits.slice(1)}`;
  else if (digits.startsWith('3') && digits.length === 10) digits = `92${digits}`;
  return digits;
}

async function openUrl(url: string, label: string) {
  try {
    await Linking.openURL(url);
  } catch (error) {
    console.log(`[ride-contact] ${label} failed`, error);
  }
}

/**
 * Compact contact header shown above ride chat messages while a ride is active
 * (accepted / arrived / in_progress). Shows the OTHER participant's avatar,
 * name, phone (call + WhatsApp), approximate city and, when the other party is
 * the driver, the car photo, model/colour and number plate.
 */
export function RideContactCard({ rideId }: { rideId: string }) {
  const user = useAuthStore(s => s.session?.user);
  const [ride, setRide] = useState<RideRow | null>(null);
  const [profile, setProfile] = useState<OtherProfile | null>(null);
  const [profileDone, setProfileDone] = useState(false);
  const [car, setCar] = useState<OtherCar | null>(null);
  const [live, setLive] = useState<{ ready: boolean; coords: Coords | null }>({
    ready: false,
    coords: null,
  });
  const [city, setCity] = useState('');
  const [cityLoading, setCityLoading] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState('');
  const [brokenCarPhoto, setBrokenCarPhoto] = useState('');
  const [preview, setPreview] = useState<{ uri: string; title: string } | null>(null);

  // ---- Ride row (status + participants) with realtime status updates ----
  useEffect(() => {
    if (!rideId || !user) return;
    let active = true;

    void supabase
      .from('rides')
      .select(
        'id,status,customer_id,driver_id,pickup_lat,pickup_lng,pickup_address,drop_lat,drop_lng,drop_address',
      )
      .eq('id', rideId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.log('[ride-contact] ride load failed', error.message);
          return;
        }
        setRide((data as RideRow | null) ?? null);
      });

    const channel = supabase
      .channel(`ride-contact-ride-${rideId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${rideId}` },
        payload => {
          if (!active) return;
          const next = payload.new as Partial<RideRow>;
          setRide(prev => (prev ? { ...prev, ...next } : (next as RideRow)));
        },
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [rideId, user]);

  const otherId =
    ride && user ? (ride.customer_id === user.id ? ride.driver_id : ride.customer_id) : null;
  const otherIsDriver = Boolean(ride && user && ride.customer_id === user.id && ride.driver_id);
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
      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('id,full_name,phone,avatar_url,role')
        .eq('id', otherId)
        .maybeSingle();
      if (!mounted) return;
      if (profileError) console.log('[ride-contact] profile load failed', profileError.message);
      setProfile((profileData as OtherProfile | null) ?? null);

      if (otherIsDriver) {
        const { data: carData, error: carError } = await supabase
          .from('driver_profiles')
          .select('car_model,car_color,car_year,number_plate,car_photo_url')
          .eq('user_id', otherId)
          .maybeSingle();
        if (!mounted) return;
        if (carError) console.log('[ride-contact] driver profile load failed', carError.message);
        setCar((carData as OtherCar | null) ?? null);
      }
      if (mounted) setProfileDone(true);
    })();

    return () => {
      mounted = false;
    };
  }, [otherId, active, otherIsDriver]);

  // ---- Driver live location (fallback: pickup point) ----
  useEffect(() => {
    if (!active || !otherIsDriver || !otherId) {
      setLive({ ready: false, coords: null });
      return;
    }
    let mounted = true;
    setLive({ ready: false, coords: null });

    const apply = (row: Partial<LiveRow> | null | undefined) => {
      if (!mounted || !row) return;
      const lat = Number(row.lat);
      const lng = Number(row.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      if (lat === 0 && lng === 0) return;
      if (row.updated_at) {
        const at = new Date(row.updated_at).getTime();
        if (Number.isFinite(at) && Date.now() - at > LIVE_STALE_MS) return;
      }
      setLive(prev => {
        const same =
          prev.coords &&
          prev.coords.latitude === lat &&
          prev.coords.longitude === lng;
        if (same && prev.ready) return prev;
        return { ready: true, coords: { latitude: lat, longitude: lng } };
      });
    };

    void supabase
      .from('drivers_live')
      .select('lat,lng,updated_at')
      .eq('driver_id', otherId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error) console.log('[ride-contact] live location load failed', error.message);
        if (data) apply(data as Partial<LiveRow>);
        setLive(prev => ({ ready: true, coords: prev.coords }));
      });

    const channel = supabase
      .channel(`ride-contact-live-${otherId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'drivers_live', filter: `driver_id=eq.${otherId}` },
        payload => {
          if (payload.eventType === 'DELETE') {
            if (mounted) setLive({ ready: true, coords: null });
            return;
          }
          apply(payload.new as Partial<LiveRow>);
        },
      )
      .subscribe();

    return () => {
      mounted = false;
      void supabase.removeChannel(channel);
    };
  }, [active, otherIsDriver, otherId]);

  // Where the other party is: driver live position, or the customer's pickup.
  const targetCoords = useMemo<Coords | null>(() => {
    if (!ride || !active) return null;
    let source: Coords | null = null;
    if (otherIsDriver) {
      if (!live.ready) return null; // wait for the first live lookup before geocoding
      source = live.coords ?? { latitude: ride.pickup_lat, longitude: ride.pickup_lng };
    } else {
      source = { latitude: ride.pickup_lat, longitude: ride.pickup_lng };
    }
    // ~100 m precision: avoids refetching for tiny GPS jitter.
    return {
      latitude: Number(source.latitude.toFixed(3)),
      longitude: Number(source.longitude.toFixed(3)),
    };
  }, [ride, active, otherIsDriver, live]);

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
        console.log('[ride-contact] city lookup failed', error);
      })
      .finally(() => {
        if (mounted) setCityLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [active, otherId, rideId, targetCoords]);

  if (!ride || !active || !otherId || !profileDone) return null;

  const driverView = otherIsDriver;
  const displayName =
    profile?.full_name?.trim() || (driverView ? 'Driver' : 'Customer');
  const phone = profile?.phone?.trim() || '';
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
    ? `Location: ${city}`
    : fallbackArea
      ? `Pickup area: ${fallbackArea}`
      : cityLoading
        ? 'Location: Locating…'
        : 'Location: Not provided';
  const showMutedLocation = !city && !fallbackArea;

  return (
    <>
      <View style={styles.card}>
        <View style={styles.topRow}>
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
            <Text numberOfLines={1} style={styles.name}>
              {displayName}
            </Text>

            <View style={styles.metaRow}>
              <Ionicons name="call-outline" size={13} color="#1f8a70" />
              {phone ? (
                <>
                  <Pressable
                    onPress={() => void openUrl(`tel:${dialNumber(phone)}`, 'Call')}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${displayName} at ${phone}`}
                  >
                    <Text numberOfLines={1} style={styles.phoneText}>
                      {phone}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void openUrl(`https://wa.me/${whatsappNumber(phone)}`, 'WhatsApp')}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`WhatsApp ${displayName}`}
                    style={styles.waButton}
                  >
                    <Ionicons name="logo-whatsapp" size={13} color="#15803d" />
                  </Pressable>
                  <Pressable
                    onPress={() => void openUrl(`tel:${dialNumber(phone)}`, 'Call')}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${displayName}`}
                    style={styles.callButton}
                  >
                    <Ionicons name="call" size={12} color="#ffffff" />
                    <Text style={styles.callButtonText}>Call</Text>
                  </Pressable>
                </>
              ) : (
                <Text style={[styles.metaText, styles.muted]}>Not provided</Text>
              )}
            </View>

            <View style={styles.metaRow}>
              <Ionicons name="location-outline" size={13} color="#1f8a70" />
              <Text
                numberOfLines={1}
                style={[styles.metaText, showMutedLocation && styles.muted]}
              >
                {locationText}
              </Text>
            </View>
          </View>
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
                <Ionicons name="car-sport-outline" size={24} color="#94a3b8" />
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

      <ImagePreviewModal
        visible={Boolean(preview)}
        uri={preview?.uri ?? null}
        title={preview?.title}
        onClose={() => setPreview(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#ffffff',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#d1d5db',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatarWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#e2f2ee',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 44,
    height: 44,
  },
  avatarInitials: {
    color: '#1f8a70',
    fontSize: 17,
    fontWeight: '800',
  },
  info: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    color: '#0f172a',
    fontSize: 15,
    fontWeight: '700',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  metaText: {
    flexShrink: 1,
    color: '#334155',
    fontSize: 13,
  },
  phoneText: {
    color: '#0f172a',
    fontSize: 13,
    fontWeight: '600',
  },
  muted: {
    color: '#94a3b8',
    fontWeight: '400',
  },
  waButton: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#dcfce7',
  },
  callButton: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: '#1f8a70',
  },
  callButtonText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  carRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#e2e8f0',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  carThumbWrap: {
    width: 60,
    height: 40,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: '#e2e8f0',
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
    color: '#0f172a',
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
    color: '#64748b',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  plate: {
    flexShrink: 1,
    color: '#1f8a70',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
});
