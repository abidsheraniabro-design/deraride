import { devLog, devWarn } from '@/lib/logger';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { ScenicBackdrop } from '@/components/ScenicBackdrop';
import { completeAuthCallbackUrl, describeError } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

const CALLBACK_PREFIX = 'deraride://auth-callback';

/**
 * Route registered for `deraride://auth-callback`. Handles the cold-start case
 * where Android launches the app straight on the deep link, and otherwise waits
 * for the login-screen exchange. Exchanges are deduplicated in lib/auth.ts, so
 * the code is never redeemed twice.
 */
export default function AuthCallback() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const loading = useAuthStore(s => s.loading);
  const session = useAuthStore(s => s.session);
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(true);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const initial = await Linking.getInitialURL();
        if (initial && initial.startsWith(CALLBACK_PREFIX)) {
          devLog('[auth] cold-start callback URL:', initial);
          const next = await completeAuthCallbackUrl(initial);
          if (!mounted) return;
          useAuthStore.setState({ session: next });
          await useAuthStore.getState().refresh();
          if (!mounted) return;
          router.replace('/');
          return;
        }
      } catch (e) {
        const message = describeError(e);
        devWarn('[auth] callback route failed:', message);
        if (mounted) {
          setError(message);
          setProcessing(false);
        }
        return;
      }
      if (mounted) setProcessing(false);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!loading && session) router.replace('/');
  }, [loading, session]);

  const busy = processing || loading || (!session && !error);

  return (
    <ScenicBackdrop>
      <View style={styles.center}>
        <View style={styles.card}>
          {busy ? (
            <>
              <ActivityIndicator color={colors.primary} size="large" />
              <Text style={styles.title}>Completing sign-in…</Text>
              <Text style={styles.subtitle}>Restoring your Dera Ride session.</Text>
            </>
          ) : error ? (
            <>
              <Text style={styles.title}>Sign-in did not finish</Text>
              <Text selectable style={styles.errorText}>
                {error}
              </Text>
              <Pressable
                onPress={() => router.replace('/(auth)/login')}
                accessibilityRole="button"
                accessibilityLabel="Back to sign in"
                style={styles.buttonWrap}
              >
                <LinearGradient
                  colors={[...colors.buttonGradient] as [string, string, string]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.button}
                >
                  <Text style={styles.buttonText}>Back to sign in</Text>
                </LinearGradient>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.title}>Sign-in did not finish</Text>
              <Text style={styles.subtitle}>
                Return to the sign-in screen and tap Continue with Google again.
              </Text>
              <Pressable
                onPress={() => router.replace('/(auth)/login')}
                accessibilityRole="button"
                accessibilityLabel="Back to sign in"
                style={styles.buttonWrap}
              >
                <LinearGradient
                  colors={[...colors.buttonGradient] as [string, string, string]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.button}
                >
                  <Text style={styles.buttonText}>Back to sign in</Text>
                </LinearGradient>
              </Pressable>
            </>
          )}
        </View>
      </View>
    </ScenicBackdrop>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    center: {
      flex: 1,
      justifyContent: 'center',
      padding: 24,
    },
    card: {
      backgroundColor: c.card,
      borderRadius: 26,
      borderWidth: 1,
      borderColor: c.border,
      padding: 22,
      gap: 9,
      alignItems: 'center',
      shadowColor: c.shadow,
      shadowOpacity: 0.3,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
    title: {
      color: c.text,
      fontSize: 19,
      fontWeight: '800',
      textAlign: 'center',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 13.5,
      lineHeight: 19,
      textAlign: 'center',
    },
    errorText: {
      color: c.danger,
      fontSize: 13,
      lineHeight: 19,
      textAlign: 'center',
    },
    buttonWrap: {
      marginTop: 10,
      borderRadius: 15,
      overflow: 'hidden',
    },
    button: {
      borderRadius: 15,
      paddingVertical: 13,
      paddingHorizontal: 24,
    },
    buttonText: {
      color: c.onPrimary,
      fontSize: 14,
      fontWeight: '800',
    },
  });
