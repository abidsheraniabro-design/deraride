import { useCallback, useSyncExternalStore } from 'react';

export type RealtimeDebugState = {
  status: string;
  lastEventAt: number | null;
  lastEventType: string | null;
};

const INITIAL: RealtimeDebugState = {
  status: 'AUTHENTICATING',
  lastEventAt: null,
  lastEventType: null,
};

const states = new Map<string, RealtimeDebugState>();
const listeners = new Map<string, Set<() => void>>();

function getSnapshot(label: string): RealtimeDebugState {
  return states.get(label) ?? INITIAL;
}

function subscribe(label: string, listener: () => void): () => void {
  let set = listeners.get(label);
  if (!set) {
    set = new Set();
    listeners.set(label, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) listeners.delete(label);
  };
}

function emit(label: string) {
  listeners.get(label)?.forEach(listener => listener());
}

export function setRealtimeDebugStatus(label: string, status: string) {
  const current = getSnapshot(label);
  if (current.status === status) return;
  states.set(label, { ...current, status });
  emit(label);
}

export function markRealtimeDebugEvent(label: string, type = 'event') {
  const current = getSnapshot(label);
  states.set(label, { ...current, lastEventAt: Date.now(), lastEventType: type });
  emit(label);
}

/**
 * Stable action-only hook for screens: calling setStatus/markEvent updates the
 * RealtimeDebugLine subscriber without re-rendering the screen or its modals.
 */
export function useRealtimeDebugActions(label: string) {
  const setStatus = useCallback(
    (status: string) => setRealtimeDebugStatus(label, status),
    [label],
  );
  const markEvent = useCallback(
    (type = 'event') => markRealtimeDebugEvent(label, type),
    [label],
  );
  return { setStatus, markEvent };
}

/** Subscribes only the small diagnostics strip to a label's debug state. */
export function useRealtimeDebugState(label: string): RealtimeDebugState {
  const subscribeToLabel = useCallback(
    (listener: () => void) => subscribe(label, listener),
    [label],
  );
  const getLabelSnapshot = useCallback(() => getSnapshot(label), [label]);
  return useSyncExternalStore(subscribeToLabel, getLabelSnapshot, () => INITIAL);
}
