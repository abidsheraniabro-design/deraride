import { useEffect, useState } from 'react';
import { watchLocation, type Coordinates } from './location';
import { rideChannel, setDriverLive } from './realtime';
import { supabase } from './supabase';

export type RideRole = 'customer' | 'driver';

export type RideLiveState = {
  /** Driver position: own position when role is driver, peer position when role is customer. */
  driver: Coordinates | null;
  /** Customer position: own position when role is customer, peer position when role is driver. */
  customer: Coordinates | null;
  error: string | null;
};

type Listener = (state: RideLiveState) => void;

type Manager = {
  key: string;
  rideId: string;
  role: RideRole;
  userId: string;
  driverId: string | null;
  channel: ReturnType<typeof rideChannel>;
  watcher: { remove: () => void } | null;
  listeners: Set<Listener>;
  state: RideLiveState;
  closed: boolean;
  sharingStarted: boolean;
  liveLoaded: boolean;
  lastDbWrite: number;
  dbDisabled: boolean;
};

const EMPTY: RideLiveState = { driver: null, customer: null, error: null };
const managers = new Map<string, Manager>();

function emit(manager: Manager) {
  for (const listener of manager.listeners) listener(manager.state);
}

function patch(manager: Manager, next: Partial<RideLiveState>) {
  if (manager.closed) return;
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
  if (manager.role !== 'customer' || !manager.driverId || manager.liveLoaded) return;
  manager.liveLoaded = true;
  void supabase
    .from('drivers_live')
    .select('lat,lng,updated_at')
    .eq('driver_id', manager.driverId)
    .maybeSingle()
    .then(({ data }) => {
      if (manager.closed || manager.state.driver) return;
      const coords = coordsFromRow(data as { lat?: number; lng?: number } | null);
      if (coords) patch(manager, { driver: coords });
    });
}

function startSharing(manager: Manager) {
  if (manager.closed || manager.sharingStarted) return;
  manager.sharingStarted = true;
  void watchLocation(async coords => {
    if (manager.closed) return;
    if (manager.role === 'driver') {
      patch(manager, { driver: coords, error: null });
      try {
        await setDriverLive(manager.userId, coords, true);
        await manager.channel.send({
          type: 'broadcast',
          event: 'location',
          payload: { ...coords, ts: Date.now() },
        });
      } catch (error) {
        patch(manager, { error: `Driver location: ${errorText(error)}` });
      }
      return;
    }
    patch(manager, { customer: coords, error: null });
    try {
      await manager.channel.send({
        type: 'broadcast',
        event: 'customer_location',
        payload: { ...coords, ts: Date.now() },
      });
    } catch (error) {
      patch(manager, { error: `Customer location: ${errorText(error)}` });
    }
    // Mirror the latest customer position into the ride row so a driver who
    // opens the ride after the broadcast started still gets a marker at once.
    // Throttled to ~10s; silently disabled on databases without migration 0007.
    const now = Date.now();
    if (!manager.dbDisabled && now - manager.lastDbWrite > 10_000) {
      manager.lastDbWrite = now;
      const { error } = await supabase
        .from('rides')
        .update({ customer_lat: coords.latitude, customer_lng: coords.longitude })
        .eq('id', manager.rideId)
        .eq('customer_id', manager.userId);
      if (error) {
        manager.dbDisabled = true;
        console.log('[ride-live] customer coordinate mirror disabled', error.message);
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
    channel: rideChannel(rideId),
    watcher: null,
    listeners: new Set(),
    state: EMPTY,
    closed: false,
    sharingStarted: false,
    liveLoaded: false,
    lastDbWrite: 0,
    dbDisabled: false,
  };

  manager.channel
    .on('broadcast', { event: 'location' }, ({ payload }: { payload: Record<string, unknown> }) => {
      if (manager.role !== 'customer') return;
      const latitude = Number(payload?.lat);
      const longitude = Number(payload?.lng);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
      patch(manager, { driver: { latitude, longitude } });
    })
    .on(
      'broadcast',
      { event: 'customer_location' },
      ({ payload }: { payload: Record<string, unknown> }) => {
        if (manager.role !== 'driver') return;
        const latitude = Number(payload?.lat);
        const longitude = Number(payload?.lng);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        patch(manager, { customer: { latitude, longitude } });
      },
    );

  if (role === 'customer' && driverId) {
    // The driver may still be on the dashboard and only writing drivers_live;
    // listen to that row as a fallback until the ride channel broadcast arrives.
    manager.channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'drivers_live', filter: `driver_id=eq.${driverId}` },
      (payload: { eventType?: string; new?: { lat?: number; lng?: number } }) => {
        if (payload.eventType === 'DELETE') {
          patch(manager, { driver: null });
          return;
        }
        const coords = coordsFromRow(payload.new);
        if (coords) patch(manager, { driver: coords });
      },
    );
    loadDriverLiveRow(manager);
  }

  manager.channel.subscribe(status => {
    if (status === 'SUBSCRIBED') {
      loadDriverLiveRow(manager);
      startSharing(manager);
    }
  });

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
    manager.liveLoaded = false;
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
    void supabase.removeChannel(manager.channel);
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
