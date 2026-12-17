import { useCallback, useState } from 'react';

/**
 * Tiny state holder for the on-screen Realtime diagnostics line: current
 * channel status + timestamp/type of the last event actually received.
 */
export function useRealtimeDebug(initialStatus = 'AUTHENTICATING') {
  const [status, setStatus] = useState<string>(initialStatus);
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const [lastEventType, setLastEventType] = useState<string | null>(null);

  const markEvent = useCallback((type = 'event') => {
    setLastEventAt(Date.now());
    setLastEventType(type);
  }, []);

  return { status, setStatus, lastEventAt, lastEventType, markEvent };
}
