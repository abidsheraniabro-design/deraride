import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/lib/theme';
import type { AvatarUploadStatus } from '@/hooks/useAvatarUpload';

/** Progress bar + persistent retry / auto-hiding success pill for photo uploads. */
export function PhotoUploadStatus({
  status,
  progress,
  uploadedName,
  errorMessage,
  stage,
  onRetry,
}: {
  status: AvatarUploadStatus;
  progress: number;
  uploadedName: string;
  errorMessage: string;
  stage: string;
  onRetry: () => void;
}) {
  const { colors } = useTheme();
  const styles = StyleSheet.create({
    wrap: {
      gap: 7,
    },
    progressRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    progressLabel: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '700',
      flex: 1,
    },
    progressPercent: {
      color: colors.primary,
      fontSize: 13,
      fontWeight: '900',
    },
    track: {
      height: 8,
      borderRadius: 5,
      backgroundColor: colors.primarySoft,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    fill: {
      height: '100%',
      borderRadius: 5,
      backgroundColor: colors.primary,
    },
    doneRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    doneText: {
      color: colors.success,
      fontSize: 13,
      fontWeight: '900',
    },
    filePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: colors.success,
      borderRadius: 10,
      paddingHorizontal: 9,
      paddingVertical: 4,
      flexShrink: 1,
    },
    filePillText: {
      color: colors.onPrimary,
      fontSize: 11,
      fontWeight: '800',
      flexShrink: 1,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: colors.dangerSoft,
      borderWidth: 1,
      borderColor: colors.danger,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 9,
    },
    errorText: {
      color: colors.danger,
      fontSize: 12.5,
      fontWeight: '800',
      flexShrink: 1,
    },
    retryText: {
      color: colors.danger,
      fontSize: 11.5,
      fontWeight: '900',
      textDecorationLine: 'underline',
    },
  });

  if (status === 'uploading') {
    const percent = Math.max(0, Math.min(100, Math.round(progress)));
    return (
      <View style={styles.wrap} accessibilityLiveRegion="polite">
        <View style={styles.progressRow}>
          <Text style={styles.progressLabel} numberOfLines={1}>
            {stage || 'Uploading photo…'}
          </Text>
          <Text style={styles.progressPercent}>{percent}%</Text>
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
      </View>
    );
  }

  if (status === 'success') {
    return (
      <View style={styles.wrap} accessibilityLiveRegion="polite">
        <View style={styles.doneRow}>
          <Text style={styles.doneText}>Done ✓</Text>
          <View style={styles.filePill}>
            <Ionicons name="checkmark-circle" size={12} color={colors.onPrimary} />
            <Text style={styles.filePillText} numberOfLines={1}>
              ✓ Uploaded: {uploadedName || 'photo.jpg'}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  if (status === 'error') {
    return (
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel="Upload failed, retry"
        style={styles.errorBox}
      >
        <Ionicons name="alert-circle-outline" size={17} color={colors.danger} />
        <Text style={styles.errorText} numberOfLines={2}>
          Upload failed{errorMessage ? ` — ${errorMessage}` : ''}
        </Text>
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    );
  }

  return null;
}
