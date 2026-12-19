import { devLog } from './logger';
import { supabase } from './supabase';
import type { Ride } from '@/store/rideStore';

export type EarningsRide = Pick<
  Ride,
  'status' | 'agreed_fare' | 'fare' | 'completed_at' | 'created_at'
>;

export type EarningsSummary = {
  todayCount: number;
  todayTotal: number;
  weekCount: number;
  weekTotal: number;
};

export const EMPTY_EARNINGS_SUMMARY: EarningsSummary = {
  todayCount: 0,
  todayTotal: 0,
  weekCount: 0,
  weekTotal: 0,
};

/** Use the agreed fare when recorded, otherwise fall back to the ride's fare. */
export function fareValue(ride: Pick<Ride, 'agreed_fare' | 'fare'>): number | null {
  const agreed =
    ride.agreed_fare !== null && ride.agreed_fare !== undefined
      ? Number(ride.agreed_fare)
      : null;
  if (agreed !== null && Number.isFinite(agreed)) return agreed;
  const fare = ride.fare !== null && ride.fare !== undefined ? Number(ride.fare) : null;
  return fare !== null && Number.isFinite(fare) ? fare : null;
}

export function startOfLocalDay(date = new Date()): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Monday 00:00 local time for the current week. */
export function startOfLocalWeek(date = new Date()): Date {
  const start = startOfLocalDay(date);
  const daysSinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysSinceMonday);
  return start;
}

export function computeEarningsSummary(
  rides: EarningsRide[],
  now = new Date(),
): EarningsSummary {
  const dayStart = startOfLocalDay(now).getTime();
  const weekStart = startOfLocalWeek(now).getTime();
  const summary: EarningsSummary = { ...EMPTY_EARNINGS_SUMMARY };
  for (const ride of rides) {
    if (ride.status !== 'completed') continue;
    const timestamp = new Date(ride.completed_at || ride.created_at).getTime();
    if (!Number.isFinite(timestamp)) continue;
    const amount = fareValue(ride) ?? 0;
    if (timestamp >= weekStart) {
      summary.weekCount += 1;
      summary.weekTotal += amount;
    }
    if (timestamp >= dayStart) {
      summary.todayCount += 1;
      summary.todayTotal += amount;
    }
  }
  return summary;
}

/** Fetch completed rides from the last 30 days and aggregate locally. */
export async function fetchRecentEarnings(driverId: string): Promise<EarningsRide[]> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('rides')
    .select('status,agreed_fare,fare,completed_at,created_at')
    .eq('driver_id', driverId)
    .eq('status', 'completed')
    .gte('created_at', cutoff)
    .order('created_at', { ascending: false })
    .limit(2000);
  if (error) {
    devLog('[driver-earnings] load failed', error.message);
    return [];
  }
  return (data || []) as EarningsRide[];
}
