import { devLog } from '@/lib/logger';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  findNodeHandle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomTabBar, useTabBarSpace } from '@/components/BottomTabBar';
import { EmergencyContactSetting } from '@/components/EmergencyContactSetting';
import { FloatingCarMenu } from '@/components/FloatingCarMenu';
import { InviteFriendsModal } from '@/components/InviteFriendsModal';
import { NotificationSetting } from '@/components/NotificationSetting';
import { PhotoUploadStatus } from '@/components/PhotoUploadStatus';
import { ProfileSettingsModal } from '@/components/ProfileSettingsModal';
import { RealtimeDebugSettings } from '@/components/RealtimeDebugSettings';
import { SkeletonBlock, SkeletonCard } from '@/components/Skeleton';
import { ThemePicker } from '@/components/ThemePicker';
import { UpdateSection } from '@/components/UpdateSection';
import { useAvatarUpload } from '@/hooks/useAvatarUpload';
import { signOut } from '@/lib/auth';
import { isValidPakistaniMobile, normalizePhoneInput } from '@/lib/contact';
import { storePendingFavouriteDrop } from '@/lib/favourites';
import { describeError, withRetry } from '@/lib/network';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

const AVATAR_CARD_SKELETON_HEIGHT = 196;

export default function Profile() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { setup } = useLocalSearchParams<{ setup?: string }>();
  const profile = useAuthStore(s => s.profile);
  const profileStatus = useAuthStore(s => s.profileStatus);
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const scrollRef = useRef<ScrollView>(null);
  const phoneRef = useRef<TextInput>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSetup = setup === '1' || setup === 'true';
  const [phone, setPhone] = useState(profile?.phone || '');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const upload = useAvatarUpload(profile?.id, profile?.avatar_url || '');
  const avatar = upload.previewUri || upload.avatarUrl;
  const phoneValid = isValidPakistaniMobile(phone);

  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  function scrollPhoneAboveKeyboard() {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(phoneRef.current);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 140, true);
      }
    }, 280);
  }

  useEffect(() => {
    setPhone(profile?.phone || '');
    // Only re-sync when the profile row changes, never while the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  function reportFailure(label: string, error: unknown) {
    const detail = describeError(error);
    devLog(`[customer-profile] ${label} full error:`, error);
    setErrorMessage(`${label}: ${detail}`);
    setStage('');
    Alert.alert(label, detail);
  }

  async function saveSetup() {
    if (!profile || busy) return;
    setPhoneTouched(true);
    if (!phoneValid) {
      Alert.alert(
        'Phone number required',
        'Enter a valid Pakistani mobile number: 03XXXXXXXXX or +92XXXXXXXXXX.',
      );
      return;
    }
    if (upload.status === 'uploading') {
      Alert.alert('Photo uploading', 'Wait for the photo upload to finish.');
      return;
    }
    if (!upload.avatarUrl) {
      Alert.alert(
        'Profile photo required',
        'Add a profile photo (camera or gallery) so your driver can recognise you.',
      );
      return;
    }
    setBusy(true);
    setErrorMessage('');
    setStage('Saving profile…');
    try {
      const cleanPhone = normalizePhoneInput(phone);
      await withRetry('Profile save', async () => {
        const { error } = await supabase
          .from('profiles')
          .update({ phone: cleanPhone, avatar_url: upload.avatarUrl || null })
          .eq('id', profile.id);
        if (error) throw error;
        return true;
      });
      devLog('[customer-profile] Profile save ok', {
        phone: cleanPhone,
        hasAvatar: Boolean(upload.avatarUrl),
      });
      setPhone(cleanPhone);
      await useAuthStore.getState().refresh();
      setStage('');
      router.replace('/(customer)/home');
    } catch (error) {
      reportFailure('Profile save failed', error);
    } finally {
      setBusy(false);
    }
  }

  const profileLoading = !profile && (profileStatus === 'loading' || profileStatus === 'idle');

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        ref={scrollRef}
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 18, paddingBottom: isSetup ? insets.bottom + 30 : tabSpace + 26 },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        onScrollBeginDrag={Keyboard.dismiss}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          {!isSetup ? (
            <View style={styles.avatarSmallWrap}>
              {avatar ? (
                <Image source={{ uri: avatar }} style={styles.avatarSmall} />
              ) : (
                <Ionicons name="person" size={20} color={colors.primary} />
              )}
            </View>
          ) : null}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.kicker}>DERA RIDE · CUSTOMER</Text>
            <Text style={styles.title}>{isSetup ? 'Complete your profile' : 'Profile & Settings'}</Text>
          </View>
        </View>

        {isSetup && (
          <Text style={styles.setupHint}>
            Your phone number and photo are shared with your driver so they can reach you and
            recognise you at pickup. Both are required before booking.
          </Text>
        )}

        {!isSetup ? (
          <View style={styles.quickLinks}>
            <Pressable
              onPress={() => router.push('/(customer)/history')}
              accessibilityRole="button"
              accessibilityLabel="Open ride history"
              style={styles.quickLink}
            >
              <View style={[styles.quickIcon, { backgroundColor: colors.primarySoft }]}>
                <Ionicons name="time-outline" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickTitle}>Ride history</Text>
                <Text style={styles.quickHint}>Completed and cancelled rides</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
            <View style={styles.quickDivider} />
            <Pressable
              onPress={() => router.push('/(customer)/discovery')}
              accessibilityRole="button"
              accessibilityLabel="Find nearby drivers"
              style={styles.quickLink}
            >
              <View style={[styles.quickIcon, { backgroundColor: colors.accentSoft }]}>
                <Ionicons name="car-sport-outline" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickTitle}>Drivers near you</Text>
                <Text style={styles.quickHint}>Online drivers and their cars</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
            <View style={styles.quickDivider} />
            <Pressable
              onPress={() => setInviteOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Invite friends to Dera Ride"
              style={styles.quickLink}
            >
              <View style={[styles.quickIcon, { backgroundColor: colors.accentSoft }]}>
                <Ionicons name="share-social-outline" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickTitle}>Invite friends</Text>
                <Text style={styles.quickHint}>Share the latest APK download link</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          </View>
        ) : null}

        {profileLoading && !isSetup ? (
          <SkeletonCard height={AVATAR_CARD_SKELETON_HEIGHT} style={styles.skeletonCard}>
            <View style={styles.skeletonTop}>
              <SkeletonBlock width={78} height={78} radius={39} />
              <View style={styles.skeletonLines}>
                <SkeletonBlock width="72%" height={18} />
                <SkeletonBlock width="52%" height={12} />
                <SkeletonBlock width="44%" height={20} radius={9} />
              </View>
            </View>
            <SkeletonBlock height={42} radius={13} />
            <SkeletonBlock height={40} radius={13} />
          </SkeletonCard>
        ) : isSetup ? (
          <View style={styles.profileCard}>
            <View style={styles.profileTopRow}>
              {avatar ? (
                <Image source={{ uri: avatar }} style={styles.avatar} />
              ) : (
                <View style={[styles.avatar, styles.avatarEmpty]}>
                  <Ionicons name="person-outline" size={30} color={colors.textMuted} />
                  <Text style={styles.avatarEmptyText}>No photo</Text>
                </View>
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={styles.name}>
                  {profile?.full_name?.trim() || 'Dera Ride customer'}
                </Text>
                <Text numberOfLines={1} style={styles.phoneLabel}>
                  {profile?.phone?.trim() || 'No phone added yet'}
                </Text>
                <View style={styles.roleBadge}>
                  <Ionicons name="shield-checkmark-outline" size={12} color={colors.primary} />
                  <Text style={styles.roleBadgeText}>Customer account</Text>
                </View>
              </View>
            </View>

            <Pressable
              onPress={upload.choosePhoto}
              disabled={upload.status === 'uploading' || busy}
              accessibilityRole="button"
              accessibilityLabel={avatar ? 'Change profile photo' : 'Add profile photo'}
              style={[styles.photoBtn, (upload.status === 'uploading' || busy) && styles.disabled]}
            >
              <Ionicons name="camera-outline" size={17} color={colors.primary} />
              <Text style={styles.photoBtnText}>
                {avatar ? 'Change Profile Photo (Camera / Gallery)' : 'Add Profile Photo (Camera / Gallery) *'}
              </Text>
            </Pressable>
            <PhotoUploadStatus
              status={upload.status}
              progress={upload.progress}
              uploadedName={upload.uploadedName}
              errorMessage={upload.errorMessage}
              stage={upload.stage}
              onRetry={upload.retry}
            />

            {Boolean(errorMessage) && (
              <View style={styles.errorBox}>
                <Text style={styles.errorTitle}>Photo / profile update failed</Text>
                <Text selectable style={styles.errorText}>
                  {errorMessage}
                </Text>
              </View>
            )}

            <Text style={styles.label}>Phone number *</Text>
            <TextInput
              ref={phoneRef}
              value={phone}
              onChangeText={value => {
                setPhone(value);
                if (!phoneTouched && value.length > 0) setPhoneTouched(true);
              }}
              onFocus={scrollPhoneAboveKeyboard}
              onBlur={() => setPhoneTouched(true)}
              placeholder="03XXXXXXXXX or +92XXXXXXXXXX"
              placeholderTextColor={colors.textMuted}
              keyboardType="phone-pad"
              autoComplete="tel"
              style={[styles.input, phoneTouched && !phoneValid && styles.inputInvalid]}
            />
            <Text style={[styles.helper, phoneTouched && !phoneValid && { color: colors.danger }]}>
              {phoneTouched && !phoneValid
                ? 'Enter a valid Pakistani mobile number (03XXXXXXXXX or +92XXXXXXXXXX).'
                : 'Pakistani mobile format: 03XXXXXXXXX or +92XXXXXXXXXX.'}
            </Text>

            <Pressable
              onPress={() => void saveSetup()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Save and continue"
              style={[styles.saveBtn, busy && styles.disabled]}
            >
              <Ionicons name="checkmark-circle-outline" size={18} color={colors.onPrimary} />
              <Text style={styles.saveBtnText}>
                {busy && stage === 'Saving profile…' ? 'Saving profile…' : 'Save & continue'}
              </Text>
            </Pressable>
          </View>
        ) : profile ? (
          <View style={styles.profileCard}>
            <View style={styles.profileTopRow}>
              {avatar ? (
                <Image source={{ uri: avatar }} style={styles.avatar} />
              ) : (
                <View style={[styles.avatar, styles.avatarEmpty]}>
                  <Ionicons name="person-outline" size={30} color={colors.textMuted} />
                  <Text style={styles.avatarEmptyText}>No photo</Text>
                </View>
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={styles.name}>
                  {profile.full_name?.trim() || 'Dera Ride customer'}
                </Text>
                <Text numberOfLines={1} style={styles.phoneLabel}>
                  {profile.phone?.trim() || 'No phone added yet'}
                </Text>
                <View style={styles.roleBadge}>
                  <Ionicons name="shield-checkmark-outline" size={12} color={colors.primary} />
                  <Text style={styles.roleBadgeText}>Customer account</Text>
                </View>
              </View>
            </View>

            <Pressable
              onPress={upload.choosePhoto}
              disabled={upload.status === 'uploading'}
              accessibilityRole="button"
              accessibilityLabel={avatar ? 'Change profile photo' : 'Add profile photo'}
              style={[styles.photoBtn, upload.status === 'uploading' && styles.disabled]}
            >
              <Ionicons name="camera-outline" size={17} color={colors.primary} />
              <Text style={styles.photoBtnText}>
                {avatar ? 'Change Profile Photo (Camera / Gallery)' : 'Add Profile Photo (Camera / Gallery)'}
              </Text>
            </Pressable>
            <PhotoUploadStatus
              status={upload.status}
              progress={upload.progress}
              uploadedName={upload.uploadedName}
              errorMessage={upload.errorMessage}
              stage={upload.stage}
              onRetry={upload.retry}
            />

            <Pressable
              onPress={() => setSettingsOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Open profile settings to change phone number"
              style={styles.quickLink}
            >
              <View style={[styles.quickIcon, { backgroundColor: colors.primarySoft }]}>
                <Ionicons name="settings-outline" size={19} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickTitle}>Profile Settings</Text>
                <Text style={styles.quickHint}>Edit phone number in a dedicated screen</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          </View>
        ) : (
          <View style={styles.profileCard}>
            <Text style={styles.phoneLabel}>Profile unavailable. Check your connection and try again.</Text>
            <Pressable
              onPress={() => void useAuthStore.getState().refresh()}
              accessibilityRole="button"
              accessibilityLabel="Retry loading profile"
              style={styles.saveBtn}
            >
              <Text style={styles.saveBtnText}>Retry</Text>
            </Pressable>
          </View>
        )}

        {!isSetup ? (
          <>
            <ThemePicker />
            <UpdateSection />
            <NotificationSetting />
            <EmergencyContactSetting />
            <RealtimeDebugSettings />

            <Pressable
              onPress={async () => {
                await signOut();
                router.replace('/(auth)/login');
              }}
              accessibilityRole="button"
              accessibilityLabel="Sign out"
              style={styles.signOutBtn}
            >
              <Ionicons name="log-out-outline" size={17} color={colors.danger} />
              <Text style={styles.signOutText}>Sign out</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>

      {!isSetup ? <BottomTabBar role="customer" active="profile" /> : null}
      {!isSetup ? (
        <FloatingCarMenu
          role="customer"
          userId={profile?.id}
          onPickDrop={place => {
            // Persist for Home to apply when the booking form mounts/focuses.
            if (profile?.id) void storePendingFavouriteDrop(profile.id, place);
          }}
        />
      ) : null}

      <ProfileSettingsModal
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        roleLabel="Customer"
      />
      <InviteFriendsModal visible={inviteOpen} onClose={() => setInviteOpen(false)} />
    </KeyboardAvoidingView>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    flex: {
      flex: 1,
      backgroundColor: c.background,
    },
    screen: {
      flex: 1,
      backgroundColor: c.background,
    },
    content: {
      paddingHorizontal: 18,
      gap: 14,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
    },
    avatarSmallWrap: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: c.border,
    },
    avatarSmall: {
      width: '100%',
      height: '100%',
    },
    kicker: {
      color: c.primary,
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 1,
    },
    title: {
      color: c.text,
      fontSize: 26,
      fontWeight: '900',
      letterSpacing: -0.5,
      marginTop: 2,
    },
    setupHint: {
      color: c.textMuted,
      fontSize: 13,
      lineHeight: 19,
    },
    quickLinks: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 12,
      shadowColor: c.shadow,
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    quickLink: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      paddingVertical: 12,
    },
    quickIcon: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
    },
    quickTitle: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    quickHint: {
      color: c.textMuted,
      fontSize: 11.5,
      marginTop: 2,
    },
    quickDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.border,
    },
    profileCard: {
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      padding: 15,
      gap: 10,
      shadowColor: c.shadow,
      shadowOpacity: 0.07,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 3,
    },
    skeletonCard: {
      justifyContent: 'center',
      gap: 12,
    },
    skeletonTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 13,
    },
    skeletonLines: {
      flex: 1,
      gap: 8,
    },
    profileTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 13,
    },
    avatar: {
      width: 78,
      height: 78,
      borderRadius: 39,
      backgroundColor: c.primarySoft,
    },
    avatarEmpty: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    avatarEmptyText: {
      color: c.textMuted,
      fontSize: 10.5,
    },
    name: {
      color: c.text,
      fontSize: 19,
      fontWeight: '900',
    },
    phoneLabel: {
      color: c.textMuted,
      fontSize: 13,
      marginTop: 2,
    },
    roleBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 4,
      backgroundColor: c.primarySoft,
      borderRadius: 9,
      paddingHorizontal: 7,
      paddingVertical: 3,
      marginTop: 6,
    },
    roleBadgeText: {
      color: c.primary,
      fontSize: 10.5,
      fontWeight: '800',
    },
    photoBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      padding: 13,
      backgroundColor: c.primarySoft,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: c.border,
    },
    photoBtnText: {
      color: c.primary,
      textAlign: 'center',
      fontWeight: '800',
      fontSize: 13,
    },
    errorBox: {
      padding: 12,
      borderRadius: 12,
      backgroundColor: c.dangerSoft,
      borderWidth: 1,
      borderColor: c.danger,
    },
    errorTitle: {
      color: c.danger,
      fontWeight: '800',
      marginBottom: 4,
    },
    errorText: {
      color: c.danger,
      fontSize: 12.5,
      lineHeight: 18,
    },
    label: {
      fontWeight: '800',
      color: c.text,
      fontSize: 13,
      marginTop: 2,
    },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
      borderRadius: 12,
      backgroundColor: c.inputBg,
      color: c.text,
      fontSize: 15,
    },
    inputInvalid: {
      borderColor: c.danger,
    },
    helper: {
      color: c.textMuted,
      fontSize: 12,
      marginTop: -4,
    },
    saveBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      padding: 14,
      backgroundColor: c.primary,
      borderRadius: 14,
      marginTop: 4,
    },
    saveBtnText: {
      color: c.onPrimary,
      textAlign: 'center',
      fontWeight: '800',
      fontSize: 14.5,
    },
    disabled: {
      opacity: 0.65,
    },
    signOutBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      padding: 14,
      backgroundColor: c.dangerSoft,
      borderWidth: 1,
      borderColor: c.danger,
      borderRadius: 14,
    },
    signOutText: {
      color: c.danger,
      fontWeight: '800',
      fontSize: 14,
    },
  });
