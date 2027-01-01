import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomTabBar, useTabBarSpace } from '@/components/BottomTabBar';
import { DriverScoreBadge } from '@/components/DriverScoreBadge';
import { DriverSoundSettings } from '@/components/DriverSoundSettings';
import { EmergencyContactSetting } from '@/components/EmergencyContactSetting';
import { FloatingCarMenu } from '@/components/FloatingCarMenu';
import { ImagePreviewModal } from '@/components/ImagePreviewModal';
import { InviteFriendsModal } from '@/components/InviteFriendsModal';
import { NotificationSetting } from '@/components/NotificationSetting';
import { PhotoUploadStatus } from '@/components/PhotoUploadStatus';
import { ProfileSettingsModal } from '@/components/ProfileSettingsModal';
import { RealtimeDebugSettings } from '@/components/RealtimeDebugSettings';
import { SkeletonBlock } from '@/components/Skeleton';
import { ThemePicker } from '@/components/ThemePicker';
import { UpdateSection } from '@/components/UpdateSection';
import { useAvatarUpload } from '@/hooks/useAvatarUpload';
import { storePendingFavouriteDrop } from '@/lib/favourites';
import { signOut } from '@/lib/auth';
import { devLog } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

type DriverCar = {
  car_model: string | null;
  car_year: number | null;
  car_color: string | null;
  number_plate: string | null;
  car_photo_url: string | null;
  avg_rating: number | string | null;
  is_online: boolean | null;
};

