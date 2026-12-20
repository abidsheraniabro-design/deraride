import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildRideShareMessage, type RideDriverSummary } from '@/lib/rideShare';
import {
  DEFAULT_EMERGENCY_NUMBER,
  loadEmergencyContacts,
  openEmergencyDialer,
  openEmergencySms,
  type EmergencyContact,
} from '@/lib/sos';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';
import type { Ride } from '@/store/rideStore';

type Props = {
  ride: Ride;
  driver: RideDriverSummary;
  statusLabel: string;
};

/** Share Ride + enhanced SOS controls rendered only on active ride screens. */
export function RideSafetyActions({ ride, driver, statusLabel }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const userId = useAuthStore(s => s.session?.user?.id);
  const [sosOpen, setSosOpen] = useState(false);
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const shareMessage = buildRideShareMessage(ride, driver, statusLabel);
  const smsBody = `Emergency/SOS — ${shareMessage}`;

  const refreshContacts = useCallback(() => {
    if (!userId) {
      setContacts([]);
      return;
    }
    void loadEmergencyContacts(userId).then(setContacts);
  }, [userId]);

  useEffect(() => {
    refreshContacts();
  }, [refreshContacts]);

  function openSos() {
    refreshContacts();
    setSosOpen(true);
  }

  async function shareRide() {
    try {
      await Share.share({ message: shareMessage });
    } catch {
      Alert.alert('Could not share ride', 'Please try Share Ride again.');
    }
  }

  function dial(contact: string, label: string) {
    Alert.alert(
      `Call ${label}?`,
      `Open the dialer for ${contact}? Nothing is dialled until you press call in the dialer.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Open dialer',
          onPress: () => {
            void openEmergencyDialer(contact).catch(() => {
              Alert.alert('Could not open dialer', `Call ${contact} manually if this is an emergency.`);
            });
          },
        },
      ],
    );
  }

  function sendSms(contact: string, label: string) {
    const display = contact.trim() || 'someone you choose';
    Alert.alert(
      `Send SOS SMS to ${label}?`,
      `Open the SMS app with your ride details pre-filled for ${display}? Nothing is sent until you press send in the SMS app.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Open SMS',
          onPress: () => {
            void openEmergencySms(contact, smsBody).catch(() => {
              Alert.alert(
                'Could not open SMS',
                `Send an SMS to ${display} manually if this is an emergency.`,
              );
            });
          },
        },
      ],
    );
  }

  function closeThen(action: () => void) {
    setSosOpen(false);
    setTimeout(action, 260);
  }

  return (
    <>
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
          onPress={openSos}
          accessibilityRole="button"
          accessibilityLabel="Emergency SOS"
          style={[styles.btn, styles.sosBtn]}
        >
          <Ionicons name="alert-circle-outline" size={17} color={colors.danger} />
          <Text style={styles.sosText}>SOS</Text>
        </Pressable>
      </View>

      <Modal
        visible={sosOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSosOpen(false)}
        statusBarTranslucent
      >
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSosOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close emergency SOS options"
          />
          <View
            style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 18) }]}
            accessibilityViewIsModal
          >
            <View style={styles.sheetHeader}>
              <View style={styles.sosBadge}>
                <Ionicons name="alert-circle" size={18} color={colors.danger} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.sheetTitle}>Emergency SOS</Text>
                <Text style={styles.sheetSubtitle}>
                  Choose an action. Nothing is dialled or sent until you confirm — SOS never
                  auto-calls or auto-sends.
                </Text>
              </View>
              <Pressable
                onPress={() => setSosOpen(false)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close emergency SOS options"
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </Pressable>
            </View>

            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={styles.sheetContent}
              showsVerticalScrollIndicator={false}
            >
              <Pressable
                onPress={() =>
                  closeThen(() =>
                    dial(DEFAULT_EMERGENCY_NUMBER, `${DEFAULT_EMERGENCY_NUMBER} (Pakistan emergency)`),
                  )
                }
                accessibilityRole="button"
                accessibilityLabel={`Call ${DEFAULT_EMERGENCY_NUMBER} Pakistan emergency`}
                style={[styles.actionRow, styles.emergencyRow]}
              >
                <View style={[styles.actionIcon, { backgroundColor: colors.dangerSoft }]}>
                  <Ionicons name="call" size={18} color={colors.danger} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.actionTitle, { color: colors.danger }]}>
                    Call {DEFAULT_EMERGENCY_NUMBER}
                  </Text>
                  <Text style={styles.actionHint}>Pakistan emergency services</Text>
                </View>
                <Ionicons name="chevron-forward" size={17} color={colors.danger} />
              </Pressable>

              {contacts.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>
                    No emergency contacts saved yet. Add up to 2 in Profile → Emergency contacts
                    (SOS).
                  </Text>
                  <Pressable
                    onPress={() => closeThen(() => sendSms('', 'an emergency contact'))}
                    accessibilityRole="button"
                    accessibilityLabel="Send SOS SMS with ride details"
                    style={styles.secondaryAction}
                  >
                    <Ionicons name="chatbox-ellipses-outline" size={16} color={colors.primary} />
                    <Text style={styles.secondaryActionText}>
                      Send SOS SMS with ride details
                    </Text>
                  </Pressable>
                </View>
              ) : (
                contacts.map((contact, index) => (
                  <View key={`${contact.phone}-${index}`} style={styles.contactCard}>
                    <View style={styles.contactInfo}>
                      <Text style={styles.contactName} numberOfLines={1}>
                        {contact.name}
                      </Text>
                      <Text style={styles.contactPhone}>{contact.phone}</Text>
                    </View>
                    <View style={styles.contactActions}>
                      <Pressable
                        onPress={() =>
                          closeThen(() => dial(contact.phone, `${contact.name} (${contact.phone})`))
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`Call emergency contact ${contact.name}`}
                        style={styles.contactBtn}
                      >
                        <Ionicons name="call-outline" size={15} color={colors.onPrimary} />
                        <Text style={styles.contactBtnText}>Call</Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          closeThen(() =>
                            sendSms(contact.phone, `${contact.name} (${contact.phone})`),
                          )
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`Send SOS SMS to emergency contact ${contact.name}`}
                        style={[styles.contactBtn, styles.contactBtnSecondary]}
                      >
                        <Ionicons name="chatbox-ellipses-outline" size={15} color={colors.primary} />
                        <Text style={[styles.contactBtnText, { color: colors.primary }]}>SMS</Text>
                      </Pressable>
                    </View>
                  </View>
                ))
              )}

              <Pressable
                onPress={() => closeThen(() => void shareRide())}
                accessibilityRole="button"
                accessibilityLabel="Share Ride details"
                style={styles.actionRow}
              >
                <View style={[styles.actionIcon, { backgroundColor: colors.primarySoft }]}>
                  <Ionicons name="share-social-outline" size={18} color={colors.primary} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.actionTitle}>Share Ride details</Text>
                  <Text style={styles.actionHint}>
                    Pickup, drop, driver, status and emergency note
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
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
    backdrop: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: c.overlay,
    },
    sheet: {
      backgroundColor: c.background,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderTopWidth: 1,
      borderColor: c.border,
      maxHeight: '88%',
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingHorizontal: 18,
      paddingTop: 16,
      paddingBottom: 10,
    },
    sosBadge: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.dangerSoft,
    },
    sheetTitle: {
      color: c.text,
      fontSize: 18,
      fontWeight: '900',
    },
    sheetSubtitle: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
      marginTop: 2,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
    },
    sheetContent: {
      paddingHorizontal: 16,
      paddingTop: 4,
      gap: 10,
    },
    actionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
    },
    emergencyRow: {
      borderColor: c.danger,
    },
    actionIcon: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actionTitle: {
      color: c.text,
      fontSize: 14.5,
      fontWeight: '800',
    },
    actionHint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 15,
      marginTop: 1,
    },
    emptyBox: {
      backgroundColor: c.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
      gap: 9,
    },
    emptyText: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
    },
    secondaryAction: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      paddingVertical: 11,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    secondaryActionText: {
      color: c.primary,
      fontSize: 13,
      fontWeight: '800',
      flexShrink: 1,
    },
    contactCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
    },
    contactInfo: {
      flex: 1,
      minWidth: 0,
    },
    contactName: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    contactPhone: {
      color: c.textMuted,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 1,
    },
    contactActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    contactBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 9,
      borderRadius: 11,
      backgroundColor: c.primary,
      minWidth: 66,
    },
    contactBtnSecondary: {
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    contactBtnText: {
      color: c.onPrimary,
      fontSize: 12,
      fontWeight: '800',
    },
  });
