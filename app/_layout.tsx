import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { RideStatusAlerts } from '@/components/RideStatusAlerts';
import { UpdatePrompt } from '@/components/UpdatePrompt';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { supabaseConfigError } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';
import { useDebugStore } from '@/store/debugStore';
import { useSoundStore } from '@/store/soundStore';

export default function Layout() {
  const initialize = useAuthStore(s => s.initialize);
  const hydrateDebug = useDebugStore(s => s.hydrate);
  const hydrateSound = useSoundStore(s => s.hydrate);
  useEffect(() => { void hydrateDebug(); }, [hydrateDebug]);
  useEffect(() => { void hydrateSound(); }, [hydrateSound]);
  useEffect(() => { if (!supabaseConfigError) void initialize(); }, [initialize, supabaseConfigError]);
  if (supabaseConfigError) return <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 10, backgroundColor: '#f8fafc' }}><Text style={{ fontSize: 22, fontWeight: '800' }}>Dera Ride needs configuration</Text><Text>{supabaseConfigError}</Text></View>;
  return <SafeAreaProvider><Stack screenOptions={{ headerShown: false }} /><RideStatusAlerts /><UpdatePrompt /></SafeAreaProvider>;
}
