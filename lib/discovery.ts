import AsyncStorage from '@react-native-async-storage/async-storage';
import { CITY_PRESETS } from './cities';
import { haversineKm, type Coordinates } from './location';

export const DRIVER_STALE_MS = 2 * 60 * 1000;
export const DISCOVERY_RADIUS_KM = 30;
export const DISCOVERY_REFRESH_MS = 15000;
export const CUSTOMER_PRESENCE_TTL_MS = 12 * 60 * 1000;
export const CUSTOMER_PRESENCE_HEARTBEAT_MS = 5 * 60 * 1000;
export const SKIP_STORAGE_PREFIX = '@deraride/skipped-rides/';
export const SKIP_SNOOZE_MS = 3 * 60 * 1000;
export const MAX_STORED_SNOOZES = 100;

export const DEFAULT_MAP_CENTER: Coordinates = { latitude: 28.5466, longitude: 68.2231 };

export type NearbyDriver = {
  id: string;
  name: string;
  avatarUrl: string | null;
  carModel: string;
  carColor: string;
  carPhotoUrl: string;
  plate: string;
  rating: number;
  latitude: number;
  longitude: number;
  distanceKm: number;
  area: string;
  updatedAt: string;
};

export type DemandPin = {
  id: string;
  areaLabel: string;
  city: string | null;
  latitude: number;
  longitude: number;
  distanceKm: number;
  updatedAt: string;
  expiresAt: string;
};

export type MapMarkerKind = 'driver' | 'demand' | 'pickup' | 'customer';

export type MapMarker = {
  id: string;
  latitude: number;
  longitude: number;
  kind: MapMarkerKind;
  label?: string;
};

export function nearestCityName(latitude: number, longitude: number): string {
  let best = CITY_PRESETS[0];
  let bestKm = Number.POSITIVE_INFINITY;
  for (const city of CITY_PRESETS) {
    const km = haversineKm(
      { latitude, longitude },
      { latitude: city.latitude, longitude: city.longitude },
    );
    if (km < bestKm) {
      best = city;
      bestKm = km;
    }
  }
  return bestKm <= 45 ? best.name : 'Nearby area';
}

export function formatDistanceKm(km: number): string {
  if (!Number.isFinite(km)) return '';
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

export function formatRelativeTime(iso: string): string {
  const value = new Date(iso).getTime();
  if (!Number.isFinite(value)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - value) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} h ago`;
}

/** Rounds coordinates to ~1.1 km (2 decimal places) for opt-in demand pins. */
export function roundApprox(coords: Coordinates): Coordinates {
  return {
    latitude: Math.round(coords.latitude * 100) / 100,
    longitude: Math.round(coords.longitude * 100) / 100,
  };
}

export function isWithinRadius(
  origin: Coordinates,
  point: Coordinates,
  radiusKm = DISCOVERY_RADIUS_KM,
) {
  return haversineKm(origin, point) <= radiusKm;
}

type StoredSnooze = { id: string; until: number };

export async function loadSkippedRides(userId: string): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const raw = await AsyncStorage.getItem(`${SKIP_STORAGE_PREFIX}${userId}`);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    const entries = Array.isArray(parsed) ? parsed : [];
    const now = Date.now();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const { id, until } = entry as Partial<StoredSnooze>;
      if (typeof id === 'string' && typeof until === 'number' && until > now) {
        map.set(id, until);
      }
    }
  } catch {
    // Unreadable snooze state: start with no skipped requests.
  }
  return map;
}

export async function saveSkippedRides(userId: string, snoozes: Map<string, number>) {
  try {
    const now = Date.now();
    const list: StoredSnooze[] = Array.from(snoozes.entries())
      .filter(([, until]) => until > now)
      .slice(-MAX_STORED_SNOOZES)
      .map(([id, until]) => ({ id, until }));
    await AsyncStorage.setItem(`${SKIP_STORAGE_PREFIX}${userId}`, JSON.stringify(list));
  } catch {
    // Snoozes are a convenience; losing them must never break discovery.
  }
}
