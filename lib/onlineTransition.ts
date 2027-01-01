/** Pure online-status transition rules for the driver dashboard. */

export type OnlineTransitionResult = {
  /** The status the UI should show after an update attempt. */
  online: boolean;
  /** True only when offline -> online succeeded and the engine sound should play. */
  playEngineStart: boolean;
  /** True when a previously-online driver failed to go offline and must be reverted. */
  reverted: boolean;
};

/**
 * Engine start sound plays ONLY on a successful Offline -> Online transition.
 * Launching the app, staying online, going online->offline, or a failed status
 * update must never play it.
 */
export function resolveOnlineTransition(
  previousOnline: boolean,
  requestedOnline: boolean,
  updateSucceeded: boolean,
): OnlineTransitionResult {
  if (!updateSucceeded) {
    return { online: previousOnline, playEngineStart: false, reverted: requestedOnline === false && previousOnline };
  }
  return {
    online: requestedOnline,
    playEngineStart: !previousOnline && requestedOnline,
    reverted: false,
  };
}
