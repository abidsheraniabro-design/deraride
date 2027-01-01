import { useState } from 'react';
import {
  Alert,
  Clipboard,
  Modal,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  buildInviteMessage,
  getLatestApkUrl,
  invitePlatformNote,
} from '@/lib/appLinks';
import { useTheme } from '@/lib/theme';

export function InviteFriendsModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemoStyles(colors);
  const [copied, setCopied] = useState(false);
  const url = getLatestApkUrl();

  async function shareInvite() {
    try {
      await Share.share(
        { title: 'Invite friends to Dera Ride', message: buildInviteMessage() },
        { dialogTitle: 'Invite friends to Dera Ride' },
      );
    } catch (error) {
      Alert.alert(
        'Could not share',
        error instanceof Error ? error.message : 'Please copy the link instead.',
      );
    }
  }

  function copyLink() {
    try {
      Clipboard.setString(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      Alert.alert('Copy link', 'Could not copy automatically. Long-press the link to copy it.');
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close invite sheet" />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <View style={styles.iconWrap}>
              <Ionicons name="share-social-outline" size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.title}>Invite friends to Dera Ride</Text>
              <Text style={styles.subtitle}>Share the latest Android APK download link.</Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={18} color={colors.text} />
            </Pressable>
          </View>

          <View style={styles.linkBox}>
            <Ionicons name="link-outline" size={15} color={colors.primary} />
            <Text selectable style={styles.linkText} numberOfLines={2}>
              {url}
            </Text>
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              onPress={shareInvite}
              accessibilityRole="button"
              accessibilityLabel="Share Dera Ride link"
              style={[styles.actionBtn, { backgroundColor: colors.primary }]}
            >
              <Ionicons name="share-outline" size={17} color={colors.onPrimary} />
              <Text style={[styles.actionText, { color: colors.onPrimary }]}>Share</Text>
            </Pressable>
            <Pressable
              onPress={copyLink}
              accessibilityRole="button"
              accessibilityLabel="Copy Dera Ride download link"
              style={[styles.actionBtn, styles.copyBtn]}
            >
              <Ionicons
                name={copied ? 'checkmark-circle' : 'copy-outline'}
                size={17}
                color={colors.primary}
              />
              <Text style={styles.actionText}>{copied ? 'Copied ✓' : 'Copy Link'}</Text>
            </Pressable>
          </View>

          <Text style={styles.note}>{invitePlatformNote(Platform.OS)}</Text>
        </View>
      </View>
    </Modal>
  );
}

function useMemoStyles(c: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: c.overlay,
    },
    sheet: {
      backgroundColor: c.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 18,
      paddingTop: 10,
      gap: 14,
    },
    handle: {
      alignSelf: 'center',
      width: 42,
      height: 4,
      borderRadius: 3,
      backgroundColor: c.border,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    title: {
      color: c.text,
      fontSize: 17,
      fontWeight: '900',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 12,
      marginTop: 2,
    },
    closeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    linkBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.inputBg,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 13,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    linkText: {
      flex: 1,
      color: c.text,
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 17,
    },
    actionsRow: {
      flexDirection: 'row',
      gap: 10,
    },
    actionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      paddingVertical: 13,
      borderRadius: 14,
    },
    copyBtn: {
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.primary,
    },
    actionText: {
      color: c.primary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    note: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
    },
  });
}
