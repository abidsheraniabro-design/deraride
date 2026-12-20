import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  loadPushEnabled,
  PUSH_CHANNEL_ID,
  setPushEnabledAndSync,
} from '@/lib/push';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

/** Profile setting: opt in/out of background FCM push notifications. */
export function NotificationSetting() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const userId = useAuthStore(s => s.session?.user?.id);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void loadPushEnabled(userId).then(value => {
      if (!active) return;
      setEnabled(value);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const toggle = useCallback(
    async (value: boolean) => {
      if (!userId || busy) return;
      setBusy(true);
      setError('');
      setNote('');
      try {
        const result = await setPushEnabledAndSync(userId, value);
        if (!mounted.current) return;
        if (value && !result.ok) {
          // Keep the switch off when Android permission or FCM setup fails so
          // the user knows pushes will not arrive.
          setEnabled(false);
          setError(result.message || 'Could not enable push notifications.');
        } else {
          setEnabled(value);
          setNote(
            value
              ? 'Push notifications are on for ride updates in the background.'
              : 'Push notifications are off. In-app alerts and sounds still work while the app is open.',
          );
        }
      } catch (err) {
        if (!mounted.current) return;
        setEnabled(value ? false : enabled);
        setError(err instanceof Error ? err.message : 'Could not update push notifications.');
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [busy, enabled, userId],
  );

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.iconWrap}>
          <Ionicons name="notifications-outline" size={18} color={colors.primary} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title}>Push notifications</Text>
          <Text style={styles.hint}>
            Background and closed-app ride alerts via Firebase Cloud Messaging ({PUSH_CHANNEL_ID}).
            In-app sound and vibration stay active when Dera Ride is open.
          </Text>
        </View>
        {loading || busy ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Switch
            value={enabled}
            onValueChange={value => void toggle(value)}
            disabled={busy}
            accessibilityLabel="Push notifications"
            accessibilityRole="switch"
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor={enabled ? colors.primary : colors.surface}
            ios_backgroundColor={colors.border}
          />
        )}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {enabled && !loading ? (
        <Pressable
          disabled={busy}
          onPress={() => void toggle(true)}
          accessibilityRole="button"
          accessibilityLabel="Re-register push notifications"
          style={styles.retryLink}
        >
          <Text style={styles.retryText}>Re-register this device</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    card: {
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      padding: 14,
      gap: 8,
      shadowColor: c.shadow,
      shadowOpacity: 0.05,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    iconWrap: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    title: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    hint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
      marginTop: 2,
    },
    error: {
      color: c.danger,
      fontSize: 12,
      fontWeight: '600',
    },
    note: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '700',
    },
    retryLink: {
      alignSelf: 'flex-start',
      paddingVertical: 4,
      paddingHorizontal: 2,
    },
    retryText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
  });