export default function DriverProfile() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const profile = useAuthStore(s => s.profile);
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const [car, setCar] = useState<DriverCar | null>(null);
  const [loadingCar, setLoadingCar] = useState(true);
  const [preview, setPreview] = useState<{ uri: string; title: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const upload = useAvatarUpload(profile?.id, profile?.avatar_url || '');
  const avatar = upload.previewUri || upload.avatarUrl;

  useEffect(() => {
    if (!profile?.id) {
      setLoadingCar(false);
      return;
    }
    let active = true;
    void supabase
      .from('driver_profiles')
      .select('car_model,car_year,car_color,number_plate,car_photo_url,avg_rating,is_online')
      .eq('user_id', profile.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) devLog('[driver-profile] car details failed', error.message);
        setCar((data as DriverCar | null) ?? null);
        setLoadingCar(false);
      });
    return () => {
      active = false;
    };
  }, [profile?.id]);

  const ratingValue = Number(car?.avg_rating);

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 18, paddingBottom: tabSpace + 26 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.kicker}>DERA RIDE · DRIVER</Text>
            <Text style={styles.title}>Profile & Settings</Text>
          </View>
          <View style={[styles.statusBadge, car?.is_online && styles.statusBadgeOnline]}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: car?.is_online ? colors.success : colors.textMuted },
              ]}
            />
            <Text
              style={[
                styles.statusBadgeText,
                { color: car?.is_online ? colors.primary : colors.textMuted },
              ]}
            >
              {car?.is_online ? 'ONLINE' : 'OFFLINE'}
            </Text>
          </View>
        </View>

        <View style={styles.profileCard}>
          <View style={styles.profileTopRow}>
          {avatar ? (
            <Pressable
              onPress={() => setPreview({ uri: avatar, title: 'Driver photo' })}
              accessibilityRole="imagebutton"
              accessibilityLabel="View driver photo"
            >
              <Image source={{ uri: avatar }} style={styles.avatar} />
            </Pressable>
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Ionicons name="person" size={30} color={colors.primary} />
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.name}>
              {profile?.full_name?.trim() || 'Driver'}
            </Text>
            <Text style={styles.phone}>{profile?.phone?.trim() || 'No phone added'}</Text>
            <View style={styles.roleBadge}>
              <Ionicons name="car-sport-outline" size={12} color={colors.primary} />
              <Text style={styles.roleBadgeText}>Dera Ride driver</Text>
            </View>
          </View>
          </View>
        <View style={styles.profileActions}>
          <Pressable
            onPress={() => setSettingsOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Open profile settings"
            style={styles.profileActionBtn}
          >
            <Ionicons name="settings-outline" size={15} color={colors.primary} />
            <Text style={styles.profileActionText}>Profile Settings</Text>
          </Pressable>
          <Pressable
            onPress={upload.choosePhoto}
            disabled={upload.status === 'uploading'}
            accessibilityRole="button"
            accessibilityLabel={avatar ? 'Change driver photo' : 'Add driver photo'}
            style={[styles.profileActionBtn, upload.status === 'uploading' && styles.disabledBtn]}
          >
            <Ionicons name="camera-outline" size={15} color={colors.primary} />
            <Text style={styles.profileActionText}>
              {avatar ? 'Change photo' : 'Add photo'}
            </Text>
          </Pressable>
        </View>
        <PhotoUploadStatus
          status={upload.status}
          progress={upload.progress}
          uploadedName={upload.uploadedName}
          errorMessage={upload.errorMessage}
          stage={upload.stage}
          onRetry={upload.retry}
        />
        </View>

        <View style={styles.carCard}>
          <View style={styles.cardHeaderRow}>
            <View style={[styles.cardIcon, { backgroundColor: colors.primarySoft }]}>
              <Ionicons name="car-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Your car</Text>
              <Text style={styles.cardHint}>Vehicle details shown to customers on discovery.</Text>
            </View>
            {Number.isFinite(ratingValue) ? (
              <View style={styles.ratingPill}>
                <Ionicons name="star" size={12} color={colors.warning} />
                <Text style={styles.ratingText}>{ratingValue.toFixed(1)}</Text>
              </View>
            ) : null}
          </View>

          {loadingCar ? (
            <View style={styles.carSkeleton} accessibilityLabel="Loading car details">
              <SkeletonBlock width={108} height={82} radius={14} />
              <View style={styles.carSkeletonLines}>
                <SkeletonBlock width="72%" height={15} />
                <SkeletonBlock width="48%" height={12} />
                <SkeletonBlock width={64} height={20} radius={8} />
              </View>
            </View>
          ) : car ? (
            <View style={styles.carBody}>
              <Pressable
                disabled={!car.car_photo_url}
                onPress={() =>
                  car.car_photo_url &&
                  setPreview({
                    uri: car.car_photo_url,
                    title: [car.car_model, car.car_color].filter(Boolean).join(' · ') || 'Car photo',
                  })
                }
                accessibilityRole="imagebutton"
                accessibilityLabel="View car photo"
                style={styles.carPhotoBtn}
              >
                {car.car_photo_url ? (
                  <Image source={{ uri: car.car_photo_url }} style={styles.carPhoto} />
                ) : (
                  <View style={[styles.carPhoto, styles.carPhotoFallback]}>
                    <Ionicons name="car-sport-outline" size={26} color={colors.primary} />
                  </View>
                )}
                {car.car_photo_url ? (
                  <View style={styles.carPhotoZoom}>
                    <Ionicons name="expand-outline" size={12} color={colors.onDark} />
                  </View>
                ) : null}
              </Pressable>
              <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                <Text style={styles.carModel}>
                  {car.car_model || 'Car'}
                  {car.car_year ? ` · ${car.car_year}` : ''}
                </Text>
                <Text style={styles.carMeta}>{car.car_color || 'Colour not set'}</Text>
                {car.number_plate ? (
                  <View style={styles.plateChip}>
                    <Text style={styles.plateText}>{car.number_plate}</Text>
                  </View>
                ) : null}
                <Text style={styles.carHintSmall}>Tap the car photo to enlarge</Text>
              </View>
            </View>
          ) : (
            <Text style={styles.emptyCarText}>
              No car details yet. Complete driver setup to add your vehicle and photos.
            </Text>
          )}
        </View>

        <View style={styles.quickActions}>
          <Pressable
            onPress={() => setInviteOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Invite friends to Dera Ride"
            style={styles.quickAction}
          >
            <View style={[styles.quickIcon, { backgroundColor: colors.accentSoft }]}>
              <Ionicons name="share-social-outline" size={19} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quickTitle}>Invite friends</Text>
              <Text style={styles.quickHint}>Share the latest APK download link</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
          <View style={styles.quickDivider} />
          <Pressable
            onPress={() => router.push('/(driver)/earnings')}
            accessibilityRole="button"
            accessibilityLabel="Open earnings"
            style={styles.quickAction}
          >
            <View style={[styles.quickIcon, { backgroundColor: colors.primarySoft }]}>
              <Ionicons name="wallet-outline" size={19} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quickTitle}>Earnings</Text>
              <Text style={styles.quickHint}>Completed trips and agreed fares</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
          <View style={styles.quickDivider} />
          <Pressable
            onPress={() => router.push('/(driver)/dashboard')}
            accessibilityRole="button"
            accessibilityLabel="Back to dashboard"
            style={styles.quickAction}
          >
            <View style={[styles.quickIcon, { backgroundColor: colors.accentSoft }]}>
              <Ionicons name="speedometer-outline" size={19} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quickTitle}>Driver dashboard</Text>
              <Text style={styles.quickHint}>Go online and manage ride requests</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
        </View>

        <View style={styles.scoreCard}>
          <Text style={styles.sectionTitle}>Your scoreboard</Text>
          <Text style={styles.sectionHint}>
            Customers rate you after every completed ride. Your average and review history are shown
            below.
          </Text>
          <DriverScoreBadge driverId={profile?.id ?? null} showReviews />
        </View>

        <DriverSoundSettings />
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
          style={styles.signOut}
        >
          <Ionicons name="log-out-outline" size={18} color={colors.danger} />
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
      </ScrollView>

      <BottomTabBar role="driver" active="profile" />
      <FloatingCarMenu
        role="driver"
        userId={profile?.id}
        onPickDrop={place => {
          if (profile?.id) void storePendingFavouriteDrop(profile.id, place);
        }}
      />
      <ProfileSettingsModal
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        roleLabel="Driver"
      />
      <InviteFriendsModal visible={inviteOpen} onClose={() => setInviteOpen(false)} />

      <ImagePreviewModal
        visible={Boolean(preview)}
        uri={preview?.uri ?? null}
        title={preview?.title}
        onClose={() => setPreview(null)}
      />
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    root: {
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
      gap: 10,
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
    statusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    statusBadgeOnline: {
      backgroundColor: c.primarySoft,
      borderColor: c.primary,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    statusBadgeText: {
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 0.6,
    },
    profileCard: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      padding: 15,
      gap: 11,
      shadowColor: c.shadow,
      shadowOpacity: 0.07,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 3,
    },
    profileTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 13,
    },
    avatar: {
      width: 66,
      height: 66,
      borderRadius: 33,
      backgroundColor: c.primarySoft,
    },
    avatarFallback: {
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: c.border,
    },
    name: {
      color: c.text,
      fontSize: 20,
      fontWeight: '900',
    },
    phone: {
      color: c.textMuted,
      fontSize: 13.5,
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
    carCard: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      padding: 15,
      gap: 12,
      shadowColor: c.shadow,
      shadowOpacity: 0.07,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 3,
    },
    cardHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    cardIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardTitle: {
      color: c.text,
      fontSize: 16.5,
      fontWeight: '800',
    },
    cardHint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
      marginTop: 1,
    },
    ratingPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.warningSoft,
      borderRadius: 9,
      paddingHorizontal: 7,
      paddingVertical: 4,
    },
    ratingText: {
      color: c.warning,
      fontSize: 12,
      fontWeight: '800',
    },
    loadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 8,
    },
    carSkeleton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      height: 82,
    },
    carSkeletonLines: {
      flex: 1,
      gap: 8,
    },
    profileActions: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 2,
    },
    profileActionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 10,
      paddingHorizontal: 8,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.border,
    },
    profileActionText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
    disabledBtn: {
      opacity: 0.65,
    },
    carBody: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    carPhotoBtn: {
      width: 108,
      height: 82,
      borderRadius: 14,
      overflow: 'hidden',
    },
    carPhoto: {
      width: '100%',
      height: '100%',
      backgroundColor: c.primarySoft,
    },
    carPhotoFallback: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    carPhotoZoom: {
      position: 'absolute',
      right: 5,
      bottom: 5,
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.overlay,
    },
    carModel: {
      color: c.text,
      fontSize: 15,
      fontWeight: '800',
    },
    carMeta: {
      color: c.textMuted,
      fontSize: 12.5,
    },
    plateChip: {
      alignSelf: 'flex-start',
      backgroundColor: c.surface,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    plateText: {
      color: c.text,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 1,
    },
    carHintSmall: {
      color: c.textMuted,
      fontSize: 10.5,
    },
    emptyCarText: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
    },
    quickActions: {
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
    quickAction: {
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
    scoreCard: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      padding: 15,
      gap: 10,
    },
    sectionTitle: {
      color: c.text,
      fontSize: 18,
      fontWeight: '800',
    },
    sectionHint: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: -4,
    },
    signOut: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      paddingVertical: 14,
      borderRadius: 14,
      backgroundColor: c.dangerSoft,
      borderWidth: 1,
      borderColor: c.danger,
    },
    signOutText: {
      color: c.danger,
      fontSize: 14.5,
      fontWeight: '800',
    },
  });
