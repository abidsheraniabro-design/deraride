import { devWarn } from './logger';
import { supabase } from './supabase';

/** Statuses a customer or driver can still act on. */
export const ACTIVE_RIDE_STATUSES = ['pending', 'accepted', 'arrived', 'in_progress'];

/** Safety timeout for booking / cancel RPCs so the UI can never hang forever. */
export const RIDE_RPC_TIMEOUT_MS = 15000;

const MISSING_FUNCTION = /could not find the function|PGRST202|schema cache/i;

type ActionResult = { error: string | null };

/**
 * Race a Supabase request against a timer. The underlying request may still
 * resolve later; its result is ignored once the timeout wins.
 */
export function withTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(message));
    }, ms);
    Promise.resolve(promise).then(
      value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function rpcError(error: { message?: string; code?: string }, fallback: string) {
  const message = error.message || fallback;
  if (MISSING_FUNCTION.test(`${error.code || ''} ${message}`)) {
    return `${message} Run supabase/migrations/0008_active_ride_control.sql in the Supabase SQL editor, then try again.`;
  }
  return message;
}

function thrownError(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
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
  timeoutMs: number = RIDE_RPC_TIMEOUT_MS,
): Promise<ActionResult> {
  try {
    const { data, error } = await withTimeout(
      supabase.rpc('cancel_ride', {
        p_ride_id: rideId,
        p_reason: reason,
      }),
      timeoutMs,
      'Timed out waiting for cancel_ride. Check your connection and try again.',
    );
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
  } catch (error) {
    const message = thrownError(error, 'Could not cancel the ride.');
    devWarn('[ride-actions] cancel_ride failed', message);
    return { error: message };
  }
}

/**
 * Driver gives an accepted/arrived ride back to the pending pool (unassigns
 * it) so another driver can accept it. Requires migration 0008.
 */
export async function releaseRide(
  rideId: string,
  timeoutMs: number = RIDE_RPC_TIMEOUT_MS,
): Promise<ActionResult> {
  try {
    const { data, error } = await withTimeout(
      supabase.rpc('release_ride', {
        p_ride_id: rideId,
      }),
      timeoutMs,
      'Timed out waiting for release_ride. Check your connection and try again.',
    );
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
  } catch (error) {
    const message = thrownError(error, 'Could not release the ride.');
    devWarn('[ride-actions] release_ride failed', message);
    return { error: message };
  }
}
