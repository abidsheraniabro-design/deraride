import { Redirect } from 'expo-router';
import { ActivityIndicator, Image, Text, View } from 'react-native';
import { useAuthStore } from '@/store/authStore';

export default function Index() {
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
          backgroundColor: '#f8fafc',
        }}
      >
        <Image
          source={require('../assets/images/logo.png')}
          style={{ width: 148, height: 148 }}
          resizeMode="contain"
          accessibilityLabel="Dera Ride logo"
        />
        <Text style={{ fontSize: 32, fontWeight: '800', color: '#0f172a', letterSpacing: -0.6 }}>
          Dera Ride
        </Text>
        <ActivityIndicator color="#1f8a70" style={{ marginTop: 6 }} />
        <Text style={{ marginTop: 10, fontSize: 14, fontWeight: '600', color: '#334155' }}>
          Developed by Abid Sherani
        </Text>
        <Text style={{ fontSize: 12, color: '#94a3b8' }}>v1.0.10</Text>
      </View>
    );
  }
  if (!session) return <Redirect href="/(auth)/login" />;
  if (!profile || !roleSelected) return <Redirect href="/(auth)/role-select" />;
  return <Redirect href={profile.role === 'driver' ? '/(driver)/dashboard' : '/(customer)/home'} />;
}
