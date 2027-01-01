export const MAP_SEND_THROTTLE_MS = 2500;

export type MapSendSnapshot = {
  lastSentAt: number;
  lastStructuralKey: string;
  lastBasePayload: string;
  lastRouteJson: string;
};

export type MapSendCandidate = {
  basePayload: string;
  routeJson: string;
  structuralKey: string;
};

export type MapSendDecision = {
  send: boolean;
  delayMs: number;
  includeRoute: boolean;
  structuralChanged: boolean;
};

/**
 * Decide whether a new map payload should be sent to the WebView now, delayed
 * by the location throttle, or skipped because nothing changed.
 */
export function decideMapSend(
  previous: MapSendSnapshot,
  next: MapSendCandidate,
  now: number,
  throttleMs = MAP_SEND_THROTTLE_MS,
): MapSendDecision {
  const routeChanged = next.routeJson !== previous.lastRouteJson;
  const baseChanged = next.basePayload !== previous.lastBasePayload;
  const structuralChanged = next.structuralKey !== previous.lastStructuralKey;
  if (!routeChanged && !baseChanged && !structuralChanged) {
    return { send: false, delayMs: 0, includeRoute: false, structuralChanged: false };
  }
  if (structuralChanged || routeChanged) {
    return { send: true, delayMs: 0, includeRoute: routeChanged, structuralChanged };
  }
  const elapsed = Math.max(0, now - previous.lastSentAt);
  if (elapsed >= throttleMs) {
    return { send: true, delayMs: 0, includeRoute: false, structuralChanged: false };
  }
  return {
    send: false,
    delayMs: throttleMs - elapsed,
    includeRoute: false,
    structuralChanged: false,
  };
}

/** Merge the optional route field into an already-serialized base payload. */
export function mergeMapPayload(
  basePayload: string,
  routeJson: string,
  includeRoute: boolean,
): string {
  if (!includeRoute) return basePayload;
  const trimmed = basePayload.trim();
  if (trimmed === '{}') return `{"route":${routeJson}}`;
  return `${trimmed.slice(0, -1)},"route":${routeJson}}`;
}
