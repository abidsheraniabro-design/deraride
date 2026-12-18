import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@deraride/debug/realtime-diagnostics/v1';

type DebugState = {
  /** Explicit Profile opt-in for the on-screen RT[...] diagnostics strip. */
  realtimeDiagnostics: boolean;
  hydrate: () => Promise<void>;
  setRealtimeDiagnostics: (enabled: boolean) => Promise<void>;
};

let hydratePromise: Promise<void> | null = null;

/**
 * Debug-only settings. The RT[...] diagnostics strip is always visible in
 * __DEV__ builds and hidden by default in release builds unless the tester
 * opts in from Profile.
 */
export const useDebugStore = create<DebugState>((set) => ({
  realtimeDiagnostics: false,

  hydrate: async () => {
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw === 'true' || raw === 'false') {
          set({ realtimeDiagnostics: raw === 'true' });
        }
      } catch {
        // Unreadable preference: keep diagnostics off in production.
      }
    })();
    return hydratePromise;
  },

  setRealtimeDiagnostics: async (enabled) => {
    set({ realtimeDiagnostics: enabled });
    try {
      await AsyncStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Preference write failures are harmless for the current session.
    }
  },
}));
