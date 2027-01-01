import { devLog } from './logger';
import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { watchLocation, type Coordinates } from './location';
import {
  ensureRealtimeAuth,
  logRealtimePayload,
  observeChannel,
  rideChannel,
  setDriverLive,
  type RealtimeChannelStatus,
} from './realtime';
import {
  coordsDifferEnough,
  isNewerTimestamp,
  parseTimestamp,
} from './rideSync';
import { supabase } from './supabase';

export type RideRole = 'customer' | 'driver';

export type RideLiveState = {
  /** Driver position: own position when role is driver, peer position when role is customer. */
  driver: Coordinates | null;
  /** Customer position: own position when role is customer, peer position when role is driver. */
  customer: Coordinates | null;
  error: string | null;
  /** Realtime channel status for the shared `ride:{rideId}` channel. */
  status: RealtimeChannelStatus;
  /** Timestamp of the last broadcast / postgres event received on this manager. */
  lastEventAt: number | null;
};

type Listener = (state: RideLiveState) => void;

type Manager = {
  key: string;
  rideId: string;
  role: RideRole;
  userId: string;
  driverId: string | null;
  channel: RealtimeChannel | null;
  watcher: { remove: () => void } | null;
  listeners: Set<Listener>;
  state: RideLiveState;
  closed: boolean;
  sharingStarted: boolean;
  subscribed: boolean;
  liveLoaded: boolean;
  lastDbWrite: number;
  dbDisabled: boolean;
  lastDriverBroadcastTs: number | null;
  lastCustomerBroadcastTs: number | null;
  lastDriverLiveUpdatedAt: number | null;
  fallbackTimer: ReturnType<typeof setInterval> | null;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
};

const EMPTY: RideLiveState = {
  driver: null,
  customer: null,
  error: null,
  status: 'IDLE',
  lastEventAt: null,
};
const managers = new Map<string, Manager>();
const FALLBACK_POLL_MS = 5000;

function emit(manager: Manager) {
  for (const listener of manager.listeners) listener(manager.state);
}

