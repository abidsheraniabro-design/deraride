import { create } from 'zustand';
import type { Session, Subscription } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export type UserRole = 'customer' | 'driver';
export type Profile = {
  id: string;
  role: string | null;
  full_name: string | null;
  phone: string | null;
  avatar_url: string | null;
};
export type DriverProfileRow = {
  user_id: string;
  car_model: string | null;
  car_year: number | null;
  car_color: string | null;
  number_plate: string | null;
  car_photo_url: string | null;
};
export type ProfileStatus = 'idle' | 'loading' | 'ready' | 'error';
export type AuthDestination =
  | '/(auth)/login'
  | '/(auth)/role-select'
  | '/(driver)/onboarding'
  | '/(driver)/dashboard'
  | '/(customer)/home';

type State = {
  session: Session | null;
  profile: Profile | null;
  driverProfileComplete: boolean;
  profileStatus: ProfileStatus;
  profileError: string | null;
  loading: boolean;
  initialize: () => Promise<void>;
  refresh: () => Promise<void>;
  setSession: (session: Session | null) => Promise<void>;
};

export function normalizeProfileRole(role: unknown): UserRole | null {
  if (typeof role !== 'string') return null;
  const normalized = role.trim().toLowerCase();
  if (normalized === 'customer' || normalized === 'driver') return normalized;
  return null;
}

/** A driver_profiles row is complete only when every field Driver Setup asks for is filled. */
export function isDriverProfileComplete(row: Partial<DriverProfileRow> | null | undefined): boolean {
  if (!row) return false;
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const year = typeof row.car_year === 'number' ? row.car_year : Number(row.car_year);
  return Boolean(
    text(row.car_model) &&
      text(row.car_color) &&
      text(row.number_plate) &&
      text(row.car_photo_url) &&
      Number.isInteger(year) &&
      year >= 1900 &&
      year <= 2100,
  );
}

/**
 * Single source of truth for post-auth navigation. Routing is always derived
 * from the DB profile + driver_profiles row, never from AsyncStorage flags.
 */
export function resolveAuthDestination(input: {
  session: Session | null;
  profile: Profile | null;
  profileStatus: ProfileStatus;
  driverProfileComplete: boolean;
}): AuthDestination | null {
  if (!input.session) return '/(auth)/login';
  if (input.profileStatus !== 'ready') return null;
  const role = normalizeProfileRole(input.profile?.role);
  if (!role) return '/(auth)/role-select';
  if (role === 'driver') {
    return input.driverProfileComplete ? '/(driver)/dashboard' : '/(driver)/onboarding';
  }
  return '/(customer)/home';
}

function describeRefreshError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return 'Could not load your account from Dera Ride.';
}

// initialize() must only subscribe once, even if a screen re-mounts or React re-runs
// effects. Duplicate listeners made the auth flow refresh (and redirect) twice.
let started = false;
let authSubscription: Subscription | null = null;
let refreshGeneration = 0;
let refreshInFlight: { userId: string; promise: Promise<void> } | null = null;

export const useAuthStore = create<State>((set, get) => ({
  session: null,
  profile: null,
  driverProfileComplete: false,
  profileStatus: 'idle',
  profileError: null,
  loading: true,

  initialize: async () => {
    if (started) return;
    started = true;
    try {
      const { data } = await supabase.auth.getSession();
      set({ session: data.session });
      await get().refresh();
      authSubscription?.unsubscribe();
      const scheduleRefresh = () => {
        // Never run async Supabase queries directly inside the auth callback.
        setTimeout(() => {
          void get().refresh();
        }, 0);
      };
      const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
        const state = get();
        const previousId = state.session?.user.id ?? null;
        const nextId = nextSession?.user.id ?? null;

        if (event === 'TOKEN_REFRESHED' && previousId === nextId) {
          set({ session: nextSession });
          if (nextId && state.profileStatus === 'error') scheduleRefresh();
          return;
        }
        if (event === 'INITIAL_SESSION' && previousId === nextId) {
          if (nextSession) set({ session: nextSession });
          return;
        }

        const sameToken = Boolean(
          state.session?.access_token && state.session.access_token === nextSession?.access_token,
        );
        if (event === 'SIGNED_IN' && previousId === nextId && sameToken) return;

        if (previousId !== nextId) {
          // Invalidate any in-flight profile check for the previous account.
          refreshGeneration += 1;
          refreshInFlight = null;
          set({
            session: nextSession,
            profile: null,
            driverProfileComplete: false,
            profileStatus: nextId ? 'loading' : 'idle',
            profileError: null,
          });
          if (nextId) scheduleRefresh();
          return;
        }

        set({ session: nextSession });
        if (nextId && (event === 'SIGNED_IN' || event === 'USER_UPDATED')) {
          scheduleRefresh();
        }
      });
      authSubscription = listener.subscription;
    } finally {
      set({ loading: false });
    }
  },

  refresh: async () => {
    const session = get().session;
    if (!session) {
      refreshGeneration += 1;
      refreshInFlight = null;
      set({
        profile: null,
        driverProfileComplete: false,
        profileStatus: 'idle',
        profileError: null,
      });
      return;
    }

    const userId = session.user.id;
    if (refreshInFlight?.userId === userId) return refreshInFlight.promise;

    const generation = ++refreshGeneration;
    set({ profileStatus: 'loading', profileError: null });

    let promise!: Promise<void>;
    promise = (async () => {
      try {
        const [profileRes, driverRes] = await Promise.all([
          supabase
            .from('profiles')
            .select('id, role, full_name, phone, avatar_url')
            .eq('id', userId)
            .maybeSingle(),
          supabase
            .from('driver_profiles')
            .select('user_id, car_model, car_year, car_color, number_plate, car_photo_url')
            .eq('user_id', userId)
            .maybeSingle(),
        ]);
        if (generation !== refreshGeneration || get().session?.user.id !== userId) return;
        if (profileRes.error) throw profileRes.error;
        if (driverRes.error) throw driverRes.error;

        const profile = (profileRes.data as Profile | null) || null;
        const role = normalizeProfileRole(profile?.role);
        const driverProfileComplete =
          role === 'driver' && isDriverProfileComplete(driverRes.data as DriverProfileRow | null);
        set({
          profile,
          driverProfileComplete,
          profileStatus: 'ready',
          profileError: null,
        });
      } catch (error) {
        if (generation !== refreshGeneration || get().session?.user.id !== userId) return;
        set({
          profile: null,
          driverProfileComplete: false,
          profileStatus: 'error',
          profileError: describeRefreshError(error),
        });
      } finally {
        if (refreshInFlight?.promise === promise) refreshInFlight = null;
      }
    })();

    refreshInFlight = { userId, promise };
    return promise;
  },

  setSession: async (session: Session | null) => {
    const previousId = get().session?.user.id ?? null;
    const nextId = session?.user.id ?? null;
    if (previousId !== nextId) {
      refreshGeneration += 1;
      refreshInFlight = null;
      set({
        session,
        profile: null,
        driverProfileComplete: false,
        profileStatus: nextId ? 'loading' : 'idle',
        profileError: null,
      });
    } else {
      set({ session });
    }
    await get().refresh();
  },
}));
