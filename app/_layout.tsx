import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { RideStatusAlerts } from '@/components/RideStatusAlerts';
import { UpdatePrompt } from '@/components/UpdatePrompt';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { supabaseConfigError } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';
export default function Layout() {
  const initialize = useAuthStore(s => s.initialize);
  useEffect(() => { if (!supabaseConfigError) void initialize(); }, [initialize, supabaseConfigError]);
  if (supabaseConfigError) return <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 10, backgroundColor: '#f8fafc' }}><Text style={{ fontSize: 22, fontWeight: '800' }}>Dera Ride needs configuration</Text><Text>{supabaseConfigError}</Text></View>;
  return <SafeAreaProvider><PaperProvider><Stack screenOptions={{ headerShown: false }} /><RideStatusAlerts /><UpdatePrompt /></PaperProvider></SafeAreaProvider>;
}
