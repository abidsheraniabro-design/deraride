import { devLog, devWarn } from '@/lib/logger';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScenicBackdrop } from '@/components/ScenicBackdrop';
import { describeError, getAuthRedirect, signInWithGoogle } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

export default function Login() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function login() {
    if (busy) return;
    // Visible proof that the touch reached the handler, in the UI and in logcat.
    devLog('[auth] Continue with Google pressed');
    setError('');
    setBusy(true);
    setStatus('Starting…');
    try {
      const session = await signInWithGoogle(setStatus);
      // Check the DB profile + driver_profiles row before routing to Role
      // Selection, Driver Setup or a dashboard.
      setStatus('Signed in. Checking your account…');
      await useAuthStore.getState().setSession(session);
      setStatus('Signed in. Loading…');
      router.replace('/');
    } catch (e) {
      const message = describeError(e);
      devWarn('[auth] sign-in error:', message);
      setError(message);
      Alert.alert('Google sign-in failed', message);
    } finally {
      setStatus('');
      setBusy(false);
    }
  }

  return (
    <ScenicBackdrop>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: insets.top + 26, paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
          <View style={styles.logoHalo}>
            <Image
              source={require('../../assets/images/logo.png')}
              style={styles.logo}
              resizeMode="contain"
              accessibilityLabel="Dera Ride logo"
            />
          </View>
          <Text style={styles.brand}>Dera Ride</Text>
          <Text style={styles.tagline}>Your local ride, made simple.</Text>

          <View style={styles.divider} />

          <Pressable
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
            onPress={login}
            style={({ pressed }) => [
              styles.googleBtnWrap,
              pressed && !busy && styles.pressed,
              busy && styles.disabled,
            ]}
          >
            <LinearGradient
              colors={[...colors.cardGradient] as [string, string]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.googleBtn}
            >
              {busy ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <Ionicons name="logo-google" size={19} color={colors.primary} />
              )}
              <Text style={styles.googleBtnText}>
                {busy ? 'Opening Google…' : 'Continue with Google'}
              </Text>
            </LinearGradient>
          </Pressable>

          {busy && Boolean(status) && (
            <Text style={styles.statusText}>{status}</Text>
          )}

          {Boolean(error) && (
            <View style={styles.errorBox}>
              <Text style={styles.errorTitle}>Sign-in did not start</Text>
              <Text selectable style={styles.errorBody}>
                {error}
              </Text>
              <Text style={styles.errorRedirect}>
                Redirect URL used: {getAuthRedirect()}
              </Text>
            </View>
          )}

          <View style={styles.hintBox}>
            <Ionicons name="shield-checkmark-outline" size={16} color={colors.primary} />
            <Text style={styles.hintText}>
              Google OAuth must be enabled in Supabase and the redirect URL above
              allow-listed before signing in. OpenStreetMap, no Google Maps key and
              no paid services.
            </Text>
          </View>
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerName}>Developed by Abid Sherani</Text>
          <Text style={styles.footerVersion}>v1.0.22</Text>
        </View>
      </ScrollView>
    </ScenicBackdrop>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    scroll: {
      flexGrow: 1,
      justifyContent: 'center',
      paddingHorizontal: 20,
    },
    card: {
      alignItems: 'center',
      backgroundColor: c.card,
      borderRadius: 30,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 22,
      paddingTop: 28,
      paddingBottom: 22,
      shadowColor: c.shadow,
      shadowOpacity: 0.35,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 12 },
      elevation: 10,
    },
    logoHalo: {
      width: 116,
      height: 116,
      borderRadius: 58,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.primary,
      shadowColor: c.primary,
      shadowOpacity: 0.7,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 0 },
      elevation: 12,
    },
    logo: {
      width: 92,
      height: 92,
    },
    brand: {
      marginTop: 16,
      fontSize: 38,
      fontWeight: '900',
      color: c.text,
      letterSpacing: -1,
    },
    tagline: {
      marginTop: 4,
      fontSize: 15.5,
      color: c.textMuted,
      textAlign: 'center',
      fontWeight: '600',
    },
    divider: {
      width: 54,
      height: 3,
      borderRadius: 2,
      backgroundColor: c.primary,
      marginTop: 18,
      marginBottom: 20,
      opacity: 0.9,
    },
    googleBtnWrap: {
      width: '100%',
      borderRadius: 18,
      shadowColor: c.shadow,
      shadowOpacity: 0.45,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    googleBtn: {
      minHeight: 56,
      borderRadius: 18,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      paddingHorizontal: 18,
    },
    googleBtnText: {
      color: c.text,
      fontWeight: '800',
      fontSize: 16,
    },
    pressed: {
      transform: [{ scale: 0.98 }],
      opacity: 0.92,
    },
    disabled: {
      opacity: 0.75,
    },
    statusText: {
      marginTop: 12,
      textAlign: 'center',
      color: c.primary,
      fontSize: 13,
      fontWeight: '600',
    },
    errorBox: {
      width: '100%',
      marginTop: 16,
      padding: 13,
      borderRadius: 14,
      backgroundColor: c.dangerSoft,
      borderWidth: 1,
      borderColor: c.danger,
    },
    errorTitle: {
      color: c.danger,
      fontWeight: '800',
      marginBottom: 4,
      fontSize: 13.5,
    },
    errorBody: {
      color: c.danger,
      fontSize: 12.5,
      lineHeight: 18,
    },
    errorRedirect: {
      color: c.danger,
      fontSize: 11.5,
      marginTop: 8,
      opacity: 0.9,
    },
    hintBox: {
      width: '100%',
      marginTop: 18,
      padding: 13,
      borderRadius: 16,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      flexDirection: 'row',
      gap: 9,
      alignItems: 'flex-start',
    },
    hintText: {
      flex: 1,
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
    },
    footer: {
      marginTop: 20,
      alignItems: 'center',
      gap: 3,
    },
    footerName: {
      color: 'rgba(255, 255, 255, 0.9)',
      fontSize: 13,
      fontWeight: '700',
    },
    footerVersion: {
      color: 'rgba(226, 255, 248, 0.7)',
      fontSize: 12,
    },
  });
