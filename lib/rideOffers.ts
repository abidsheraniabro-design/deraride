import { devLog } from './logger';
import { supabase } from './supabase';
import type { OfferMessage, RideOffer } from './rideBidding';

const MISSING_FUNCTION = /could not find the function|PGRST202|schema cache/i;
const MIGRATION_HINT = 'Run supabase/migrations/0015_ride_bidding_chat.sql in Supabase, then try again.';

export type OfferActionResult<T> = { data: T | null; error: string | null };

function errorMessage(error: { message?: string; code?: string } | null | undefined, fallback: string): string {
  if (!error) return fallback;
  const message = error.message || fallback;
  if (MISSING_FUNCTION.test(`${error.code || ''} ${message}`)) {
    return `${message} ${MIGRATION_HINT}`;
  }
  return message;
}

function thrown(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
}

function singleRpcRow<T>(data: unknown): T | null {
  if (Array.isArray(data)) return (data[0] as T | undefined) ?? null;
  return (data as T | null) ?? null;
}

export async function ensureRideOffer(rideId: string): Promise<OfferActionResult<RideOffer>> {
  try {
    const { data, error } = await supabase.rpc('ensure_ride_offer', { p_ride_id: rideId });
    if (error) return { data: null, error: errorMessage(error, 'Could not open this request chat.') };
    return { data: singleRpcRow<RideOffer>(data), error: null };
  } catch (error) {
    return { data: null, error: thrown(error, 'Could not open this request chat.') };
  }
}

export async function fetchRideOffer(offerId: string): Promise<RideOffer | null> {
  try {
    const { data, error } = await supabase
      .from('ride_offers')
      .select('*')
      .eq('id', offerId)
      .maybeSingle();
    if (error) {
      devLog('[ride-offers] offer load failed', error.message);
      return null;
    }
    return (data as RideOffer | null) ?? null;
  } catch (error) {
    devLog('[ride-offers] offer load failed', error instanceof Error ? error.message : String(error));
    return null;
  }
}

export async function fetchOfferMessages(offerId: string): Promise<OfferMessage[]> {
  const { data, error } = await supabase
    .from('offer_messages')
    .select('*')
    .eq('offer_id', offerId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data || []) as OfferMessage[];
}

export async function sendOfferText(offerId: string, content: string): Promise<OfferActionResult<OfferMessage>> {
  try {
    const { data, error } = await supabase.rpc('send_offer_message', {
      p_offer_id: offerId,
      p_content: content,
      p_message_type: 'text',
      p_audio_url: null,
      p_audio_duration: null,
    });
    if (error) return { data: null, error: errorMessage(error, 'Message not sent.') };
    return { data: singleRpcRow<OfferMessage>(data), error: null };
  } catch (error) {
    return { data: null, error: thrown(error, 'Message not sent.') };
  }
}

export async function sendOfferVoice(
  offerId: string,
  audioUrl: string,
  durationSeconds: number,
): Promise<OfferActionResult<OfferMessage>> {
  try {
    const { data, error } = await supabase.rpc('send_offer_message', {
      p_offer_id: offerId,
      p_content: null,
      p_message_type: 'voice',
      p_audio_url: audioUrl,
      p_audio_duration: Number(durationSeconds.toFixed(1)),
    });
    if (error) return { data: null, error: errorMessage(error, 'Voice message not sent.') };
    return { data: singleRpcRow<OfferMessage>(data), error: null };
  } catch (error) {
    return { data: null, error: thrown(error, 'Voice message not sent.') };
  }
}

export async function proposeRideDeal(
  offerId: string,
  rate: number,
  counter = false,
): Promise<OfferActionResult<OfferMessage>> {
  try {
    const fn = counter ? 'counter_ride_deal' : 'propose_ride_deal';
    const { data, error } = await supabase.rpc(fn, {
      p_offer_id: offerId,
      p_rate: rate,
    });
    if (error) return { data: null, error: errorMessage(error, 'Could not send this price.') };
    return { data: singleRpcRow<OfferMessage>(data), error: null };
  } catch (error) {
    return { data: null, error: thrown(error, 'Could not send this price.') };
  }
}

export async function acceptRideDeal(offerId: string): Promise<OfferActionResult<RideOffer>> {
  try {
    const { data, error } = await supabase.rpc('accept_ride_deal', { p_offer_id: offerId });
    if (error) return { data: null, error: errorMessage(error, 'Could not accept this offer.') };
    return { data: singleRpcRow<RideOffer>(data), error: null };
  } catch (error) {
    return { data: null, error: thrown(error, 'Could not accept this offer.') };
  }
}

export async function rejectRideDeal(offerId: string): Promise<OfferActionResult<RideOffer>> {
  try {
    const { data, error } = await supabase.rpc('reject_ride_deal', { p_offer_id: offerId });
    if (error) return { data: null, error: errorMessage(error, 'Could not reject this offer.') };
    return { data: singleRpcRow<RideOffer>(data), error: null };
  } catch (error) {
    return { data: null, error: thrown(error, 'Could not reject this offer.') };
  }
}

let lastCleanupAt = 0;
const CLEANUP_THROTTLE_MS = 5 * 60 * 1000;

/** Client-side opportunistic cleanup fallback (in addition to optional pg_cron). */
export async function cleanupRideOffers(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastCleanupAt < CLEANUP_THROTTLE_MS) return;
  lastCleanupAt = now;
  try {
    const { error } = await supabase.rpc('cleanup_ride_offers');
    if (error) {
      // Projects that have not applied migration 0015 yet: keep the app usable.
      if (!MISSING_FUNCTION.test(`${error.code || ''} ${error.message || ''}`)) {
        devLog('[ride-offers] cleanup failed', error.message);
      }
    }
  } catch (error) {
    devLog('[ride-offers] cleanup failed', error instanceof Error ? error.message : String(error));
  }
}

export async function fetchRideOffersForRide(rideId: string): Promise<RideOffer[]> {
  const { data, error } = await supabase
    .from('ride_offers')
    .select('*')
    .eq('ride_id', rideId)
    .order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []) as RideOffer[];
}
