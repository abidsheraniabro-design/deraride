import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import {
  notifyRideCancelled,
  subscribeRideCancelled,
  subscribeRideRefresh,
} from '@/lib/rideSession';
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
    try {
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
      const next = rows[0] ?? null;
      setRide(previous =>
        previous === next || (previous && next && JSON.stringify(previous) === JSON.stringify(next))
          ? previous
          : next,
      );
    } catch (error) {
      devLog(
        '[driver-active-ride] load failed',
        error instanceof Error ? error.message : String(error),
      );
    }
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
      try {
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
                setRide(prev =>
                  prev && prev.id === row.id && JSON.stringify(prev) === JSON.stringify(row)
                    ? prev
                    : row,
                );
              } else {
                setRide(prev => (prev && prev.id === row.id ? null : prev));
              }
            },
          );
        if (!active) {
          void supabase.removeChannel(next);
          return;
        }
        channel = next;
        observeChannel(next, label);
      } catch (error) {
        devLog(
          '[driver-active-ride] realtime subscribe failed',
          error instanceof Error ? error.message : String(error),
        );
      }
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

  useEffect(() => subscribeRideRefresh(() => void load()), [load]);

  return { ride, setRide, refresh: load, markCancelled: notifyRideCancelled };
}
