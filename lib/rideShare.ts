import { supabase } from './supabase';
import type { Ride } from '@/store/rideStore';

export type RideDriverSummary = {
  name: string;
  car: string;
  plate: string;
};

export const EMPTY_DRIVER_SUMMARY: RideDriverSummary = { name: '', car: '', plate: '' };

/** Load the assigned driver's name and car details for sharing/SOS messages. */
export async function fetchRideDriverSummary(
  driverId?: string | null,
): Promise<RideDriverSummary> {
  if (!driverId) return EMPTY_DRIVER_SUMMARY;
  const [{ data: profile }, { data: car }] = await Promise.all([
    supabase.from('profiles').select('full_name').eq('id', driverId).maybeSingle(),
    supabase
      .from('driver_profiles')
      .select('car_model,car_color,car_year,number_plate')
      .eq('user_id', driverId)
      .maybeSingle(),
  ]);
  const model = [car?.car_color, car?.car_model, car?.car_year]
    .map(value => (value === null || value === undefined ? '' : String(value).trim()))
    .filter(Boolean)
    .join(' ');
  return {
    name: profile?.full_name?.trim() || '',
    car: model,
    plate: car?.number_plate?.trim() || '',
  };
}

function shortPlace(city: string | null | undefined, address: string | null | undefined) {
  const cleanAddress = (address || '').trim();
  const first = cleanAddress.split(',')[0]?.trim() || '';
  const area = first && !/^lat\s*[-+]?\d/i.test(first) ? first : cleanAddress;
  const cleanCity = (city || '').trim();
  const label =
    cleanCity && area && area.toLowerCase() !== cleanCity.toLowerCase()
      ? `${cleanCity}, ${area}`
      : cleanCity || area;
  return label.slice(0, 100) || 'Not provided';
}

export function buildRideShareMessage(
  ride: Pick<
    Ride,
    'pickup_city' | 'pickup_address' | 'drop_city' | 'drop_address'
  >,
  driver: RideDriverSummary,
  statusLabel: string,
) {
  const pickup = shortPlace(ride.pickup_city, ride.pickup_address);
  const drop = shortPlace(ride.drop_city, ride.drop_address);
  const driverName = driver.name || 'Assigned driver';
  const carBits = [driver.car, driver.plate].filter(Boolean).join(' ');
  const driverPart = carBits ? `${driverName} (${carBits})` : driverName;
  const status = (statusLabel || 'Active').trim();
  return `I'm on Dera Ride - Pickup: ${pickup}, Drop: ${drop}, Driver: ${driverPart}, Status: ${status}. Track: Dera Ride app. Emergency/SOS: call 15 or open SOS in Dera Ride.`;
}
