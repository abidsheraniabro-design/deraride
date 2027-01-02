import { Stack } from 'expo-router';
import * as NavigationBar from 'expo-navigation-bar';
import { useEffect, useMemo } from 'react';
import { Platform, StatusBar, Text, View } from 'react-native';
import { PushNotificationsGate } from '@/components/PushNotificationsGate';
import { RideStatusAlerts } from '@/components/RideStatusAlerts';
import { UpdatePrompt } from '@/components/UpdatePrompt';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { cleanupRideOffers } from '@/lib/rideOffers';
import { supabaseConfigError } from '@/lib/supabase';
import { ThemeProvider, useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';
import { useDebugStore } from '@/store/debugStore';
import { useSoundStore } from '@/store/soundStore';

function ThemedRoot() {
  const { colors, isDark } = useTheme();
  const initialize = useAuthStore(s => s.initialize);
  const userId = useAuthStore(s => s.session?.user?.id);
  const hydrateDebug = useDebugStore(s => s.hydrate);
  const hydrateSound = useSoundStore(s => s.hydrate);

  useEffect(() => { void hydrateDebug(); }, [hydrateDebug]);

  // Opportunistic cleanup (in addition to optional pg_cron): expire timed-out
  // proposals/requests and delete unaccepted chats after 24h / accepted after 7d.
  useEffect(() => {
    if (!userId) return;
    void cleanupRideOffers(true);
    const timer = setInterval(() => void cleanupRideOffers(true), 10 * 60 * 1000);
    return () => clearInterval(timer);
  }, [userId]);
  useEffect(() => { void hydrateSound(); }, [hydrateSound]);
  useEffect(() => { if (!supabaseConfigError) void initialize(); }, [initialize, supabaseConfigError]);

  // Match Android navigation-bar icons to the active light/dark theme.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    void NavigationBar.setButtonStyleAsync(isDark ? 'light' : 'dark').catch(() => {});
    void NavigationBar.setBackgroundColorAsync(colors.background).catch(() => {});
  }, [colors.background, isDark]);

  const stackScreenOptions = useMemo(
    () => ({ headerShown: false, contentStyle: { backgroundColor: colors.background } }),
    [colors.background],
  );

  if (supabaseConfigError) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 10, backgroundColor: colors.background }}>
        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>Dera Ride needs configuration</Text>
        <Text style={{ color: colors.textMuted }}>{supabaseConfigError}</Text>
      </View>
    );
  }

  return (
    <>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        backgroundColor="transparent"
        translucent
      />
      <Stack screenOptions={stackScreenOptions} />
      <RideStatusAlerts />
      <UpdatePrompt />
      <PushNotificationsGate />
    </>
  );
}

export default function Layout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ThemedRoot />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
