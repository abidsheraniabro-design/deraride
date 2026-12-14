import { useState } from 'react';
import { Alert, Image, Pressable, Text, View } from 'react-native';
import { signInWithGoogle } from '@/lib/auth';

export default function Login() {
  const [busy, setBusy] = useState(false);

  async function login() {
    if (busy) return;
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      Alert.alert('Sign-in failed', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#fdf2fd' }}>
    <View style={{ alignItems: 'center', gap: 10 }}>
      <Image source={require('../../assets/images/logo.png')} style={{ width: 148, height: 148 }} resizeMode="contain" accessibilityLabel="Dera Ride logo" />
      <Text style={{ fontSize: 40, fontWeight: '800', color: '#b100a5', letterSpacing: -1 }}>Dera Ride</Text>
      <Text style={{ fontSize: 17, color: '#475569', textAlign: 'center' }}>Your local ride, made simple.</Text>
    </View>
    <Pressable
      disabled={busy}
      onPress={login}
      style={{ marginTop: 34, backgroundColor: '#d600c6', padding: 16, borderRadius: 14, opacity: busy ? .7 : 1 }}
    >
      <Text style={{ textAlign: 'center', color: 'white', fontWeight: '700', fontSize: 16 }}>{busy ? 'Opening Google…' : 'Continue with Google'}</Text>
    </Pressable>
    <View style={{ marginTop: 18, padding: 14, borderRadius: 12, backgroundColor: '#f7e3f7' }}>
      <Text style={{ color: '#6b21a8', fontSize: 13, textAlign: 'center' }}>Google OAuth must be enabled in Supabase and the app redirect URI registered before signing in. OpenStreetMap, no Google Maps key and no paid services.</Text>
    </View>
    <Text style={{ marginTop: 24, textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>v1.0.3</Text>
  </View>;
}
