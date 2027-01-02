import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCEPTED_OFFER_TTL_DAYS,
  ELIGIBLE_DRIVER_RADIUS_KM,
  UNACCEPTED_OFFER_TTL_HOURS,
  canProposeDeal,
  canRespondToProposal,
  formatDealMessage,
  formatPkr,
  isDealPending,
  isDriverEligibleForRide,
  isProposalExpired,
  offerRetentionDeadline,
  offerStatusLabel,
  proposalSecondsLeft,
  routeSummaryText,
  type OfferMessage,
  type RideOffer,
} from '../lib/rideBidding.ts';
import {
  claimRideAcceptanceAnnouncement,
  resetRideAcceptanceAnnouncement,
} from '../lib/rideAcceptanceNotice.ts';
import {
  REQUEST_BUBBLE_DOCK_CLEARANCE,
  REQUEST_BUBBLE_SIZE,
  clampBubblePosition,
  defaultBubblePosition,
} from '../lib/rideBubbles.ts';

const NOW = new Date('2026-01-02T10:00:00.000Z').getTime();
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

const baseOffer: RideOffer = {
  id: 'offer-1',
  ride_id: 'ride-1',
  customer_id: 'customer-1',
  driver_id: 'driver-1',
  status: 'proposed',
  proposed_by: 'driver-1',
  current_rate: 1000,
  proposal_expires_at: iso(60_000),
  agreed_fare: null,
  accepted_at: null,
  expires_at: iso(24 * 60 * 60 * 1000),
  created_at: iso(-60_000),
  updated_at: iso(0),
};

const baseMessage: OfferMessage = {
  id: 'msg-1',
  offer_id: 'offer-1',
  ride_id: 'ride-1',
  sender_id: 'driver-1',
  content: 'PKR 1000 | Dera Murad Jamali → Quetta',
  message_type: 'deal',
  audio_url: null,
  audio_duration: null,
  deal_rate: 1000,
  deal_status: 'pending',
  created_at: iso(0),
};

test('formats deal message with rate and pickup/drop', () => {
  assert.equal(
    formatDealMessage(1000, 'Dera Murad Jamali', 'Main Chowk', 'Quetta', 'Airport Road'),
    'PKR 1000 | Dera Murad Jamali → Quetta',
  );
  assert.equal(formatPkr(1000), '1000');
  assert.equal(formatPkr('1250.50'), '1250.5');
  assert.equal(formatPkr(null), '');
});

test('route summary falls back to first address part then generic label', () => {
  assert.equal(routeSummaryText('', 'Bypass Road, City', null, 'Station Road'), 'Bypass Road → Station Road');
  assert.equal(routeSummaryText(null, null, null, null), 'Pickup → Drop');
});

test('60 second proposal countdown and expiry', () => {
  assert.equal(proposalSecondsLeft(baseOffer, NOW), 60);
  assert.equal(proposalSecondsLeft(baseOffer, NOW + 30_000), 30);
  assert.equal(proposalSecondsLeft(baseOffer, NOW + 60_000), 0);
  assert.equal(isProposalExpired(baseOffer, NOW + 59_000), false);
  assert.equal(isProposalExpired(baseOffer, NOW + 60_000), true);
  assert.equal(isProposalExpired({ ...baseOffer, status: 'expired' }, NOW), true);
});

test('only the non-proposer can accept/counter an active proposal', () => {
  assert.equal(canRespondToProposal(baseOffer, 'customer-1', NOW), true);
  assert.equal(canRespondToProposal(baseOffer, 'driver-1', NOW), false);
  assert.equal(canRespondToProposal(baseOffer, 'customer-1', NOW + 61_000), false);
  assert.equal(canRespondToProposal({ ...baseOffer, status: 'accepted' }, 'customer-1', NOW), false);
});

test('recipient sees deal actions only for the matching live pending proposal', () => {
  assert.equal(isDealPending(baseMessage, baseOffer, 'customer-1', NOW), true);
  assert.equal(isDealPending(baseMessage, baseOffer, 'driver-1', NOW), false);
  assert.equal(isDealPending(baseMessage, baseOffer, 'customer-1', NOW + 61_000), false);
  assert.equal(
    isDealPending({ ...baseMessage, deal_status: 'expired' }, baseOffer, 'customer-1', NOW),
    false,
  );
});

