import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coordsDifferEnough,
  isNewerTimestamp,
  shouldApplyRide,
} from '../lib/rideSync.ts';

const base = {
  id: 'ride-1',
  status: 'accepted',
  customer_id: 'c1',
  driver_id: 'd1',
  created_at: '2026-01-01T10:00:00.000Z',
  accepted_at: '2026-01-01T10:01:00.000Z',
  completed_at: null,
  cancelled_at: null,
  customer_lat: 28.5,
  customer_lng: 68.2,
};

test('accepts first ride row', () => {
  assert.equal(shouldApplyRide(undefined, base), true);
});

test('ignores identical row even when mirrored live coords changed', () => {
  const next = { ...base, customer_lat: 28.6, customer_lng: 68.3 };
  assert.equal(shouldApplyRide(base, next), false);
});

test('applies a real field change', () => {
  const next = { ...base, agreed_fare: 500 };
  assert.equal(shouldApplyRide(base, next), true);
});

test('accepts forward status transition arrived -> in_progress', () => {
  const current = { ...base, status: 'arrived' };
  const next = { ...base, status: 'in_progress' };
  assert.equal(shouldApplyRide(current, next), true);
});

test('rejects stale poll row going backwards in_progress -> accepted', () => {
  const current = { ...base, status: 'in_progress' };
  const next = { ...base, status: 'accepted' };
  assert.equal(shouldApplyRide(current, next), false);
});

test('honours updated_at ordering when present', () => {
  const current = {
    ...base,
    updated_at: '2026-01-01T10:05:00.000Z',
    agreed_fare: 500,
  };
  const stale = {
    ...base,
    updated_at: '2026-01-01T10:04:00.000Z',
    agreed_fare: 400,
  };
  const equal = {
    ...base,
    updated_at: '2026-01-01T10:05:00.000Z',
    agreed_fare: 400,
  };
  assert.equal(shouldApplyRide(current, stale), false);
  assert.equal(shouldApplyRide(current, equal), false);
});

test('does not let a non-terminal row overwrite a terminal ride', () => {
  const completed = {
    ...base,
    status: 'completed',
    completed_at: '2026-01-01T10:20:00.000Z',
  };
  const stale = { ...base, status: 'in_progress' };
  assert.equal(shouldApplyRide(completed, stale), false);
});

test('allows driver release back to pending', () => {
  const arrived = { ...base, status: 'arrived' };
  const released = {
    ...base,
    status: 'pending',
    driver_id: null,
    accepted_at: null,
  };
  assert.equal(shouldApplyRide(arrived, released), true);
});

test('coordinate threshold ignores sub-5m jitter', () => {
  const a = { latitude: 28.5, longitude: 68.2 };
  assert.equal(coordsDifferEnough(a, { latitude: 28.50001, longitude: 68.20001 }), false);
  assert.equal(coordsDifferEnough(a, { latitude: 28.51, longitude: 68.2 }), true);
  assert.equal(coordsDifferEnough(null, a), true);
});

test('timestamp ordering helper rejects stale or equal timestamps', () => {
  assert.equal(isNewerTimestamp(100, 101), true);
  assert.equal(isNewerTimestamp(100, 100), false);
  assert.equal(isNewerTimestamp(100, 99), false);
  assert.equal(isNewerTimestamp(null, 99), true);
  assert.equal(isNewerTimestamp(100, null), false);
});
