import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Coordinates } from './location';
const base = process.env.EXPO_PUBLIC_NOMINATIM_URL || 'https://nominatim.openstreetmap.org';
const headers = { 'User-Agent': 'DeraRide/1.0 (open-source ride-hailing client)' };
const cache = new Map<string, { display_name: string; lat: string; lon: string }>();
const searchResult = { display_name: '', lat: '', lon: '', city: '' };
type SearchPlace = typeof searchResult;
const searchCache = new Map<string, SearchPlace[]>();
const cityCache = new Map<string, string>();
let requestQueue = Promise.resolve();
let lastRequestAt = 0;
function nominatimFetch(url: string) { const request = requestQueue.then(async () => { const wait = Math.max(0, 1100 - (Date.now() - lastRequestAt)); if (wait) await new Promise(resolve => setTimeout(resolve, wait)); lastRequestAt = Date.now(); return fetch(url, { headers }); }); requestQueue = request.then(() => undefined, () => undefined); return request; }
export async function reverseGeocode(coords: Coordinates) { const key = `${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)}`; const hit = cache.get(key); if (hit) return hit.display_name; const res = await nominatimFetch(`${base}/reverse?format=jsonv2&lat=${coords.latitude}&lon=${coords.longitude}`); if (!res.ok) throw new Error('Address lookup failed.'); const data = await res.json(); cache.set(key, data); return data.display_name as string; }
export async function searchPlaces(query: string): Promise<SearchPlace[]> { const normalized = query.trim().toLowerCase(); if (normalized.length < 3) return []; const cached = searchCache.get(normalized); if (cached) return cached; const res = await nominatimFetch(`${base}/search?format=jsonv2&limit=5&addressdetails=1&q=${encodeURIComponent(normalized)}`); if (!res.ok) throw new Error('Address search failed.'); const raw = (await res.json()) as Array<{ display_name: string; lat: string; lon: string; address?: Record<string, string | undefined> }>; const data: SearchPlace[] = raw.map(item => ({ display_name: item.display_name, lat: item.lat, lon: item.lon, city: pickCityName(item.address, item.display_name) })); searchCache.set(normalized, data); return data; }

// ---------------------------------------------------------------------------
// City lookup for the ride chat contact header
// ---------------------------------------------------------------------------

const CITY_CACHE_PREFIX = '@deraride/city/';
const CITY_TTL_MS = 24 * 60 * 60 * 1000;
const CITY_REFRESH_KM = 3;
const CITY_FIELDS = [
  'city',
  'town',
  'village',
  'municipality',
  'hamlet',
  'city_district',
  'county',
  'state_district',
  'state',
];

type CityCacheEntry = { city: string; latitude: number; longitude: number; cachedAt: number };
type ReverseResponse = { display_name?: string; address?: Record<string, string | undefined> };

function distanceKm(a: Coordinates, b: Coordinates) {
  const r = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.latitude * Math.PI) / 180) *
      Math.cos((b.latitude * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(x));
}

function pickCityName(address?: Record<string, string | undefined>, displayName?: string) {
  if (address) {
    for (const field of CITY_FIELDS) {
      const value = address[field]?.trim();
      if (value) return value;
    }
  }
  // "Dera Murad Jamali, Nasirabad District, Balochistan, Pakistan" -> first segment.
  const parts = (displayName || '')
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);
  return parts[0] || '';
}

/** First segment of a saved pickup/drop address, used when geocoding is unavailable. */
export function cityFromAddress(address?: string | null) {
  const first = (address || '').split(',')[0]?.trim();
  return first || '';
}

const detailsCache = new Map<string, { displayName: string; city: string }>();

/** Reverse-geocode one coordinate into a full display name plus city/town. */
export async function reverseGeocodeDetails(
  coords: Coordinates,
): Promise<{ displayName: string; city: string }> {
  const key = `${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)}`;
  const hit = detailsCache.get(key);
  if (hit) return hit;
  const res = await nominatimFetch(
    `${base}/reverse?format=jsonv2&addressdetails=1&lat=${coords.latitude}&lon=${coords.longitude}`,
  );
  if (!res.ok) throw new Error('Address lookup failed.');
  const data = (await res.json()) as ReverseResponse;
  const result = {
    displayName: data.display_name || '',
    city: pickCityName(data.address, data.display_name),
  };
  if (result.displayName || result.city) detailsCache.set(key, result);
  return result;
}

/** Reverse-geocode a coordinate into a city/town name (Nominatim, rate-limited, cached). */
export async function reverseGeocodeCity(coords: Coordinates): Promise<string> {
  const key = `${coords.latitude.toFixed(3)},${coords.longitude.toFixed(3)}`;
  const hit = cityCache.get(key);
  if (hit) return hit;
  const { city } = await reverseGeocodeDetails(coords);
  if (city) cityCache.set(key, city);
  return city;
}

/**
 * Resolve the city for a coordinate, cached in AsyncStorage for 24 hours under
 * `cacheKey` (e.g. "rideId:otherUserId"). A cached city is looked up again
 * early when the coordinate moved more than 3 km away.
 */
export async function getCachedCity(cacheKey: string, coords: Coordinates): Promise<string> {
  const storageKey = `${CITY_CACHE_PREFIX}${cacheKey}`;
  let cached: CityCacheEntry | null = null;
  try {
    const raw = await AsyncStorage.getItem(storageKey);
    if (raw) cached = JSON.parse(raw) as CityCacheEntry;
  } catch {
    cached = null;
  }
  if (cached?.city && Number.isFinite(cached.latitude) && Number.isFinite(cached.longitude)) {
    const fresh = Date.now() - cached.cachedAt < CITY_TTL_MS;
    const moved = distanceKm(
      { latitude: cached.latitude, longitude: cached.longitude },
      coords,
    ) > CITY_REFRESH_KM;
    if (fresh && !moved) return cached.city;
  }
  const city = await reverseGeocodeCity(coords);
  if (city) {
    const entry: CityCacheEntry = {
      city,
      latitude: coords.latitude,
      longitude: coords.longitude,
      cachedAt: Date.now(),
    };
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(entry));
    } catch {
      // Cache write failures are harmless; the next lookup simply refetches.
    }
  }
  return city;
}
