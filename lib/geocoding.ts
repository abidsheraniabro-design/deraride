import type { Coordinates } from './location';
const base = process.env.EXPO_PUBLIC_NOMINATIM_URL || 'https://nominatim.openstreetmap.org';
const headers = { 'User-Agent': 'DeraRide/1.0 (open-source ride-hailing client)' };
const cache = new Map<string, { display_name: string; lat: string; lon: string }>();
const searchCache = new Map<string, Array<{ display_name: string; lat: string; lon: string }>>();
let requestQueue = Promise.resolve();
let lastRequestAt = 0;
function nominatimFetch(url: string) { const request = requestQueue.then(async () => { const wait = Math.max(0, 1100 - (Date.now() - lastRequestAt)); if (wait) await new Promise(resolve => setTimeout(resolve, wait)); lastRequestAt = Date.now(); return fetch(url, { headers }); }); requestQueue = request.then(() => undefined, () => undefined); return request; }
export async function reverseGeocode(coords: Coordinates) { const key = `${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)}`; const hit = cache.get(key); if (hit) return hit.display_name; const res = await nominatimFetch(`${base}/reverse?format=jsonv2&lat=${coords.latitude}&lon=${coords.longitude}`); if (!res.ok) throw new Error('Address lookup failed.'); const data = await res.json(); cache.set(key, data); return data.display_name as string; }
export async function searchPlaces(query: string) { const normalized = query.trim().toLowerCase(); if (normalized.length < 3) return []; const cached = searchCache.get(normalized); if (cached) return cached; const res = await nominatimFetch(`${base}/search?format=jsonv2&limit=5&addressdetails=1&q=${encodeURIComponent(normalized)}`); if (!res.ok) throw new Error('Address search failed.'); const data = (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>; searchCache.set(normalized, data); return data; }
