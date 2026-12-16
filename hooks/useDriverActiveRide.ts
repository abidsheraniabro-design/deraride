import { useCallback, useEffect, useState } from 'react';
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
      console.log('[driver-active-ride] load failed', error.message);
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
    void load();

    const channel = supabase
      .channel(`driver-active-ride-${userId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'rides', filter: `driver_id=eq.${userId}` },
        payload => {
          if (!active) return;
          const row = payload.new as Ride;
          if (DRIVER_ACTIVE_STATUSES.includes(row.status)) {
            setRide(row);
          } else {
            setRide(prev => (prev && prev.id === row.id ? null : prev));
          }
        },
      )
      .subscribe();

    const poll = setInterval(() => {
      if (active) void load();
    }, 6000);

    return () => {
      active = false;
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  return { ride, setRide, refresh: load };
}
