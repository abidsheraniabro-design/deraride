import { supabase } from './supabase';

export function rideChannel(rideId: string) {
  return supabase.channel(`ride:${rideId}`);
}

export type RideLocationEvent = 'location' | 'customer_location';

export async function createRideLocationBroadcaster(
  rideId: string,
  event: RideLocationEvent = 'location',
) {
  const channel = rideChannel(rideId);
  await new Promise<void>((resolve, reject) => {
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') resolve();
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        reject(new Error('Realtime location channel could not connect.'));
      }
    });
  });
  return {
    send: async (payload: { lat: number; lng: number; heading?: number | null }) => {
      await channel.send({
        type: 'broadcast',
        event,
        payload: { ...payload, ts: Date.now() },
      });
    },
    close: () => {
      void supabase.removeChannel(channel);
    },
  };
}

export async function setDriverLive(
  driverId: string,
  coords: { latitude: number; longitude: number; heading?: number | null },
  online: boolean,
) {
  if (!online) {
    await supabase.from('drivers_live').delete().eq('driver_id', driverId);
    return;
  }
  const { error } = await supabase
    .from('drivers_live')
    .upsert({
      driver_id: driverId,
      lat: coords.latitude,
      lng: coords.longitude,
      heading: coords.heading,
      updated_at: new Date().toISOString(),
    });
  if (error) throw error;
}
