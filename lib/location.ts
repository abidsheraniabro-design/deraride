import * as Location from 'expo-location';

export type Coordinates = { latitude: number; longitude: number; heading?: number | null };
export async function getCurrentLocation(): Promise<Coordinates> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') throw new Error('Location permission is required to book and track rides. Enable it in Settings.');
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { latitude: position.coords.latitude, longitude: position.coords.longitude, heading: position.coords.heading };
}
export async function watchLocation(onUpdate: (location: Coordinates) => void) {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') throw new Error('Location permission is required to go online.');
  return Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, timeInterval: 5000, distanceInterval: 10 }, p => onUpdate({ latitude: p.coords.latitude, longitude: p.coords.longitude, heading: p.coords.heading }));
}
export function haversineKm(a: Coordinates, b: Coordinates) { const r = 6371; const dLat = (b.latitude-a.latitude)*Math.PI/180; const dLon = (b.longitude-a.longitude)*Math.PI/180; const x = Math.sin(dLat/2)**2 + Math.cos(a.latitude*Math.PI/180)*Math.cos(b.latitude*Math.PI/180)*Math.sin(dLon/2)**2; return 2*r*Math.asin(Math.sqrt(x)); }
