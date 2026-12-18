import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { DriverScoreBadge } from '@/components/DriverScoreBadge';
import { DriverSoundSettings } from '@/components/DriverSoundSettings';
import { RealtimeDebugSettings } from '@/components/RealtimeDebugSettings';
import { UpdateSection } from '@/components/UpdateSection';
import { signOut } from '@/lib/auth';
import { useAuthStore } from '@/store/authStore';

export default function DriverProfile() {
  const profile = useAuthStore(s => s.profile);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={22} color="#0f172a" />
        </Pressable>
        <Text style={styles.title}>Driver profile</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.avatarCircle}>
          <Ionicons name="person" size={30} color="#1f8a70" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.name}>
            {profile?.full_name?.trim() || 'Driver'}
          </Text>
          <Text style={styles.phone}>{profile?.phone?.trim() || 'No phone added'}</Text>
          <Text style={styles.role}>Dera Ride driver</Text>
        </View>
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

      <Pressable
        onPress={() => router.push('/(driver)/dashboard')}
        accessibilityRole="button"
        accessibilityLabel="Back to dashboard"
        style={[styles.action, styles.secondary]}
      >
        <Ionicons name="speedometer-outline" size={18} color="#1f8a70" />
        <Text style={styles.secondaryText}>Back to dashboard</Text>
      </Pressable>

      <UpdateSection />
      <RealtimeDebugSettings />

      <Pressable
        onPress={async () => {
          await signOut();
          router.replace('/(auth)/login');
        }}
        accessibilityRole="button"
        accessibilityLabel="Sign out"
        style={[styles.action, styles.signOut]}
      >
        <Ionicons name="log-out-outline" size={18} color="#b91c1c" />
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  content: {
    padding: 20,
    paddingBottom: 40,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#eef2f6',
  },
  title: {
    color: '#0f172a',
    fontSize: 26,
    fontWeight: '800',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#e2e8f0',
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
  },
  scoreCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#e2e8f0',
    padding: 16,
    gap: 12,
  },
  avatarCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#e2f2ee',
  },
  name: {
    color: '#0f172a',
    fontSize: 20,
    fontWeight: '800',
  },
  phone: {
    color: '#475569',
    fontSize: 13.5,
    marginTop: 2,
  },
  role: {
    color: '#1f8a70',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 4,
  },
  sectionTitle: {
    width: '100%',
    color: '#0f172a',
    fontSize: 18,
    fontWeight: '800',
  },
  sectionHint: {
    width: '100%',
    color: '#64748b',
    fontSize: 12.5,
    lineHeight: 18,
    marginTop: -4,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 14,
    borderRadius: 12,
  },
  secondary: {
    backgroundColor: '#eef7f4',
    borderWidth: 1,
    borderColor: '#1f8a70',
  },
  secondaryText: {
    color: '#1f8a70',
    fontSize: 14.5,
    fontWeight: '800',
  },
  signOut: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fca5a5',
  },
  signOutText: {
    color: '#b91c1c',
    fontSize: 14.5,
    fontWeight: '800',
  },
});
