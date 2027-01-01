import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// Expo inlines EXPO_PUBLIC_* values when Metro builds the bundle. If they are missing
// the release app used to throw while this module loaded, which closes the app before
// any screen can render. Keep the client constructible and show the problem in the UI.
export const supabaseConfigError = !url || !key
  ? 'This build has no EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY. Add both as GitHub Actions secrets and rebuild the APK.'
  : null;

export const supabaseUrl = url || 'https://missing-env.supabase.co';
export const supabaseAnonKey = key || 'missing-env-anon-key';

export const supabase = createClient(
  supabaseUrl,
  supabaseAnonKey,
  { auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } },
);
