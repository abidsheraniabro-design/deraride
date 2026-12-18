import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { notifyRideCancelled, subscribeRideCancelled } from '@/lib/rideSession';
import { supabase } from '@/lib/supabase';
import type { Ride } from '@/store/rideStore';

const DRIVER_ACTIVE_STATUSES = ['accepted', 'arrived', 'in_progress'];

/**
 * Tracks the ride currently assigned to this driver. Updates arrive from
 * Realtime and a polling fallback so the online bubble/panel clears as soon as
 * the ride completes or the customer cancels.
 */
export function useDriverActiveRide(userId?: string) {
  const [ride, setRide] = useState<Ride | null>(null);

  const load = useCallback(async () => {
    if (!userId) {
      setRide(null);
      return;
    }
    const { data, error } = await supabase
      .from('rides')
      .select('*')
      .eq('driver_id', userId)
      .in('status', DRIVER_ACTIVE_STATUSES)
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) {
      devLog('[driver-active-ride] load failed', error.message);
      return;
    }
    const rows = (data || []) as Ride[];
    setRide(rows[0] ?? null);
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setRide(null);
      return;
    }
    let active = true;
    let channel: RealtimeChannel | null = null;
    const label = `driver-active-ride:${userId}`;
    void load();

    void (async () => {
      // Auth token must be set before subscribe or postgres_changes is dropped.
      const authed = await ensureRealtimeAuth(label);
      if (!active || !authed) return;
      const next = supabase
        .channel(`driver-active-ride-${userId}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'rides', filter: `driver_id=eq.${userId}` },
          payload => {
            if (!active) return;
            logRealtimePayload(label, payload);
            const row = payload.new as Ride;
            if (DRIVER_ACTIVE_STATUSES.includes(row.status)) {
              setRide(row);
            } else {
              setRide(prev => (prev && prev.id === row.id ? null : prev));
            }
          },
        );
      channel = next;
      observeChannel(next, label);
    })();

    const poll = setInterval(() => {
      if (active) void load();
    }, 5000);

    return () => {
      active = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  // Driver ride screen or dashboard cancellation clears the active ride on
  // every mounted driver surface immediately.
  useEffect(
    () =>
      subscribeRideCancelled(cancelledId => {
        setRide(previous => (!previous || previous.id === cancelledId ? null : previous));
        if (userId) void load();
      }),
    [load, userId],
  );

  return { ride, setRide, refresh: load, markCancelled: notifyRideCancelled };
}
