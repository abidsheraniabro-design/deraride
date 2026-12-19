import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Coordinates } from './location';
import { supabase } from './supabase';
import type { Ride } from '@/store/rideStore';

export type SavedPlace = {
  id: string;
  label: string;
  address: string;
  city: string;
  coords: Coordinates;
  updatedAt: string;
};

export type RepeatedPlace = {
  address: string;
  city: string;
  coords: Coordinates | null;
};

export type RepeatRideDraft = {
  rideId: string;
  pickup: RepeatedPlace;
  drop: RepeatedPlace;
};

export const SAVED_PLACES_KEY_PREFIX = 'saved_places_';
const REPEAT_RIDE_KEY_PREFIX = '@deraride/pending-repeat-ride/';

function isFiniteCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  );
}

function isValidSavedPlace(value: unknown): value is SavedPlace {
  if (!value || typeof value !== 'object') return false;
  const place = value as Partial<SavedPlace>;
  return (
    typeof place.id === 'string' &&
    typeof place.label === 'string' &&
    place.label.trim().length > 0 &&
    typeof place.address === 'string' &&
    place.address.trim().length > 0 &&
    typeof place.city === 'string' &&
    Boolean(place.coords) &&
    typeof place.coords?.latitude === 'number' &&
    typeof place.coords?.longitude === 'number' &&
    Number.isFinite(place.coords.latitude) &&
    Number.isFinite(place.coords.longitude)
  );
}

export async function loadSavedPlaces(userId: string): Promise<SavedPlace[]> {
  try {
    const raw = await AsyncStorage.getItem(`${SAVED_PLACES_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidSavedPlace).map(place => ({
      id: place.id,
      label: place.label,
      address: place.address,
      city: place.city || '',
      coords: {
        latitude: place.coords.latitude,
        longitude: place.coords.longitude,
      },
      updatedAt: place.updatedAt || '',
    }));
  } catch {
    return [];
  }
}

export async function saveSavedPlace(
  userId: string,
  input: {
    label: string;
    address: string;
    city?: string;
    coords: Coordinates;
  },
): Promise<SavedPlace[]> {
  const label = input.label.trim().slice(0, 24);
  const address = input.address.trim();
  if (!label) throw new Error('Enter a label for this place (for example Home or Work).');
  if (!address) throw new Error('This place has no address to save.');
  if (!isFiniteCoord(input.coords.latitude, input.coords.longitude)) {
    throw new Error('This place needs a map pin before it can be saved.');
  }
  const current = await loadSavedPlaces(userId);
  const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-') || `place-${Date.now()}`;
  const nextPlace: SavedPlace = {
    id,
    label,
    address,
    city: (input.city || '').trim(),
    coords: {
      latitude: input.coords.latitude,
      longitude: input.coords.longitude,
    },
    updatedAt: new Date().toISOString(),
  };
  const existingIndex = current.findIndex(
    place => place.label.toLowerCase() === label.toLowerCase(),
  );
  const next = [...current];
  if (existingIndex >= 0) next[existingIndex] = nextPlace;
  else next.push(nextPlace);
  const order = (place: SavedPlace) => {
    const key = place.label.toLowerCase();
    return key === 'home' ? 0 : key === 'work' ? 1 : 2;
  };
  next.sort((a, b) => order(a) - order(b));
  await AsyncStorage.setItem(`${SAVED_PLACES_KEY_PREFIX}${userId}`, JSON.stringify(next));
  return next;
}

export async function deleteSavedPlace(userId: string, id: string): Promise<SavedPlace[]> {
  const current = await loadSavedPlaces(userId);
  const next = current.filter(place => place.id !== id);
  await AsyncStorage.setItem(`${SAVED_PLACES_KEY_PREFIX}${userId}`, JSON.stringify(next));
  return next;
}

export function rideToRepeatDraft(ride: Ride): RepeatRideDraft {
  const hasPickupCoords = isFiniteCoord(ride.pickup_lat, ride.pickup_lng);
  const hasDropCoords = isFiniteCoord(ride.drop_lat, ride.drop_lng);
  return {
    rideId: ride.id,
    pickup: {
      address: (ride.pickup_address || '').trim(),
      city: (ride.pickup_city || '').trim(),
      coords: hasPickupCoords
        ? { latitude: ride.pickup_lat, longitude: ride.pickup_lng }
        : null,
    },
    drop: {
      address: (ride.drop_address || '').trim(),
      city: (ride.drop_city || '').trim(),
      coords:
        hasDropCoords && ride.drop_lat !== null && ride.drop_lng !== null
          ? { latitude: ride.drop_lat, longitude: ride.drop_lng }
          : null,
    },
  };
}

/** Most recent completed or cancelled ride for this customer, newest first. */
export async function fetchLastCustomerRide(userId: string): Promise<Ride | null> {
  const { data, error } = await supabase
    .from('rides')
    .select('*')
    .eq('customer_id', userId)
    .in('status', ['completed', 'cancelled'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as Ride | null) || null;
}

export async function storeRepeatRide(userId: string, ride: Ride): Promise<void> {
  const draft = rideToRepeatDraft(ride);
  await AsyncStorage.setItem(`${REPEAT_RIDE_KEY_PREFIX}${userId}`, JSON.stringify(draft));
}

export async function consumeRepeatRide(userId: string): Promise<RepeatRideDraft | null> {
  const key = `${REPEAT_RIDE_KEY_PREFIX}${userId}`;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    await AsyncStorage.removeItem(key);
    const parsed = JSON.parse(raw) as Partial<RepeatRideDraft> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.pickup || !parsed.drop) return null;
    const normalizePlace = (value: unknown): RepeatedPlace | null => {
      if (!value || typeof value !== 'object') return null;
      const place = value as Partial<RepeatedPlace>;
      if (typeof place.address !== 'string') return null;
      const coords =
        place.coords &&
        isFiniteCoord(place.coords.latitude, place.coords.longitude)
          ? {
              latitude: place.coords.latitude,
              longitude: place.coords.longitude,
            }
          : null;
      return {
        address: place.address.trim(),
        city: typeof place.city === 'string' ? place.city.trim() : '',
        coords,
      };
    };
    const pickup = normalizePlace(parsed.pickup);
    const drop = normalizePlace(parsed.drop);
    if (!pickup || !drop) return null;
    return {
      rideId: typeof parsed.rideId === 'string' ? parsed.rideId : '',
      pickup,
      drop,
    };
  } catch {
    return null;
  }
}
