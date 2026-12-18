import { devWarn } from './logger';
import { supabase } from './supabase';

/** Statuses a customer or driver can still act on. */
export const ACTIVE_RIDE_STATUSES = ['pending', 'accepted', 'arrived', 'in_progress'];

const MISSING_FUNCTION = /could not find the function|PGRST202|schema cache/i;

type ActionResult = { error: string | null };

function rpcError(error: { message?: string; code?: string }, fallback: string) {
  const message = error.message || fallback;
  if (MISSING_FUNCTION.test(`${error.code || ''} ${message}`)) {
    return `${message} Run supabase/migrations/0008_active_ride_control.sql in the Supabase SQL editor, then try again.`;
  }
  return message;
}

/**
 * Cancel any ride that is still pending / accepted / arrived / in_progress.
 * Always calls the `public.cancel_ride(uuid, text)` RPC (security definer, so
 * the customer can cancel a ride already assigned to a driver). Never falls
 * back to a direct table UPDATE, which could bypass the transition trigger
 * and produce a silent no-op.
 */
export async function cancelRide(
  rideId: string,
  reason: 'customer_cancelled' | 'driver_cancelled',
): Promise<ActionResult> {
  const { data, error } = await supabase.rpc('cancel_ride', {
    p_ride_id: rideId,
    p_reason: reason,
  });
  if (error) {
    devWarn('[ride-actions] cancel_ride failed', error.message);
    return { error: rpcError(error, 'Could not cancel the ride.') };
  }
  if (!data) {
    return {
      error:
        'cancel_ride returned no ride. Run supabase/migrations/0008_active_ride_control.sql in the Supabase SQL editor, then try again.',
    };
  }
  return { error: null };
}

/**
 * Driver gives an accepted/arrived ride back to the pending pool (unassigns
 * it) so another driver can accept it. Requires migration 0008.
 */
export async function releaseRide(rideId: string): Promise<ActionResult> {
  const { data, error } = await supabase.rpc('release_ride', {
    p_ride_id: rideId,
  });
  if (error) {
    devWarn('[ride-actions] release_ride failed', error.message);
    return { error: rpcError(error, 'Could not release the ride.') };
  }
  if (!data) {
    return {
      error:
        'release_ride returned no ride. Run supabase/migrations/0008_active_ride_control.sql in the Supabase SQL editor, then try again.',
    };
  }
  return { error: null };
}