test('offer status labels show locked agreed fare, countdown, and restart hint', () => {
  assert.equal(
    offerStatusLabel({ ...baseOffer, status: 'accepted', agreed_fare: 1200 }, NOW),
    'Agreed Fare: PKR 1200',
  );
  assert.match(offerStatusLabel(baseOffer, NOW), /Offer PKR 1000 · 60s left/);
  assert.match(offerStatusLabel({ ...baseOffer, status: 'expired' }, NOW), /expired/i);
  assert.match(offerStatusLabel({ ...baseOffer, status: 'active', current_rate: null }, NOW), /not locked/i);
});

test('driver eligibility uses 30 km radius around pickup', () => {
  const pickup = { latitude: 28.55, longitude: 68.2 };
  assert.equal(ELIGIBLE_DRIVER_RADIUS_KM, 30);
  assert.equal(
    isDriverEligibleForRide({ latitude: 28.6, longitude: 68.2 }, { pickup_lat: pickup.latitude, pickup_lng: pickup.longitude }),
    true,
  );
  assert.equal(
    isDriverEligibleForRide({ latitude: 28.95, longitude: 68.2 }, { pickup_lat: pickup.latitude, pickup_lng: pickup.longitude }),
    false,
  );
  assert.equal(isDriverEligibleForRide(null, { pickup_lat: pickup.latitude, pickup_lng: pickup.longitude }), false);
});

test('retention deadlines: 24 hours unaccepted, 7 days accepted', () => {
  assert.equal(UNACCEPTED_OFFER_TTL_HOURS, 24);
  assert.equal(ACCEPTED_OFFER_TTL_DAYS, 7);
  assert.equal(offerRetentionDeadline(false, NOW) - NOW, 24 * 60 * 60 * 1000);
  assert.equal(offerRetentionDeadline(true, NOW) - NOW, 7 * 24 * 60 * 60 * 1000);
});

test('bubbles are clamped inside screen and never rest under the bottom dock', () => {
  const bounds = {
    screenWidth: 400,
    screenHeight: 800,
    safeTop: 24,
    safeBottom: 24,
    bubbleSize: REQUEST_BUBBLE_SIZE,
  };
  const maxY = 800 - REQUEST_BUBBLE_SIZE - (24 + REQUEST_BUBBLE_DOCK_CLEARANCE);
  assert.equal(clampBubblePosition({ ...bounds, x: 9999, y: 9999 }).y, maxY);
  assert.ok(clampBubblePosition({ ...bounds, x: 9999, y: 9999 }).y + REQUEST_BUBBLE_SIZE <= 800 - 24 - REQUEST_BUBBLE_DOCK_CLEARANCE);
  assert.equal(clampBubblePosition({ ...bounds, x: -50, y: -50 }).x, 10);
  assert.equal(clampBubblePosition({ ...bounds, x: -50, y: -50 }).y, Math.max(54, 24 + 8));
  assert.equal(clampBubblePosition({ ...bounds, x: 0, y: 980 }).x, 10);
});

test('multiple request bubbles get separate starting slots above the dock', () => {
  const bounds = { screenWidth: 400, screenHeight: 800, safeTop: 24, safeBottom: 24 };
  const spots = [0, 1, 2, 3].map(index => defaultBubblePosition(index, bounds));
  assert.equal(new Set(spots.map(spot => `${spot.x}:${spot.y}`)).size, 4);
  for (const spot of spots) {
    assert.ok(spot.y + REQUEST_BUBBLE_SIZE <= 800 - 24 - REQUEST_BUBBLE_DOCK_CLEARANCE);
  }
});

test('negotiation can restart after a rejected/expired offer while the request lives', () => {
  assert.equal(canProposeDeal(baseOffer, NOW), true);
  assert.equal(canProposeDeal({ ...baseOffer, status: 'expired' }, NOW), true);
  assert.equal(canProposeDeal({ ...baseOffer, status: 'accepted' }, NOW), false);
  assert.equal(canProposeDeal({ ...baseOffer, status: 'active', expires_at: iso(-1000) }, NOW), false);
});

test('mutual-accept notification is announced once per ride', () => {
  resetRideAcceptanceAnnouncement();
  assert.equal(claimRideAcceptanceAnnouncement('ride-a'), true);
  assert.equal(claimRideAcceptanceAnnouncement('ride-a'), false);
  assert.equal(claimRideAcceptanceAnnouncement('ride-b'), true);
  resetRideAcceptanceAnnouncement('ride-a');
  assert.equal(claimRideAcceptanceAnnouncement('ride-a'), true);
  resetRideAcceptanceAnnouncement();
});
