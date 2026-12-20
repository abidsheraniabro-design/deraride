import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { ACTIVE_RIDE_STATUSES, cancelRide } from '@/lib/rideActions';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import {
  forgetRideCancelled,
  isRideRecentlyCancelled,
  notifyRideCancelled,
  notifyRideRefresh,
  subscribeRideCancelled,
  subscribeRideRefresh,
} from '@/lib/rideSession';
import { supabase } from '@/lib/supabase';
import type { Ride } from '@/store/rideStore';

export type ActiveRideDriverInfo = {
  name: string;
  car: string;
  plate: string;
};

function sameRide(a: Ride | null, b: Ride | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Tracks the customer's one active/pending ride (`pending`, `accepted`,
 * `arrived`, `in_progress`) via Realtime plus a polling fallback. Also loads
 * the assigned driver's name and car details for the floating home card.
 */
export function useCustomerActiveRide(userId?: string) {
  const [ride, setRide] = useState<Ride | null>(null);
  const [driver, setDriver] = useState<ActiveRideDriverInfo | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const mountedRef = useRef(true);
  const cancellingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!userId) {
      if (mountedRef.current) setRide(null);
      return;
    }
    try {
      const { data, error } = await supabase
        .from('rides')
        .select('*')
        .eq('customer_id', userId)
        .in('status', ACTIVE_RIDE_STATUSES)
        .order('created_at', { ascending: false })
        .limit(1);
      if (!mountedRef.current) return;
      if (error) {
        devLog('[customer-active-ride] load failed', error.message);
        return;
      }
      const rows = ((data || []) as Ride[]).filter(row => !isRideRecentlyCancelled(row.id));
      const next = rows[0] ?? null;
      setRide(previous => (sameRide(previous, next) ? previous : next));
    } catch (error) {
      devLog(
        '[customer-active-ride] load failed',
        error instanceof Error ? error.message : String(error),
      );
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setRide(null);
      setDriver(null);
      return;
    }
    let active = true;
    let channel: RealtimeChannel | null = null;
    const label = `customer-active-ride:${userId}`;
    void load();

    void (async () => {
      try {
        // Auth token must be set before subscribe or postgres_changes is dropped.
        const authed = await ensureRealtimeAuth(label);
        if (!active || !authed) return;
        const next = supabase
          .channel(`customer-active-ride-${userId}`)
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'rides', filter: `customer_id=eq.${userId}` },
            payload => {
              if (!active) return;
              logRealtimePayload(label, payload);
              const row = payload.new as Ride;
              if (isRideRecentlyCancelled(row.id)) {
                setRide(prev => (prev && prev.id === row.id ? null : prev));
                return;
              }
              if (ACTIVE_RIDE_STATUSES.includes(row.status)) {
                setRide(prev => (prev && prev.id === row.id && sameRide(prev, row) ? prev : row));
              } else {
                setRide(prev => (prev && prev.id === row.id ? null : prev));
              }
            },
          )
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'rides', filter: `customer_id=eq.${userId}` },
            payload => {
              if (!active) return;
              logRealtimePayload(label, payload);
              const row = payload.new as Ride;
              if (isRideRecentlyCancelled(row.id)) return;
              if (ACTIVE_RIDE_STATUSES.includes(row.status)) {
                setRide(prev => (prev && prev.id === row.id && sameRide(prev, row) ? prev : row));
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
          '[customer-active-ride] realtime subscribe failed',
          error instanceof Error ? error.message : String(error),
        );
      }
    })();

    // Polling reconciles the card when RLS suppresses a Realtime UPDATE.
    const poll = setInterval(() => {
      if (active) void load();
    }, 5000);

    return () => {
      active = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  // A cancellation anywhere on this device clears the floating card and local
  // active-ride cache immediately, even before the next poll/Realtime event.
  useEffect(
    () =>
      subscribeRideCancelled(cancelledId => {
        setRide(previous => (!previous || previous.id === cancelledId ? null : previous));
        if (!cancellingRef.current) setCancelling(false);
        if (userId) void load();
      }),
    [load, userId],
  );

  // Explicit refresh requests (for example after an optimistic cancel fails
  // and the DB-authoritative ride must reappear immediately).
  useEffect(
    () =>
      subscribeRideRefresh(() => {
        if (mountedRef.current) void load();
      }),
    [load],
  );

  // Load the assigned driver's display name + car details for the card.
  const driverId = ride?.driver_id ?? null;
  useEffect(() => {
    if (!driverId) {
      setDriver(null);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const [{ data: profile }, { data: car }] = await Promise.all([
          supabase.from('profiles').select('full_name').eq('id', driverId).maybeSingle(),
          supabase
            .from('driver_profiles')
            .select('car_model,car_color,car_year,number_plate')
            .eq('user_id', driverId)
            .maybeSingle(),
        ]);
        if (!active) return;
        const model = [car?.car_color, car?.car_model, car?.car_year]
          .map(value => (value === null || value === undefined ? '' : String(value).trim()))
          .filter(Boolean)
          .join(' ');
        setDriver({
          name: profile?.full_name?.trim() || '',
          car: model,
          plate: car?.number_plate?.trim() || '',
        });
      } catch (error) {
        if (active) {
          devLog(
            '[customer-active-ride] driver info failed',
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [driverId]);

  const cancel = useCallback(
    async (rideId?: string) => {
      const targetId = rideId ?? ride?.id;
      if (!targetId || cancellingRef.current) return null;
      cancellingRef.current = true;
      setCancelling(true);
      const optimisticRide = ride && ride.id === targetId ? ride : null;
      // Optimistically clear local state + caches; load() filters recently
      // cancelled ids so polling/Realtime cannot resurrect it before the RPC.
      setRide(previous => (!previous || previous.id === targetId ? null : previous));
      notifyRideCancelled(targetId);
      try {
        const { error } = await cancelRide(targetId, 'customer_cancelled');
        if (error) {
          // Roll back the optimistic clear so the DB-authoritative ride shows.
          forgetRideCancelled(targetId);
          if (optimisticRide) {
            setRide(previous => previous ?? optimisticRide);
          }
          notifyRideRefresh();
          return error;
        }
        void load();
        return null;
      } catch (error) {
        const message =
          error instanceof Error && error.message ? error.message : 'Could not cancel the ride.';
        forgetRideCancelled(targetId);
        if (optimisticRide) {
          setRide(previous => previous ?? optimisticRide);
        }
        notifyRideRefresh();
        return message;
      } finally {
        cancellingRef.current = false;
        if (mountedRef.current) setCancelling(false);
      }
    },
    [ride, load],
  );

  return { ride, driver, cancelling, cancel, refresh: load };
}