function patch(manager: Manager, next: Partial<RideLiveState>) {
  if (manager.closed) return;
  let changed = false;
  for (const key of Object.keys(next) as Array<keyof RideLiveState>) {
    if (manager.state[key] !== next[key]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  manager.state = { ...manager.state, ...next };
  emit(manager);
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Location sharing failed.';
}

function coordsFromRow(row: { lat?: number | null; lng?: number | null } | null | undefined) {
  if (!row) return null;
  const latitude = Number(row.lat);
  const longitude = Number(row.lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude, longitude };
}

function loadDriverLiveRow(manager: Manager) {
  if (manager.role !== 'customer' || !manager.driverId) return;
  const driverId = manager.driverId;
  void (async () => {
    try {
      const { data, error } = await supabase
        .from('drivers_live')
        .select('lat,lng,updated_at')
        .eq('driver_id', driverId)
        .maybeSingle();
      if (manager.closed || manager.driverId !== driverId) return;
      if (error) {
        devLog('[ride-live] drivers_live fetch failed', error.message);
        return;
      }
      const row = data as {
        lat?: number | null;
        lng?: number | null;
        updated_at?: string | null;
      } | null;
      const updatedMs = parseTimestamp(row?.updated_at);
      if (
        updatedMs !== null &&
        !isNewerTimestamp(manager.lastDriverLiveUpdatedAt, updatedMs)
      ) {
        return;
      }
      if (updatedMs !== null) manager.lastDriverLiveUpdatedAt = updatedMs;
      const coords = coordsFromRow(row);
      if (!coords) return;
      if (coordsDifferEnough(manager.state.driver, coords)) {
        patch(manager, { driver: coords });
      }
    } catch (error) {
      devLog('[ride-live] drivers_live fetch failed', errorText(error));
    }
  })();
}

/**
 * Polling fallback for live positions so the map still moves even if the
 * Realtime channel cannot connect:
 *  - customer polls the driver's `drivers_live` row;
 *  - driver polls the customer's mirrored coordinates on `rides`.
 */
function startLocationFallback(manager: Manager) {
  if (manager.fallbackTimer || manager.closed) return;
  manager.fallbackTimer = setInterval(() => {
    if (manager.closed) return;
    if (manager.role === 'customer' && manager.driverId) {
      const driverId = manager.driverId;
      void (async () => {
        try {
          const { data, error } = await supabase
            .from('drivers_live')
            .select('lat,lng,updated_at')
            .eq('driver_id', driverId)
            .maybeSingle();
          if (manager.closed || manager.driverId !== driverId || error) return;
          const row = data as {
            lat?: number | null;
            lng?: number | null;
            updated_at?: string | null;
          } | null;
          const updatedMs = parseTimestamp(row?.updated_at);
          if (
            updatedMs !== null &&
            !isNewerTimestamp(manager.lastDriverLiveUpdatedAt, updatedMs)
          ) {
            return;
          }
          if (updatedMs !== null) manager.lastDriverLiveUpdatedAt = updatedMs;
          const coords = coordsFromRow(row);
          if (coords && coordsDifferEnough(manager.state.driver, coords)) {
            patch(manager, { driver: coords });
          }
        } catch (error) {
          devLog('[ride-live] driver poll failed', errorText(error));
        }
      })();
      return;
    }
    if (manager.role === 'driver') {
      void (async () => {
        try {
          const { data, error } = await supabase
            .from('rides')
            .select('customer_lat,customer_lng')
            .eq('id', manager.rideId)
            .maybeSingle();
          if (manager.closed || error) return;
          const row = data as { customer_lat?: number | null; customer_lng?: number | null } | null;
          const coords = coordsFromRow({ lat: row?.customer_lat, lng: row?.customer_lng });
          if (coords && coordsDifferEnough(manager.state.customer, coords)) {
            patch(manager, { customer: coords });
          }
        } catch (error) {
          devLog('[ride-live] customer poll failed', errorText(error));
        }
      })();
    }
  }, FALLBACK_POLL_MS);
}

function startSharing(manager: Manager) {
  if (manager.closed || manager.sharingStarted) return;
  manager.sharingStarted = true;
  void watchLocation(async coords => {
    if (manager.closed) return;
    const channel = manager.channel;
    if (manager.role === 'driver') {
      if (coordsDifferEnough(manager.state.driver, coords) || manager.state.error) {
        patch(manager, { driver: coords, error: null });
      }
      try {
        await setDriverLive(manager.userId, coords, true);
        if (channel && manager.subscribed) {
          await channel.send({
            type: 'broadcast',
            event: 'location',
            payload: { ...coords, ts: Date.now() },
          });
        }
      } catch (error) {
        patch(manager, { error: `Driver location: ${errorText(error)}` });
      }
      return;
    }
    if (coordsDifferEnough(manager.state.customer, coords) || manager.state.error) {
      patch(manager, { customer: coords, error: null });
    }
    try {
      if (channel && manager.subscribed) {
        await channel.send({
          type: 'broadcast',
          event: 'customer_location',
          payload: { ...coords, ts: Date.now() },
        });
      }
    } catch (error) {
      patch(manager, { error: `Customer location: ${errorText(error)}` });
    }
    // Mirror the latest customer position into the ride row so a driver who
    // opens the ride after the broadcast started still gets a marker at once.
    // Throttled to ~10s; silently disabled on databases without migration 0007.
    const now = Date.now();
    if (!manager.dbDisabled && now - manager.lastDbWrite > 10_000) {
      manager.lastDbWrite = now;
      try {
        const { error } = await supabase
          .from('rides')
          .update({ customer_lat: coords.latitude, customer_lng: coords.longitude })
          .eq('id', manager.rideId)
          .eq('customer_id', manager.userId);
        if (error) {
          manager.dbDisabled = true;
          devLog('[ride-live] customer coordinate mirror disabled', error.message);
        }
      } catch (error) {
        manager.dbDisabled = true;
        devLog('[ride-live] customer coordinate mirror disabled', errorText(error));
      }
    }
  })
    .then(watcher => {
      if (manager.closed) watcher.remove();
      else manager.watcher = watcher;
    })
    .catch(error => {
      patch(manager, { error: `Location sharing: ${errorText(error)}` });
    });
}

async function connectManager(manager: Manager) {
  try {
    await connectManagerInner(manager);
  } catch (error) {
    if (!manager.closed) {
      devLog('[ride-live] connect failed', errorText(error));
      patch(manager, { status: 'CHANNEL_ERROR', error: errorText(error) });
    }
  }
}

async function connectManagerInner(manager: Manager) {
  const label = `ride-live:${manager.role}:${manager.rideId}`;
  patch(manager, { status: 'AUTHENTICATING' });
  // Fetch the latest driver row immediately on mount even before the Realtime
  // channel authenticates, and keep the 5s polling fallback running.
  loadDriverLiveRow(manager);
  manager.liveLoaded = true;
  startLocationFallback(manager);

  if (manager.role === 'driver') {
    // Guarantee a drivers_live upsert + broadcast every 5 seconds while the
    // driver is on an active ride, even if the GPS provider is quiet.
    manager.heartbeatTimer = setInterval(() => {
      if (manager.closed) return;
      const coords = manager.state.driver;
      if (!coords) return;
      void setDriverLive(manager.userId, coords, true)
        .then(() => {
          if (manager.closed || !manager.subscribed || !manager.channel) return;
          return manager.channel.send({
            type: 'broadcast',
            event: 'location',
            payload: { ...coords, ts: Date.now() },
          });
        })
        .catch(error => {
          if (!manager.closed) patch(manager, { error: `Driver location: ${errorText(error)}` });
        });
    }, FALLBACK_POLL_MS);
  }

  const authed = await ensureRealtimeAuth(label);
  if (manager.closed) return;
  if (!authed) {
    patch(manager, { status: 'CHANNEL_ERROR' });
    return;
  }

  // Channel is created and subscribed only AFTER the access token is set.
  const channel = rideChannel(manager.rideId);
  manager.channel = channel;

  channel
    .on(
      'broadcast',
      { event: 'location' },
      ({ payload }: { payload: Record<string, unknown> }) => {
        devLog(`[realtime:${label}] broadcast location`, JSON.stringify(payload));
        if (manager.role !== 'customer') return;
        const ts = Number(payload?.ts);
        if (Number.isFinite(ts)) {
          if (!isNewerTimestamp(manager.lastDriverBroadcastTs, ts)) return;
          manager.lastDriverBroadcastTs = ts;
        }
        const latitude = Number(payload?.lat);
        const longitude = Number(payload?.lng);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        const coords = { latitude, longitude };
        if (!coordsDifferEnough(manager.state.driver, coords)) return;
        patch(manager, { driver: coords, lastEventAt: Date.now() });
      },
    )
    .on(
      'broadcast',
      { event: 'customer_location' },
      ({ payload }: { payload: Record<string, unknown> }) => {
        devLog(`[realtime:${label}] broadcast customer_location`, JSON.stringify(payload));
        if (manager.role !== 'driver') return;
        const ts = Number(payload?.ts);
        if (Number.isFinite(ts)) {
          if (!isNewerTimestamp(manager.lastCustomerBroadcastTs, ts)) return;
          manager.lastCustomerBroadcastTs = ts;
        }
        const latitude = Number(payload?.lat);
        const longitude = Number(payload?.lng);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        const coords = { latitude, longitude };
        if (!coordsDifferEnough(manager.state.customer, coords)) return;
        patch(manager, { customer: coords, lastEventAt: Date.now() });
      },
    );

  if (manager.role === 'customer' && manager.driverId) {
    // The driver may still be on the dashboard and only writing drivers_live;
    // listen to that row as a fallback until the ride channel broadcast arrives.
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'drivers_live', filter: `driver_id=eq.${manager.driverId}` },
      (payload: {
        eventType?: string;
        new?: { lat?: number; lng?: number; updated_at?: string | null };
        old?: Record<string, unknown>;
      }) => {
        logRealtimePayload(`${label}:drivers_live`, payload);
        if (payload.eventType === 'DELETE') {
          if (manager.state.driver) {
            patch(manager, { driver: null, lastEventAt: Date.now() });
          }
          return;
        }
        const updatedMs = parseTimestamp(payload.new?.updated_at);
        if (
          updatedMs !== null &&
          !isNewerTimestamp(manager.lastDriverLiveUpdatedAt, updatedMs)
        ) {
          return;
        }
        if (updatedMs !== null) manager.lastDriverLiveUpdatedAt = updatedMs;
        const coords = coordsFromRow(payload.new);
        if (coords && coordsDifferEnough(manager.state.driver, coords)) {
          patch(manager, { driver: coords, lastEventAt: Date.now() });
        }
      },
    );
    loadDriverLiveRow(manager);
  }

  // Start the location watcher even if the channel never subscribes: the
  // driver still writes `drivers_live` (and the customer mirrors their point
  // into `rides`), so the 5s polling fallback keeps the map moving.
  startSharing(manager);

  observeChannel(channel, label, status => {
    manager.subscribed = status === 'SUBSCRIBED';
    patch(manager, { status });
    if (status === 'SUBSCRIBED') loadDriverLiveRow(manager);
  });
}

