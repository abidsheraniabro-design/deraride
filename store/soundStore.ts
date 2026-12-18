import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@deraride/settings/driver-ride-request-sound/v1';

type SoundState = {
  /** Driver Profile toggle: chime + vibrate for new pending ride requests. */
  rideRequestSound: boolean;
  hydrate: () => Promise<void>;
  setRideRequestSound: (enabled: boolean) => Promise<void>;
};

let hydratePromise: Promise<void> | null = null;

/** Sound preferences are on by default so new drivers never miss a request. */
export const useSoundStore = create<SoundState>((set) => ({
  rideRequestSound: true,

  hydrate: async () => {
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw === 'true' || raw === 'false') {
          set({ rideRequestSound: raw === 'true' });
        }
      } catch {
        // Unreadable preference: keep the default ON.
      }
    })();
    return hydratePromise;
  },

  setRideRequestSound: async (enabled) => {
    set({ rideRequestSound: enabled });
    try {
      await AsyncStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Preference write failures are harmless for the current session.
    }
  },
}));
