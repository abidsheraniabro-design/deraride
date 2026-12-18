import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { ACTIVE_RIDE_STATUSES, cancelRide } from '@/lib/rideActions';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import type { Ride } from '@/store/rideStore';

export type ActiveRideDriverInfo = {
  name: string;
  car: string;
  plate: string;
};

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
  const rideIdRef = useRef<string | null>(null);
  rideIdRef.current = ride?.id ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!userId) {
      setRide(null);
      return;
    }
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
    const rows = (data || []) as Ride[];
    setRide(rows[0] ?? null);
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
    mountedRef.current = active;
    void load();

    void (async () => {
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
            if (ACTIVE_RIDE_STATUSES.includes(row.status)) {
              setRide(row);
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
            if (ACTIVE_RIDE_STATUSES.includes(row.status)) setRide(row);
          },
        );
      channel = next;
      observeChannel(next, label);
    })();

    // Polling reconciles the card when RLS suppresses a Realtime UPDATE.
    const poll = setInterval(() => {
      void load();
    }, 5000);

    return () => {
      active = false;
      mountedRef.current = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  // Load the assigned driver's display name + car details for the card.
  const driverId = ride?.driver_id ?? null;
  useEffect(() => {
    if (!driverId) {
      setDriver(null);
      return;
    }
    let active = true;
    void (async () => {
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
    })();
    return () => {
      active = false;
    };
  }, [driverId]);

  const cancel = useCallback(
    async (rideId?: string) => {
      const targetId = rideId ?? ride?.id;
      if (!targetId || cancelling) return null;
      setCancelling(true);
      const { error } = await cancelRide(targetId, 'customer_cancelled');
      if (mountedRef.current) {
        setCancelling(false);
        if (!error) {
          setRide(prev => (!prev || prev.id === targetId ? null : prev));
        }
      }
      return error;
    },
    [ride, cancelling],
  );

  return { ride, driver, cancelling, cancel, refresh: load };
}
