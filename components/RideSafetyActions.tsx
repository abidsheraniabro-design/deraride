import { useMemo } from 'react';
import { Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { buildRideShareMessage, type RideDriverSummary } from '@/lib/rideShare';
import {
  loadEmergencyContact,
  openEmergencyDialer,
  openEmergencySms,
} from '@/lib/sos';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';
import type { Ride } from '@/store/rideStore';

type Props = {
  ride: Ride;
  driver: RideDriverSummary;
  statusLabel: string;
};

/** Share Ride + subtle SOS controls rendered only on active ride screens. */
export function RideSafetyActions({ ride, driver, statusLabel }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const userId = useAuthStore(s => s.session?.user?.id);
  const shareMessage = buildRideShareMessage(ride, driver, statusLabel);

  async function shareRide() {
    try {
      await Share.share({ message: shareMessage });
    } catch {
      Alert.alert('Could not share ride', 'Please try Share Ride again.');
    }
  }

  async function openDialer(contact: string) {
    try {
      await openEmergencyDialer(contact);
    } catch {
      Alert.alert('Could not open dialer', `Call ${contact} manually if this is an emergency.`);
    }
  }

  async function openSms(contact: string) {
    try {
      await openEmergencySms(contact, `Emergency/SOS - ${shareMessage}`);
    } catch {
      Alert.alert('Could not open SMS', `Call ${contact} manually if this is an emergency.`);
    }
  }

  async function confirmSos() {
    const contact = await loadEmergencyContact(userId);
    Alert.alert(
      'Emergency SOS',
      `Call ${contact} or send an SMS with your ride details? Nothing is dialled or sent until you confirm in the dialer or SMS app.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Send SMS', onPress: () => void openSms(contact) },
        { text: `Call ${contact}`, style: 'destructive', onPress: () => void openDialer(contact) },
      ],
    );
  }

  return (
    <View style={styles.row}>
      <Pressable
        onPress={() => void shareRide()}
        accessibilityRole="button"
        accessibilityLabel="Share ride details"
        style={[styles.btn, styles.shareBtn]}
      >
        <Ionicons name="share-social-outline" size={17} color={colors.primary} />
        <Text style={styles.shareText}>Share Ride</Text>
      </Pressable>
      <Pressable
        onPress={() => void confirmSos()}
        accessibilityRole="button"
        accessibilityLabel="Emergency SOS"
        style={[styles.btn, styles.sosBtn]}
      >
        <Ionicons name="alert-circle-outline" size={17} color={colors.danger} />
        <Text style={styles.sosText}>SOS</Text>
      </Pressable>
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      gap: 10,
    },
    btn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
    },
    shareBtn: {
      flex: 1.4,
      backgroundColor: c.primarySoft,
      borderColor: c.border,
    },
    sosBtn: {
      flex: 0.75,
      backgroundColor: c.dangerSoft,
      borderColor: c.danger,
    },
    shareText: {
      color: c.primary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    sosText: {
      color: c.danger,
      fontSize: 13.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
  });
