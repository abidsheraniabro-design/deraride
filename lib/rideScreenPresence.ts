import { useEffect, useSyncExternalStore } from 'react';

let mountedRideScreens = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return mountedRideScreens > 0;
}

/**
 * Registers a mounted ride screen so pushed screens (e.g. RideChat) can skip
 * duplicating its ride subscriptions/contact card while the ride screen is
 * still mounted in the navigation stack.
 */
export function useRegisterRideScreenMounted() {
  useEffect(() => {
    mountedRideScreens += 1;
    emit();
    return () => {
      mountedRideScreens = Math.max(0, mountedRideScreens - 1);
      emit();
    };
  }, []);
}

export function useIsRideScreenMounted(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
