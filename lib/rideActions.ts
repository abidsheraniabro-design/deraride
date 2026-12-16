import { supabase } from './supabase';

/** Statuses a customer or driver can still act on. */
export const ACTIVE_RIDE_STATUSES = ['pending', 'accepted', 'arrived', 'in_progress'];

const MISSING_FUNCTION = /could not find the function|PGRST202|schema cache/i;
const OLD_SCHEMA_ERROR = /invalid ride status transition|row-level security/i;

type ActionResult = { error: string | null };

function withMigrationHint(message: string) {
  if (OLD_SCHEMA_ERROR.test(message)) {
    return `${message} Run supabase/migrations/0008_active_ride_control.sql in Supabase, then try again.`;
  }
  return message;
}

/**
 * Cancel any ride that is still pending / accepted / arrived / in_progress.
 *
 * Prefers the `cancel_ride` RPC from migration 0008 (security definer, so the
 * customer can cancel a ride already assigned to a driver). Falls back to a
 * direct update so an installation that has not run 0008 yet still works for
 * pending rides and reports a clear message otherwise.
 */
export async function cancelRide(
  rideId: string,
  reason: 'customer_cancelled' | 'driver_cancelled',
): Promise<ActionResult> {
  const { error: rpcError } = await supabase.rpc('cancel_ride', {
    p_ride_id: rideId,
    p_reason: reason,
  });
  if (!rpcError) return { error: null };

  const flat = `${rpcError.code || ''} ${rpcError.message || ''}`;
  if (!MISSING_FUNCTION.test(flat)) {
    return { error: rpcError.message || 'Could not cancel the ride.' };
  }

  const { data, error } = await supabase
    .from('rides')
    .update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancel_reason: reason,
    })
    .eq('id', rideId)
    .in('status', ACTIVE_RIDE_STATUSES)
    .select('id')
    .maybeSingle();
  if (error) return { error: withMigrationHint(error.message) };
  if (!data) {
    return {
      error:
        'This ride could not be cancelled. Run supabase/migrations/0008_active_ride_control.sql in Supabase, then try again.',
    };
  }
  return { error: null };
}

/**
 * Driver gives an accepted/arrived ride back to the pending pool (unassigns
 * it) so another driver can accept it. Requires migration 0008.
 */
export async function releaseRide(rideId: string, driverId: string): Promise<ActionResult> {
  const { error: rpcError } = await supabase.rpc('release_ride', {
    p_ride_id: rideId,
  });
  if (!rpcError) return { error: null };

  const flat = `${rpcError.code || ''} ${rpcError.message || ''}`;
  if (!MISSING_FUNCTION.test(flat)) {
    return { error: rpcError.message || 'Could not release the ride.' };
  }

  const { data, error } = await supabase
    .from('rides')
    .update({ status: 'pending', driver_id: null, accepted_at: null })
    .eq('id', rideId)
    .eq('driver_id', driverId)
    .in('status', ['accepted', 'arrived'])
    .select('id')
    .maybeSingle();
  if (error) return { error: withMigrationHint(error.message) };
  if (!data) {
    return {
      error:
        'This ride could not be released. Run supabase/migrations/0008_active_ride_control.sql in Supabase, then try again.',
    };
  }
  return { error: null };
}
