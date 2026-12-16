import type { Coordinates } from './location';

export type CityPreset = {
  name: string;
  latitude: number;
  longitude: number;
};

/**
 * Preset city centres for quick pickup/drop selection (approximate town
 * centres, used for routing estimates and map pins). Customers can still pick
 * any other place with the search box, map tap, or "Other" custom text.
 */
export const CITY_PRESETS: CityPreset[] = [
  { name: 'Quetta', latitude: 30.1798, longitude: 66.975 },
  { name: 'Dera Murad Jamali', latitude: 28.5466, longitude: 68.2231 },
  { name: 'Sibi', latitude: 29.543, longitude: 67.8773 },
  { name: 'Sukkur', latitude: 27.7052, longitude: 68.8574 },
  { name: 'Notal', latitude: 28.43, longitude: 68.17 },
  { name: 'Jacobabad', latitude: 28.2769, longitude: 68.4514 },
  { name: 'Jhatpat', latitude: 28.3747, longitude: 68.3519 },
  { name: 'Gandawah', latitude: 28.1333, longitude: 67.4333 },
];

export function findCityPreset(name: string | null | undefined): CityPreset | undefined {
  const wanted = (name || '').trim().toLowerCase();
  if (!wanted) return undefined;
  return CITY_PRESETS.find(city => city.name.toLowerCase() === wanted);
}

export function presetCoords(city: CityPreset): Coordinates {
  return { latitude: city.latitude, longitude: city.longitude };
}
