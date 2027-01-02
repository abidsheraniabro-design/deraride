/** Shared constants and pure helpers for ride request sessions and deal flow. */

export const OFFER_PROPOSAL_TTL_SECONDS = 60;
export const UNACCEPTED_OFFER_TTL_HOURS = 24;
export const ACCEPTED_OFFER_TTL_DAYS = 7;
export const ELIGIBLE_DRIVER_RADIUS_KM = 30;

export type RideOfferStatus =
  | 'active'
  | 'proposed'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  | 'superseded';

export type DealMessageStatus = 'pending' | 'accepted' | 'rejected' | 'expired';

export type RideOffer = {
  id: string;
  ride_id: string;
  customer_id: string;
  driver_id: string;
  status: RideOfferStatus;
  proposed_by: string | null;
  current_rate: number | null;
  proposal_expires_at: string | null;
  agreed_fare: number | null;
  accepted_at: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

export type OfferMessage = {
  id: string;
  offer_id: string;
  ride_id: string;
  sender_id: string | null;
  content: string | null;
  message_type: 'text' | 'voice' | 'deal' | 'system';
  audio_url: string | null;
  audio_duration: number | null;
  deal_rate: number | null;
  deal_status: DealMessageStatus | null;
  created_at: string;
  expires_at?: string;
};

export type RideOfferRide = {
  id: string;
  status: string;
  driver_id: string | null;
  pickup_lat: number;
  pickup_lng: number;
  pickup_address: string | null;
  pickup_city: string | null;
  drop_address: string | null;
  drop_city: string | null;
  agreed_fare?: number | null;
};

export type DriverCoords = { latitude: number; longitude: number };

export function formatPkr(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '';
  const value = Number(amount);
  if (!Number.isFinite(value)) return '';
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
}

/** Short city / first-address label used in headers and deal messages. */
export function routePlaceLabel(
  city: string | null | undefined,
  address: string | null | undefined,
  fallback: string,
): string {
  const cleanCity = (city || '').trim();
  if (cleanCity) return cleanCity;
  const firstPart = (address || '').split(',')[0]?.trim() || '';
  return firstPart || fallback;
}

export function routeSummaryText(
  pickupCity: string | null | undefined,
  pickupAddress: string | null | undefined,
  dropCity: string | null | undefined,
  dropAddress: string | null | undefined,
): string {
  const pickup = routePlaceLabel(pickupCity, pickupAddress, 'Pickup');
  const drop = routePlaceLabel(dropCity, dropAddress, 'Drop');
  return `${pickup} → ${drop}`;
}

/** `PKR 1000 | Dera Murad Jamali → Quetta` */
export function formatDealMessage(
  rate: number | string,
  pickupCity: string | null | undefined,
  pickupAddress: string | null | undefined,
  dropCity: string | null | undefined,
  dropAddress: string | null | undefined,
): string {
  const pickup = routePlaceLabel(pickupCity, pickupAddress, 'Pickup');
  const drop = routePlaceLabel(dropCity, dropAddress, 'Drop');
  return `PKR ${formatPkr(rate)} | ${pickup} → ${drop}`;
}

function parseMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export function proposalSecondsLeft(
  offer: Pick<RideOffer, 'status' | 'proposal_expires_at'> | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!offer || offer.status !== 'proposed' || !offer.proposal_expires_at) return 0;
  const expires = parseMs(offer.proposal_expires_at);
  if (!expires) return 0;
  return Math.max(0, Math.ceil((expires - nowMs) / 1000));
}

export function isProposalExpired(
  offer: Pick<RideOffer, 'status' | 'proposal_expires_at'> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!offer) return false;
  if (offer.status === 'expired') return true;
  if (offer.status !== 'proposed') return false;
  return proposalSecondsLeft(offer, nowMs) <= 0;
}

export function canProposeDeal(
  offer: Pick<RideOffer, 'status' | 'expires_at'> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!offer) return false;
  if (!['active', 'proposed', 'rejected', 'expired'].includes(offer.status)) return false;
  const expires = parseMs(offer.expires_at);
  return !expires || expires > nowMs;
}

export function canRespondToProposal(
  offer: Pick<RideOffer, 'status' | 'proposed_by' | 'proposal_expires_at' | 'current_rate'> | null | undefined,
  userId: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!offer || !userId) return false;
  if (offer.status !== 'proposed' || !offer.proposed_by) return false;
  if (offer.proposed_by === userId) return false;
  if (offer.current_rate === null || offer.current_rate === undefined) return false;
  return !isProposalExpired(offer, nowMs);
}

export function isDealPending(
  message: Pick<OfferMessage, 'message_type' | 'deal_status' | 'sender_id'>,
  offer: Pick<RideOffer, 'status' | 'proposed_by' | 'proposal_expires_at'> | null | undefined,
  userId: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (message.message_type !== 'deal' || message.deal_status !== 'pending') return false;
  if (!offer || offer.status !== 'proposed') return false;
  if (offer.proposed_by !== message.sender_id) return false;
  if (!userId || message.sender_id === userId) return false;
  return !isProposalExpired(offer, nowMs);
}

export function offerStatusLabel(
  offer: Pick<RideOffer, 'status' | 'agreed_fare' | 'current_rate' | 'proposal_expires_at'> | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (!offer) return 'Loading…';
  if (offer.status === 'accepted') {
    return `Agreed Fare: PKR ${formatPkr(offer.agreed_fare ?? offer.current_rate)}`;
  }
  if (offer.status === 'proposed') {
    if (isProposalExpired(offer, nowMs)) return 'Offer expired · send a new price';
    return `Offer PKR ${formatPkr(offer.current_rate)} · ${proposalSecondsLeft(offer, nowMs)}s left`;
  }
  if (offer.status === 'expired') return 'Offer expired · send a new price';
  if (offer.status === 'cancelled' || offer.status === 'superseded') return 'Chat closed';
  return 'Negotiating · fare not locked';
}

export function haversineKm(a: DriverCoords, b: DriverCoords): number {
  const r = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.latitude * Math.PI) / 180) *
      Math.cos((b.latitude * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(x));
}

export function isDriverEligibleForRide(
  driverCoords: DriverCoords | null | undefined,
  ride: Pick<RideOfferRide, 'pickup_lat' | 'pickup_lng'> | null | undefined,
  radiusKm: number = ELIGIBLE_DRIVER_RADIUS_KM,
): boolean {
  if (!driverCoords || !ride) return false;
  const lat = Number(ride.pickup_lat);
  const lng = Number(ride.pickup_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    haversineKm(driverCoords, { latitude: lat, longitude: lng }) <= radiusKm
  );
}

export function offerRetentionDeadline(
  accepted: boolean,
  fromMs: number = Date.now(),
): number {
  return accepted
    ? fromMs + ACCEPTED_OFFER_TTL_DAYS * 24 * 60 * 60 * 1000
    : fromMs + UNACCEPTED_OFFER_TTL_HOURS * 60 * 60 * 1000;
}

export function isOfferAccepted(offer: Pick<RideOffer, 'status'> | null | undefined): boolean {
  return offer?.status === 'accepted';
}
