import { supabase } from './supabase';
import type { Ride } from '@/store/rideStore';

export type OtpFetchResult = { otp: string | null; error: string | null };
export type OtpStartResult = { ride: Ride | null; error: string | null };

const MISSING_FUNCTION = /could not find the function|PGRST202|schema cache/i;

function otpError(error: { message?: string; code?: string }, fallback: string): string {
  const message = error.message || fallback;
  if (MISSING_FUNCTION.test(`${error.code || ''} ${message}`)) {
    return 'Run supabase/migrations/0014_ride_start_otp.sql in the Supabase SQL editor, then try again.';
  }
  return message;
}

/** Customer-only server read of the active ride's 4-digit start OTP. */
export async function fetchRideStartOtp(rideId: string): Promise<OtpFetchResult> {
  const { data, error } = await supabase.rpc('get_ride_start_otp', { p_ride_id: rideId });
  if (error) return { otp: null, error: otpError(error, 'Could not load the start OTP.') };
  const otp = typeof data === 'string' && /^\d{4}$/.test(data) ? data : null;
  return { otp, error: otp ? null : 'Start OTP is not available yet.' };
}

/** Driver-side server-verified transition arrived -> in_progress. */
export async function startRideWithOtp(rideId: string, otp: string): Promise<OtpStartResult> {
  const { data, error } = await supabase.rpc('start_ride_with_otp', {
    p_ride_id: rideId,
    p_otp: otp,
  });
  if (error) {
    return { ride: null, error: otpError(error, 'Could not verify the start OTP.') };
  }
  if (!data || typeof data !== 'object') {
    return { ride: null, error: 'Ride start failed. Please try again.' };
  }
  return { ride: data as Ride, error: null };
}
