import { useState } from 'react';
import { Alert, Image, Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { describeError, getAuthRedirect, signInWithGoogle } from '@/lib/auth';
import { useAuthStore } from '@/store/authStore';

export default function Login() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function login() {
    if (busy) return;
    // Visible proof that the touch reached the handler, in the UI and in logcat.
    console.log('[auth] Continue with Google pressed');
    setError('');
    setBusy(true);
    setStatus('Starting…');
    try {
      const session = await signInWithGoogle(setStatus);
      // The auth listener may not have fired yet; set it directly so the redirect
      // below can never bounce back to this screen (which looked like a dead button).
      useAuthStore.setState({ session });
      await useAuthStore.getState().refresh();
      setStatus('Signed in. Loading…');
      router.replace('/');
    } catch (e) {
      const message = describeError(e);
      console.warn('[auth] sign-in error:', message);
      setError(message);
      Alert.alert('Google sign-in failed', message);
    } finally {
      setStatus('');
      setBusy(false);
    }
  }

  return <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, backgroundColor: '#f8fafc' }}>
    <View style={{ alignItems: 'center', gap: 10 }}>
      <Image source={require('../../assets/images/logo.png')} style={{ width: 132, height: 132 }} resizeMode="contain" accessibilityLabel="Dera Ride logo" />
      <Text style={{ fontSize: 38, fontWeight: '800', color: '#0f172a', letterSpacing: -1 }}>Dera Ride</Text>
      <Text style={{ fontSize: 17, color: '#475569', textAlign: 'center' }}>Your local ride, made simple.</Text>
    </View>

    <Pressable
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      onPress={login}
      style={{ marginTop: 30, backgroundColor: busy ? '#9ac7b9' : '#1f8a70', padding: 16, borderRadius: 14 }}
    >
      <Text style={{ textAlign: 'center', color: 'white', fontWeight: '700', fontSize: 16 }}>{busy ? 'Opening Google…' : 'Continue with Google'}</Text>
    </Pressable>

    {busy && Boolean(status) && <Text style={{ marginTop: 10, textAlign: 'center', color: '#1f8a70' }}>{status}</Text>}

    {Boolean(error) && <View style={{ marginTop: 14, padding: 12, borderRadius: 10, backgroundColor: '#fee2e2', borderWidth: 1, borderColor: '#fca5a5' }}>
      <Text style={{ color: '#991b1b', fontWeight: '700', marginBottom: 4 }}>Sign-in did not start</Text>
      <Text selectable style={{ color: '#991b1b', fontSize: 13 }}>{error}</Text>
      <Text style={{ color: '#991b1b', fontSize: 12, marginTop: 8 }}>Redirect URL used: {getAuthRedirect()}</Text>
    </View>}

    <View style={{ marginTop: 16, padding: 14, borderRadius: 12, backgroundColor: '#eef7f4' }}>
      <Text style={{ color: '#14532d', fontSize: 13, textAlign: 'center' }}>Google OAuth must be enabled in Supabase and the redirect URL above allow-listed before signing in. OpenStreetMap, no Google Maps key and no paid services.</Text>
    </View>
    <View style={{ marginTop: 22, alignItems: 'center', gap: 3 }}>
      <Text style={{ color: '#334155', fontSize: 13, fontWeight: '600' }}>Developed by Abid Sherani</Text>
      <Text style={{ color: '#94a3b8', fontSize: 12 }}>v1.0.10</Text>
    </View>
  </ScrollView>;
}
