import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session, Subscription } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

type Profile = { id: string; role: 'customer' | 'driver'; full_name: string | null; phone: string | null; avatar_url: string | null };
type State = {
  session: Session | null;
  profile: Profile | null;
  roleSelected: boolean;
  loading: boolean;
  initialize: () => Promise<void>;
  refresh: () => Promise<void>;
  markRoleSelected: (userId: string) => Promise<void>;
};

const roleKey = (userId: string) => `@deraride/role-selected/${userId}`;

// initialize() must only subscribe once, even if a screen re-mounts or React re-runs
// effects. Duplicate listeners made the auth flow refresh (and redirect) twice.
let started = false;
let authSubscription: Subscription | null = null;
let refreshInFlight: Promise<void> | null = null;

export const useAuthStore = create<State>((set) => ({
  session: null,
  profile: null,
  roleSelected: false,
  loading: true,

  initialize: async () => {
    if (started) return;
    started = true;
    try {
      const { data } = await supabase.auth.getSession();
      set({ session: data.session });
      await useAuthStore.getState().refresh();
      authSubscription?.unsubscribe();
      const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
        const previous = useAuthStore.getState().session;
        const sameUser = previous?.user.id === session?.user.id;
        const sameToken = previous?.access_token === session?.access_token;
        if (event === 'TOKEN_REFRESHED' && sameUser) { set({ session }); return; }
        if (sameToken && event === 'SIGNED_IN') return;
        set({
          session,
          ...(event === 'SIGNED_OUT' ? { profile: null, roleSelected: false } : {}),
        });
        if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
          void useAuthStore.getState().refresh();
        }
      });
      authSubscription = listener.subscription;
    } finally {
      set({ loading: false });
    }
  },

  refresh: async () => {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      const session = useAuthStore.getState().session;
      if (!session) {
        set({ profile: null, roleSelected: false });
        return;
      }
      const [{ data, error }, selected] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle(),
        AsyncStorage.getItem(roleKey(session.user.id)),
      ]);
      if (error) return;
      set({ profile: (data as Profile | null) || null, roleSelected: selected === 'true' });
    })().finally(() => { refreshInFlight = null; });
    return refreshInFlight;
  },

  markRoleSelected: async (userId) => {
    await AsyncStorage.setItem(roleKey(userId), 'true');
    set({ roleSelected: true });
  },
}));
