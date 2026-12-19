import { devLog } from '@/lib/logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/lib/theme';
import {
  checkForUpdate,
  downloadUpdateApk,
  getCurrentVersion,
  installUpdateApk,
  onUpdatePrompt,
  openInstallPermissionSettings,
  releaseNotesExcerpt,
  type UpdateRelease,
} from '@/lib/updater';

type Phase = 'idle' | 'downloading' | 'installing' | 'opened' | 'error';

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : 'Update failed. Please try again.';
}

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Root-level in-app updater prompt. Checks GitHub Releases on app launch and
 * whenever the app returns to the foreground (cached for 1 hour), then offers
 * to download and hand the APK to Android's package installer.
 */
export function UpdatePrompt() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [release, setRelease] = useState<UpdateRelease | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<number | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [error, setError] = useState('');

  const releaseRef = useRef<UpdateRelease | null>(null);
  const dismissedTagRef = useRef<string | null>(null);
  const downloadedRef = useRef<{ tag: string; uri: string } | null>(null);
  releaseRef.current = release;

  const offer = useCallback((next: UpdateRelease) => {
    if (Platform.OS !== 'android' || !next?.apkUrl) return;
    if (dismissedTagRef.current === next.tag) return;
    const current = releaseRef.current;
    if (current?.tag === next.tag && current.apkUrl === next.apkUrl) return;
    if (downloadedRef.current?.tag !== next.tag) downloadedRef.current = null;
    setRelease(next);
    setPhase('idle');
    setError('');
    setProgress(null);
    setDownloadedBytes(0);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let mounted = true;

    const runCheck = async () => {
      const result = await checkForUpdate();
      if (!mounted) return;
      if (result.updateAvailable && result.latest) offer(result.latest);
    };

    void runCheck();

    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') void runCheck();
    });

    // Manual "Check for Updates" bypasses "Later" and opens the modal.
    const unsubscribe = onUpdatePrompt(next => {
      dismissedTagRef.current = null;
      offer(next);
    });

    return () => {
      mounted = false;
      appState.remove();
      unsubscribe();
    };
  }, [offer]);

  const dismiss = useCallback(() => {
    if (phase === 'downloading' || phase === 'installing') return;
    if (releaseRef.current) dismissedTagRef.current = releaseRef.current.tag;
    setRelease(null);
    setPhase('idle');
    setError('');
  }, [phase]);

  const startUpdate = useCallback(async () => {
    const target = releaseRef.current;
    if (!target) return;
    setError('');
    try {
      let apkUri = downloadedRef.current?.tag === target.tag ? downloadedRef.current.uri : null;
      if (!apkUri) {
        setPhase('downloading');
        setProgress(0);
        setDownloadedBytes(0);
        apkUri = await downloadUpdateApk(target, update => {
          setProgress(update.percent);
          setDownloadedBytes(update.bytesWritten);
        });
        downloadedRef.current = { tag: target.tag, uri: apkUri };
      }
      setPhase('installing');
      await installUpdateApk(apkUri);
      setPhase('opened');
    } catch (caught) {
      const message = errorMessage(caught);
      devLog('[updater] update flow failed', message);
      setError(message);
      setPhase('error');
    }
  }, []);

  const openSettings = useCallback(async () => {
    try {
      await openInstallPermissionSettings();
    } catch (caught) {
      const message = errorMessage(caught);
      devLog('[updater] could not open settings', message);
      setError(`Could not open Android settings: ${message}`);
      setPhase('error');
    }
  }, []);

  if (Platform.OS !== 'android' || !release) return null;

  const currentVersion = getCurrentVersion();
  const busy = phase === 'downloading' || phase === 'installing';
  const notes = releaseNotesExcerpt(release.notes);
  const downloadedLabel = progress !== null ? `${progress}%` : mb(downloadedBytes);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={dismiss}>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal>
          <View style={styles.headerRow}>
            <View style={styles.iconCircle}>
              <Ionicons name="cloud-download-outline" size={24} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>New Version v{release.version} Available</Text>
              <Text style={styles.subtitle}>
                Installed: v{currentVersion} → Latest: v{release.version}
              </Text>
            </View>
          </View>

          {Boolean(notes) && (
            <ScrollView style={styles.notesBox} nestedScrollEnabled>
              <Text style={styles.notesText}>{notes}</Text>
            </ScrollView>
          )}

          {phase === 'downloading' && (
            <View style={styles.progressWrap}>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.max(4, progress ?? 0)}%` as `${number}%` },
                  ]}
                />
              </View>
              <Text style={styles.progressText}>
                Downloading update… {downloadedLabel}
                {progress === null ? '' : ` (${mb(downloadedBytes)})`}
              </Text>
              <Text style={styles.hint}>
                Keep the app open until the download finishes.
              </Text>
            </View>
          )}

          {phase === 'installing' && (
            <View style={styles.statusRow}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.statusText}>Opening Android installer…</Text>
            </View>
          )}

          {phase === 'opened' && (
            <View style={styles.successBox}>
              <Text style={styles.successTitle}>Installer opened</Text>
              <Text style={styles.successText}>
                Follow the Android prompt to finish updating. Your rides and chats stay signed in.
              </Text>
            </View>
          )}

          {phase === 'error' && (
            <View style={styles.errorBox}>
              <Text style={styles.errorTitle}>Update could not be installed</Text>
              <Text selectable style={styles.errorText}>
                {error}
              </Text>
              <Text style={styles.errorHint}>
                If Android blocked the installer, tap Open Settings and allow “Install unknown apps”
                for Dera Ride, then tap Retry.
              </Text>
            </View>
          )}

          <View style={styles.actions}>
            {(phase === 'idle' || phase === 'error') && (
              <Pressable
                onPress={() => void startUpdate()}
                accessibilityRole="button"
                accessibilityLabel={phase === 'error' ? 'Retry update' : 'Update Now'}
                style={[styles.button, styles.primary]}
              >
                <Text style={styles.primaryText}>
                  {phase === 'error' ? 'Retry' : 'Update Now'}
                </Text>
              </Pressable>
            )}

            {phase === 'opened' && (
              <Pressable
                onPress={() => void startUpdate()}
                accessibilityRole="button"
                accessibilityLabel="Open installer again"
                style={[styles.button, styles.primary]}
              >
                <Text style={styles.primaryText}>Open installer again</Text>
              </Pressable>
            )}

            {phase === 'error' && (
              <Pressable
                onPress={() => void openSettings()}
                accessibilityRole="button"
                accessibilityLabel="Open Android install settings"
                style={[styles.button, styles.secondary]}
              >
                <Text style={styles.secondaryText}>Open Settings</Text>
              </Pressable>
            )}

            {!busy && (
              <Pressable
                onPress={dismiss}
                accessibilityRole="button"
                accessibilityLabel={phase === 'idle' ? 'Later' : 'Close'}
                style={[styles.button, styles.ghost]}
              >
                <Text style={styles.ghostText}>{phase === 'idle' ? 'Later' : 'Close'}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: c.overlay,
      justifyContent: 'center',
      padding: 20,
    },
    card: {
      backgroundColor: c.card,
      borderRadius: 18,
      padding: 18,
      gap: 14,
      borderWidth: 1,
      borderColor: c.border,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    iconCircle: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      color: c.text,
      fontSize: 18,
      fontWeight: '800',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 12.5,
      marginTop: 3,
    },
    notesBox: {
      maxHeight: 150,
      backgroundColor: c.surface,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      padding: 10,
    },
    notesText: {
      color: c.text,
      fontSize: 12.5,
      lineHeight: 18,
    },
    progressWrap: {
      gap: 7,
    },
    progressTrack: {
      height: 10,
      borderRadius: 5,
      backgroundColor: c.primarySoft,
      overflow: 'hidden',
    },
    progressFill: {
      height: 10,
      borderRadius: 5,
      backgroundColor: c.primary,
    },
    progressText: {
      color: c.text,
      fontSize: 13,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    hint: {
      color: c.textMuted,
      fontSize: 11.5,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    statusText: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '600',
    },
    successBox: {
      backgroundColor: c.primarySoft,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.success,
      padding: 10,
      gap: 4,
    },
    successTitle: {
      color: c.success,
      fontSize: 13.5,
      fontWeight: '800',
    },
    successText: {
      color: c.text,
      fontSize: 12.5,
      lineHeight: 18,
    },
    errorBox: {
      backgroundColor: c.dangerSoft,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.danger,
      padding: 10,
      gap: 5,
    },
    errorTitle: {
      color: c.danger,
      fontSize: 13.5,
      fontWeight: '800',
    },
    errorText: {
      color: c.danger,
      fontSize: 12.5,
      lineHeight: 18,
    },
    errorHint: {
      color: c.danger,
      fontSize: 12,
      lineHeight: 17,
    },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    button: {
      flexGrow: 1,
      minWidth: 110,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primary: {
      backgroundColor: c.primary,
    },
    primaryText: {
      color: c.onPrimary,
      fontSize: 14,
      fontWeight: '800',
    },
    secondary: {
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.primary,
    },
    secondaryText: {
      color: c.primary,
      fontSize: 14,
      fontWeight: '800',
    },
    ghost: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    ghostText: {
      color: c.text,
      fontSize: 14,
      fontWeight: '700',
    },
  });
