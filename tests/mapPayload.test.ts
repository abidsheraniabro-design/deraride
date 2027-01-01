import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideMapSend,
  mergeMapPayload,
  MAP_SEND_THROTTLE_MS,
} from '../lib/mapPayload.ts';

const emptyState = {
  lastSentAt: 0,
  lastStructuralKey: '',
  lastBasePayload: '',
  lastRouteJson: '__none__',
};

test('sends first payload immediately and includes route', () => {
  const decision = decideMapSend(
    emptyState,
    {
      basePayload: '{"center":1}',
      routeJson: 'null',
      structuralKey: 'fit-a',
    },
    1000,
  );
  assert.equal(decision.send, true);
  assert.equal(decision.includeRoute, true);
});

test('throttles location-only updates for 2.5s', () => {
  const previous = {
    lastSentAt: 1000,
    lastStructuralKey: 'fit-a',
    lastBasePayload: '{"center":1}',
    lastRouteJson: 'null',
  };
  const next = {
    basePayload: '{"center":2}',
    routeJson: 'null',
    structuralKey: 'fit-a',
  };
  const early = decideMapSend(previous, next, 1500);
  assert.equal(early.send, false);
  assert.equal(early.delayMs, 2000);
  assert.equal(early.includeRoute, false);

  const late = decideMapSend(previous, next, 1000 + MAP_SEND_THROTTLE_MS);
  assert.equal(late.send, true);
});

test('sends structural and route changes immediately', () => {
  const previous = {
    lastSentAt: 1000,
    lastStructuralKey: 'fit-a',
    lastBasePayload: '{"center":1}',
    lastRouteJson: 'null',
  };
  const structural = decideMapSend(
    previous,
    { basePayload: '{"center":1}', routeJson: 'null', structuralKey: 'fit-b' },
    1100,
  );
  assert.equal(structural.send, true);
  assert.equal(structural.includeRoute, false);

  const route = decideMapSend(
    previous,
    { basePayload: '{"center":1}', routeJson: '[1,2]', structuralKey: 'fit-a' },
    1100,
  );
  assert.equal(route.send, true);
  assert.equal(route.includeRoute, true);
});

test('omits route key when route is unchanged', () => {
  const withoutRoute = mergeMapPayload('{"center":1}', 'null', false);
  assert.deepEqual(JSON.parse(withoutRoute), { center: 1 });

  const withRoute = mergeMapPayload('{"center":1}', '[{"lat":1}]', true);
  assert.deepEqual(JSON.parse(withRoute), {
    center: 1,
    route: [{ lat: 1 }],
  });
});