function createManager(
  key: string,
  rideId: string,
  role: RideRole,
  userId: string,
  driverId: string | null,
) {
  const manager: Manager = {
    key,
    rideId,
    role,
    userId,
    driverId,
    channel: null,
    watcher: null,
    listeners: new Set(),
    state: EMPTY,
    closed: false,
    sharingStarted: false,
    subscribed: false,
    liveLoaded: false,
    lastDbWrite: 0,
    dbDisabled: false,
    lastDriverBroadcastTs: null,
    lastCustomerBroadcastTs: null,
    lastDriverLiveUpdatedAt: null,
    fallbackTimer: null,
    heartbeatTimer: null,
  };

  void connectManager(manager);
  return manager;
}

/**
 * Shared live-location manager. The customer and driver ride screens and the
 * chat mini-map can subscribe at the same time without opening duplicate
 * channels or location watchers: ref-counted per role + ride + user.
 */
export function acquireRideLive(
  rideId: string,
  role: RideRole,
  userId: string,
  driverId: string | null,
  listener: Listener,
) {
  const key = `${role}:${rideId}:${userId}:${role === 'customer' ? driverId ?? 'none' : ''}`;
  let manager = managers.get(key);
  if (!manager) {
    manager = createManager(key, rideId, role, userId, driverId);
    managers.set(key, manager);
  } else if (manager.driverId !== driverId) {
    manager.driverId = driverId;
    loadDriverLiveRow(manager);
  }
  manager.listeners.add(listener);
  listener(manager.state);

  return () => {
    if (!manager) return;
    manager.listeners.delete(listener);
    if (manager.listeners.size > 0) return;
    manager.closed = true;
    manager.watcher?.remove();
    manager.watcher = null;
    if (manager.fallbackTimer) {
      clearInterval(manager.fallbackTimer);
      manager.fallbackTimer = null;
    }
    if (manager.heartbeatTimer) {
      clearInterval(manager.heartbeatTimer);
      manager.heartbeatTimer = null;
    }
    if (manager.channel) {
      void supabase.removeChannel(manager.channel);
      manager.channel = null;
    }
    managers.delete(key);
  };
}

export function useRideLiveLocation(args: {
  rideId: string | null | undefined;
  role: RideRole;
  userId: string | null | undefined;
  driverId?: string | null;
  active: boolean;
}) {
  const { rideId, role, userId, driverId = null, active } = args;
  const [state, setState] = useState<RideLiveState>(EMPTY);

  useEffect(() => {
    if (!rideId || !userId || !active) {
      setState(EMPTY);
      return;
    }
    return acquireRideLive(rideId, role, userId, driverId, setState);
  }, [rideId, role, userId, driverId, active]);

  return state;
}
