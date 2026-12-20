import AsyncStorage from '@react-native-async-storage/async-storage';

/** Legacy/cached active-ride keys that must never survive a cancellation. */
const ACTIVE_RIDE_CACHE_KEYS = ['@deraride/active-ride', '@deraride/active-ride-id'];
const MAX_TRACKED_CANCELLATIONS = 50;

type RideCancelledListener = (rideId: string) => void;
type RideRefreshListener = () => void;

const listeners = new Set<RideCancelledListener>();
const refreshListeners = new Set<RideRefreshListener>();
// Keeps late polling / Realtime payloads from resurrecting a ride that was
// just cancelled on this device while the server catches up.
const recentlyCancelled = new Set<string>();

/** Best-effort clear of cached active-ride identifiers from AsyncStorage. */
export async function clearCachedActiveRide(): Promise<void> {
  try {
    await AsyncStorage.multiRemove(ACTIVE_RIDE_CACHE_KEYS);
  } catch {
    // Cache cleanup must never block cancellation or navigation.
  }
}

/** True when this ride was cancelled locally in the current app session. */
export function isRideRecentlyCancelled(rideId: string): boolean {
  return recentlyCancelled.has(rideId);
}

/**
 * Undo an optimistic local cancellation when cancel_ride reports an error, so
 * polling/Realtime can restore the DB-authoritative active ride immediately.
 */
export function forgetRideCancelled(rideId: string): void {
  if (rideId) recentlyCancelled.delete(rideId);
}

/** Subscribe to same-device ride cancellation so every open screen resets. */
export function subscribeRideCancelled(listener: RideCancelledListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Ask every open active-ride hook to re-read the DB immediately. */
export function notifyRideRefresh(): void {
  for (const listener of Array.from(refreshListeners)) {
    try {
      listener();
    } catch {
      // A listener failure must never block refresh or navigation.
    }
  }
}

/** Subscribe to explicit active-ride refresh requests (e.g. cancel rollback). */
export function subscribeRideRefresh(listener: RideRefreshListener): () => void {
  refreshListeners.add(listener);
  return () => {
    refreshListeners.delete(listener);
  };
}

/** Clear cached state and notify Home/ride/dashboard listeners immediately. */
export function notifyRideCancelled(rideId: string): void {
  if (rideId) {
    recentlyCancelled.add(rideId);
    if (recentlyCancelled.size > MAX_TRACKED_CANCELLATIONS) {
      const oldest = recentlyCancelled.values().next().value;
      if (oldest) recentlyCancelled.delete(oldest);
    }
  }
  void clearCachedActiveRide();
  for (const listener of Array.from(listeners)) {
    try {
      listener(rideId);
    } catch {
      // A listener failure must never block cancellation or navigation.
    }
  }
}
