import { Linking, Platform } from 'react-native';
import type { Coordinates } from './location';

/**
 * Open the device's default maps app with a free geo: intent, falling back to
 * the Google Maps universal search URL when no native handler is available.
 */
export async function openMapsNavigation(
  destination: Coordinates,
  label?: string | null,
): Promise<void> {
  const lat = destination.latitude.toFixed(6);
  const lng = destination.longitude.toFixed(6);
  const cleanLabel = (label || 'Destination').trim().slice(0, 80) || 'Destination';
  const geoUrl = `geo:${lat},${lng}?q=${lat},${lng}(${encodeURIComponent(cleanLabel)})`;
  const webUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

  if (Platform.OS === 'android') {
    try {
      await Linking.openURL(geoUrl);
      return;
    } catch {
      // No installed app handles geo:; fall back to the browser/Google Maps URL.
    }
  }
  await Linking.openURL(webUrl);
}
