import { useEffect } from 'react';
import { Redirect } from 'expo-router';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { signOut } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { resolveAuthDestination, useAuthStore } from '@/store/authStore';

function LoadingScreen({ title }: { title: string }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: 24,
        backgroundColor: colors.background,
      }}
    >
      <Image
        source={require('../assets/images/logo.png')}
        style={{ width: 148, height: 148 }}
        resizeMode="contain"
        accessibilityLabel="Dera Ride logo"
      />
      <Text style={{ fontSize: 32, fontWeight: '800', color: colors.text, letterSpacing: -0.6 }}>
        Dera Ride
      </Text>
      <ActivityIndicator color={colors.primary} style={{ marginTop: 6 }} />
      <Text style={{ marginTop: 6, fontSize: 14, fontWeight: '600', color: colors.textMuted }}>
        {title}
      </Text>
      <Text style={{ marginTop: 4, fontSize: 14, fontWeight: '600', color: colors.textMuted }}>
        Developed by Abid Sherani
      </Text>
      <Text style={{ fontSize: 12, color: colors.textMuted }}>v1.0.20</Text>
    </View>
  );
}

export default function Index() {
  const { colors } = useTheme();
  const loading = useAuthStore(s => s.loading);
  const session = useAuthStore(s => s.session);
  const profile = useAuthStore(s => s.profile);
  const profileStatus = useAuthStore(s => s.profileStatus);
  const profileError = useAuthStore(s => s.profileError);
  const driverProfileComplete = useAuthStore(s => s.driverProfileComplete);
  const refresh = useAuthStore(s => s.refresh);

  // Defensive: a session without a started profile check must never fall
  // through to Role Selection or Driver Setup on cached state.
  useEffect(() => {
    if (!loading && session && profileStatus === 'idle') void refresh();
  }, [loading, session, profileStatus, refresh]);

  if (loading) {
    return <LoadingScreen title="Restoring your session…" />;
  }
  if (session && (profileStatus === 'loading' || profileStatus === 'idle')) {
    return <LoadingScreen title="Checking your account…" />;
  }
  if (session && profileStatus === 'error') {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          padding: 24,
          gap: 12,
          backgroundColor: colors.background,
        }}
      >
        <Image
          source={require('../assets/images/logo.png')}
          style={{ width: 96, height: 96, alignSelf: 'center' }}
          resizeMode="contain"
          accessibilityLabel="Dera Ride logo"
        />
        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text, textAlign: 'center' }}>
          Could not load your account
        </Text>
        <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textMuted, textAlign: 'center' }}>
          Dera Ride could not verify your saved role and driver profile. Check your
          connection and try again.
        </Text>
        {profileError ? (
          <Text selectable style={{ fontSize: 12.5, lineHeight: 18, color: colors.danger, textAlign: 'center' }}>
            {profileError}
          </Text>
        ) : null}
        <Pressable
          onPress={() => void refresh()}
          accessibilityRole="button"
          accessibilityLabel="Retry loading your account"
          style={({ pressed }) => ({
            marginTop: 8,
            backgroundColor: colors.primary,
            borderRadius: 14,
            paddingVertical: 14,
            alignItems: 'center',
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <Text style={{ color: colors.onPrimary, fontWeight: '800', fontSize: 15 }}>Retry</Text>
        </Pressable>
        <Pressable
          onPress={() => void signOut().catch(() => {})}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          style={({ pressed }) => ({
            paddingVertical: 12,
            alignItems: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ color: colors.textMuted, fontWeight: '700', fontSize: 14 }}>
            Sign out and use another account
          </Text>
        </Pressable>
      </View>
    );
  }
  if (!session) return <Redirect href="/(auth)/login" />;

  const destination = resolveAuthDestination({
    session,
    profile,
    profileStatus,
    driverProfileComplete,
  });
  if (!destination) return <LoadingScreen title="Checking your account…" />;
  return <Redirect href={destination} />;
}
