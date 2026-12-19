import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/lib/theme';
import {
  checkForUpdate,
  getCachedUpdateCheck,
  getCurrentVersion,
  showUpdatePrompt,
  type UpdateCheckResult,
} from '@/lib/updater';

function formatClock(value: number): string {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function statusLabel(result: UpdateCheckResult | null, checking: boolean): string {
  if (checking) return 'Checking GitHub Releases…';
  if (!result) return 'Not checked yet';
  if (result.updateAvailable && result.latest) return `Update available: v${result.latest.version}`;
  if (result.error && !result.latest) return `Check failed: ${result.error}`;
  if (result.latest) return 'You are on the latest version';
  return 'No releases published yet';
}

/**
 * About / updates card shown on the customer and driver profile screens:
 * current installed version, latest GitHub release, last check status and a
 * manual "Check for Updates" button.
 */
export function UpdateSection() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [currentVersion] = useState(() => getCurrentVersion());
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void getCachedUpdateCheck().then(cached => {
      if (mountedRef.current && cached) setResult(cached);
    });
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const checkNow = useCallback(async () => {
    if (checking) return;
    setChecking(true);
    const next = await checkForUpdate({ force: true });
    if (!mountedRef.current) return;
    setResult(next);
    setChecking(false);
    if (next.updateAvailable && next.latest) {
      // Opens the same modal used by the automatic check and bypasses any
      // persisted "Later" choice for this version.
      showUpdatePrompt(next.latest, { ignoreSkipped: true });
    }
  }, [checking]);

  const latestLabel = result?.latestVersion ? `v${result.latestVersion}` : '—';
  const label = statusLabel(result, checking);
  const hasUpdate = Boolean(result?.updateAvailable && result.latest);
  const showError = Boolean(result?.error && !checking);

  return (
    <View style={styles.card} accessibilityLabel="App updates">
      <View style={styles.titleRow}>
        <View style={styles.iconCircle}>
          <Ionicons name="information-circle-outline" size={20} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>About Dera Ride</Text>
          <Text style={styles.subtitle}>Developed by Abid Sherani</Text>
        </View>
        <Text style={styles.versionBadge}>v{currentVersion}</Text>
      </View>

      <View style={styles.infoBox}>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Current</Text>
          <Text style={styles.infoValue}>v{currentVersion}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Latest on GitHub</Text>
          <Text style={[styles.infoValue, hasUpdate && styles.infoValueNew]}>{latestLabel}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Last check</Text>
          <Text style={styles.infoValue}>
            {result ? `${formatClock(result.checkedAt)}${result.fromCache ? ' (cached)' : ''}` : '—'}
          </Text>
        </View>
      </View>

      <Text style={[styles.status, hasUpdate && styles.statusNew, showError && styles.statusError]}>
        {label}
      </Text>
      {result?.error && result.latest ? (
        <Text style={styles.errorDetail}>Last check issue: {result.error}</Text>
      ) : null}

      <Pressable
        onPress={() => void checkNow()}
        disabled={checking}
        accessibilityRole="button"
        accessibilityLabel="Check for Updates"
        style={[styles.button, checking && styles.buttonBusy]}
      >
        {checking ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Ionicons name="refresh-outline" size={17} color={colors.primary} />
        )}
        <Text style={styles.buttonText}>{checking ? 'Checking…' : 'Check for Updates'}</Text>
      </Pressable>

      <Text style={styles.hint}>
        {hasUpdate
          ? `Tap Check for Updates to review and install v${result?.latest?.version}.`
          : 'Dera Ride checks GitHub Releases for signed APK updates. New versions install over the air on Android.'}
      </Text>
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    card: {
      backgroundColor: c.card,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      padding: 16,
      gap: 10,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    iconCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      color: c.text,
      fontSize: 16,
      fontWeight: '800',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 12,
      marginTop: 1,
    },
    versionBadge: {
      color: c.primary,
      fontSize: 12.5,
      fontWeight: '800',
      backgroundColor: c.primarySoft,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      overflow: 'hidden',
    },
    infoBox: {
      backgroundColor: c.surface,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
    },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
    },
    infoLabel: {
      color: c.textMuted,
      fontSize: 12.5,
    },
    infoValue: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    infoValueNew: {
      color: c.primary,
    },
    status: {
      color: c.text,
      fontSize: 13,
      fontWeight: '700',
    },
    statusNew: {
      color: c.primary,
    },
    statusError: {
      color: c.danger,
    },
    errorDetail: {
      color: c.danger,
      fontSize: 11.5,
      lineHeight: 16,
    },
    button: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      paddingVertical: 12,
      borderRadius: 11,
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.primary,
    },
    buttonBusy: {
      opacity: 0.75,
    },
    buttonText: {
      color: c.primary,
      fontSize: 14,
      fontWeight: '800',
    },
    hint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
    },
  });
