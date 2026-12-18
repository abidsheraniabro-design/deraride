import { devLog } from './logger';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';

export type RealtimeChannelStatus =
  | 'IDLE'
  | 'AUTHENTICATING'
  | 'SUBSCRIBED'
  | 'CHANNEL_ERROR'
  | 'TIMED_OUT'
  | 'CLOSED';

/**
 * React Native / Expo Realtime auth timing fix.
 *
 * The access token lives in AsyncStorage, so a channel created and subscribed
 * before the token is restored joins WITHOUT an access_token: the Realtime
 * server accepts the join, RLS is never evaluated for that subscriber and all
 * `postgres_changes` events are silently dropped. Always await this helper
 * BEFORE creating a channel and calling `.subscribe()`.
 */
export async function ensureRealtimeAuth(label: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) devLog(`[realtime:${label}] getSession failed`, error.message);
    let session = data.session;
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (session?.expires_at && session.expires_at <= nowSeconds + 30) {
      const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError) devLog(`[realtime:${label}] refreshSession failed`, refreshError.message);
      if (refreshed.session) session = refreshed.session;
    }
    if (!session?.access_token) {
      devLog(`[realtime:${label}] no valid session; skipping Realtime subscribe`);
      return false;
    }
    await supabase.realtime.setAuth(session.access_token);
    devLog(
      `[realtime:${label}] realtime auth set for user ${session.user.id} (expires ${session.expires_at ?? 'unknown'})`,
    );
    return true;
  } catch (error) {
    devLog(
      `[realtime:${label}] auth setup failed`,
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}

/** Log every channel status transition (and optionally forward it to UI state). */
export function observeChannel(
  channel: RealtimeChannel,
  label: string,
  onStatus?: (status: RealtimeChannelStatus, err?: Error | null) => void,
) {
  channel.subscribe((status, err) => {
    if (err) {
      devLog(`[realtime:${label}] status=${status} error=${err.message || String(err)}`);
    } else {
      devLog(`[realtime:${label}] status=${status}`);
    }
    onStatus?.(status as RealtimeChannelStatus, err ?? null);
  });
}

/** Log every incoming Realtime payload so logcat shows whether events arrive. */
export function logRealtimePayload(label: string, payload: unknown) {
  const value = (payload ?? {}) as {
    eventType?: string;
    new?: unknown;
    old?: unknown;
    payload?: unknown;
  };
  let serialized = '';
  try {
    serialized = JSON.stringify({ new: value.new, old: value.old, payload: value.payload });
  } catch {
    serialized = String(payload);
  }
  devLog(
    `[realtime:${label}] eventType=${value.eventType ?? 'broadcast'} new=${serialized}`,
  );
}

export function rideChannel(rideId: string) {
  return supabase.channel(`ride:${rideId}`);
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
    .upsert(
      {
        driver_id: driverId,
        lat: coords.latitude,
        lng: coords.longitude,
        heading: coords.heading ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'driver_id' },
    );
  if (error) throw error;
}
