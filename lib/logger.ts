/**
 * Production-safe logging helpers.
 *
 * Verbose `[auth]`, `[realtime:*]`, `[ride-live]`, `[updater]` and upload
 * diagnostics are useful in development and `adb logcat` debug builds, but
 * they are silent in release builds so production logcat stays clean.
 */
export function devLog(...args: unknown[]) {
  if (__DEV__) console.log(...args);
}

export function devWarn(...args: unknown[]) {
  if (__DEV__) console.warn(...args);
}
