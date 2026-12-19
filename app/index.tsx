import { Redirect } from 'expo-router';
import { ActivityIndicator, Image, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

export default function Index() {
  const { colors } = useTheme();
  const { loading, session, profile, roleSelected } = useAuthStore();
  if (loading) {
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
        <Text style={{ marginTop: 10, fontSize: 14, fontWeight: '600', color: colors.textMuted }}>
          Developed by Abid Sherani
        </Text>
        <Text style={{ fontSize: 12, color: colors.textMuted }}>v1.0.19</Text>
      </View>
    );
  }
  if (!session) return <Redirect href="/(auth)/login" />;
  if (!profile || !roleSelected) return <Redirect href="/(auth)/role-select" />;
  return <Redirect href={profile.role === 'driver' ? '/(driver)/dashboard' : '/(customer)/home'} />;
}
