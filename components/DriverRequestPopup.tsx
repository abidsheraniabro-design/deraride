import { devLog } from '@/lib/logger';
import { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  initials,
  openExternalUrl,
  placeText,
  telUrl,
  whatsappUrl,
} from '@/lib/contact';
import { haversineKm, type Coordinates } from '@/lib/location';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import type { Ride } from '@/store/rideStore';
import { ImagePreviewModal } from './ImagePreviewModal';

/** Drivers further than this from pickup see an "Out of range" warning badge. */
export const MAX_RIDER_DISTANCE_KM = 25;

type CustomerProfile = {
  id: string;
  full_name: string | null;
  phone: string | null;
  avatar_url: string | null;
};

type Props = {
  ride: Ride | null;
  driverCoords: Coordinates | null;
  online: boolean;
  accepting: boolean;
  onAccept: (ride: Ride) => void;
  onChat: (ride: Ride) => void;
  onHide: (ride: Ride) => void;
  onDismiss: () => void;
};

/**
 * Driver incoming ride request sheet. Always shows full Pickup + Drop details,
 * customer avatar/name/phone (Call + WhatsApp), distances and the three
 * actions: Accept, Chat / Negotiate and Hide / Skip (hides only for this driver).
 * The price is always agreed in chat, so no auto fare is shown.
 */
export function DriverRequestPopup({
  ride,
  driverCoords,
  online,
  accepting,
  onAccept,
  onChat,
  onHide,
  onDismiss,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState('');
  const [preview, setPreview] = useState<{ uri: string; title: string } | null>(null);

  const customerId = ride?.customer_id ?? null;

  useEffect(() => {
    if (!customerId) {
      setCustomer(null);
      setCustomerLoading(false);
      return;
    }
    let mounted = true;
    setCustomer(null);
    setCustomerLoading(true);
    void supabase
      .from('profiles')
      .select('id,full_name,phone,avatar_url')
      .eq('id', customerId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error) devLog('[driver-request-popup] customer profile failed', error.message);
        setCustomer((data as CustomerProfile | null) ?? null);
        setCustomerLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [customerId]);

  const pickupDistanceKm = useMemo(() => {
    if (!ride || !driverCoords) return null;
    return haversineKm(driverCoords, {
      latitude: ride.pickup_lat,
      longitude: ride.pickup_lng,
    });
  }, [ride, driverCoords]);

  if (!ride) return null;

  const outOfRange =
    pickupDistanceKm !== null && pickupDistanceKm > MAX_RIDER_DISTANCE_KM;
  const customerName = customer?.full_name?.trim() || 'Customer';
  const phone = customer?.phone?.trim() || '';
  const avatarUrl = customer?.avatar_url?.trim() || '';
  const avatarOk = Boolean(avatarUrl) && brokenAvatar !== avatarUrl;
  const pickupText = placeText(ride.pickup_city, ride.pickup_address) || 'Not provided';
  const dropText = placeText(ride.drop_city, ride.drop_address) || 'Not provided';
  const tripDistanceKm =
    ride.distance_km === null || ride.distance_km === undefined
      ? null
      : Number(ride.distance_km);

  return (
    <>
      <Modal
        visible={Boolean(ride)}
        transparent
        animationType="slide"
        onRequestClose={onDismiss}
        statusBarTranslucent
      >
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <ScrollView
              bounces={false}
              contentContainerStyle={styles.sheetContent}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.headerRow}>
                <Text style={styles.title}>New ride request</Text>
                <View style={styles.headerRight}>
                  {outOfRange ? (
                    <View style={styles.rangeBadge}>
                      <Ionicons name="warning-outline" size={12} color={colors.warning} />
                      <Text style={styles.rangeBadgeText}>Out of range</Text>
                    </View>
                  ) : null}
                  <Pressable
                    onPress={onDismiss}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="Close request"
                    style={styles.closeBtn}
                  >
                    <Ionicons name="close" size={20} color={colors.textMuted} />
                  </Pressable>
                </View>
              </View>

              {/* Customer contact */}
              <View style={styles.customerRow}>
                <Pressable
                  disabled={!avatarOk}
                  onPress={() => setPreview({ uri: avatarUrl, title: customerName })}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={`View ${customerName} photo`}
                  style={styles.avatarWrap}
                >
                  {avatarOk ? (
                    <Image
                      source={{ uri: avatarUrl }}
                      style={styles.avatar}
                      onError={() => setBrokenAvatar(avatarUrl)}
                    />
                  ) : (
                    <Text style={styles.avatarInitials}>{initials(customerName)}</Text>
                  )}
                </Pressable>

                <View style={styles.customerInfo}>
                  <Text numberOfLines={1} style={styles.customerName}>
                    {customerLoading ? 'Loading customer…' : customerName}
                  </Text>
                  <View style={styles.phoneRow}>
                    <Ionicons name="call-outline" size={13} color={colors.primary} />
                    {phone ? (
                      <>
                        <Pressable
                          onPress={() => void openExternalUrl(telUrl(phone), 'Call customer')}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`Call ${customerName} at ${phone}`}
                        >
                          <Text numberOfLines={1} style={styles.phoneText}>
                            {phone}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() =>
                            void openExternalUrl(
                              whatsappUrl(phone),
                              'WhatsApp customer',
                            )
                          }
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`WhatsApp ${customerName}`}
                          style={styles.waBtn}
                        >
                          <Ionicons name="logo-whatsapp" size={14} color={colors.success} />
                          <Text style={styles.waBtnText}>WhatsApp</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void openExternalUrl(telUrl(phone), 'Call customer')}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`Call ${customerName}`}
                          style={styles.callBtn}
                        >
                          <Ionicons name="call" size={12} color={colors.onPrimary} />
                          <Text style={styles.callBtnText}>Call</Text>
                        </Pressable>
                      </>
                    ) : (
                      <Text style={styles.muted}>
                        {customerLoading ? 'Loading…' : 'Not provided'}
                      </Text>
                    )}
                  </View>
                </View>
              </View>

              {/* Pickup / Drop */}
              <View style={styles.placeBox}>
                <View style={styles.placeRow}>
                  <View style={[styles.dot, { backgroundColor: colors.primary }]} />
                  <View style={styles.placeBody}>
                    <Text style={styles.placeLabel}>Pickup</Text>
                    <Text style={styles.placeText}>{pickupText}</Text>
                  </View>
                </View>
                <View style={styles.placeDivider} />
                <View style={styles.placeRow}>
                  <View style={[styles.dot, { backgroundColor: colors.textMuted }]} />
                  <View style={styles.placeBody}>
                    <Text style={styles.placeLabel}>Drop / Destination</Text>
                    <Text style={styles.placeText}>{dropText}</Text>
                  </View>
                </View>
              </View>

              {/* Distances only: the fare is negotiated in chat. */}
              <View style={styles.metaRow}>
                <View style={styles.metaChip}>
                  <Ionicons name="navigate-outline" size={13} color={colors.primary} />
                  <Text style={styles.metaText}>
                    {pickupDistanceKm !== null
                      ? `${pickupDistanceKm.toFixed(1)} km from you`
                      : 'Distance to pickup unavailable'}
                  </Text>
                </View>
                <View style={styles.metaChip}>
                  <Ionicons name="map-outline" size={13} color={colors.primary} />
                  <Text style={styles.metaText}>
                    {tripDistanceKm !== null ? `Trip ${tripDistanceKm.toFixed(1)} km` : 'Trip distance: to agree'}
                  </Text>
                </View>
              </View>
              <Text style={styles.fareText}>Fare: Negotiable in chat</Text>

              {outOfRange && (
                <Text style={styles.rangeNote}>
                  This pickup is {pickupDistanceKm?.toFixed(1)} km away (over {MAX_RIDER_DISTANCE_KM} km). You can still accept, chat, or skip it.
                </Text>
              )}
              {!online && (
                <Text style={styles.offlineNote}>
                  You are offline. Go online to accept this ride — you can still chat or skip it for now.
                </Text>
              )}

              {/* Actions: Accept / Chat-Negotiate / Hide-Skip */}
              <Pressable
                disabled={accepting || !online}
                onPress={() => onAccept(ride)}
                accessibilityRole="button"
                accessibilityLabel="Accept ride"
                style={[
                  styles.acceptBtn,
                  (accepting || !online) && styles.btnDisabled,
                ]}
              >
                <Text style={styles.acceptBtnText}>
                  {accepting
                    ? 'Accepting…'
                    : online
                      ? 'Accept Ride'
                      : 'Go online to accept'}
                </Text>
              </Pressable>

              <View style={styles.actionRow}>
                <Pressable
                  onPress={() => onChat(ride)}
                  accessibilityRole="button"
                  accessibilityLabel="Chat with customer to negotiate"
                  style={[styles.secondaryBtn, styles.chatBtn]}
                >
                  <Ionicons name="chatbubbles-outline" size={16} color={colors.primary} />
                  <Text style={styles.chatBtnText}>Chat / Negotiate</Text>
                </Pressable>
                <Pressable
                  onPress={() => onHide(ride)}
                  accessibilityRole="button"
                  accessibilityLabel="Hide or skip this request for 3 minutes"
                  style={[styles.secondaryBtn, styles.hideBtn]}
                >
                  <Ionicons name="eye-off-outline" size={16} color={colors.danger} />
                  <Text style={styles.hideBtnText}>Hide / Skip</Text>
                </Pressable>
              </View>
              <Text style={styles.hideHint}>
                Hide / Skip dismisses this popup and snoozes alerts for 3 minutes only. The request
                stays in Nearby Pending Ride Requests so you can still Accept or Chat.
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <ImagePreviewModal
        visible={Boolean(preview)}
        uri={preview?.uri ?? null}
        title={preview?.title}
        onClose={() => setPreview(null)}
      />
    </>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: c.overlay,
    },
    sheet: {
      backgroundColor: c.card,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      maxHeight: '92%',
    },
    sheetContent: {
      padding: 20,
      gap: 12,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    title: {
      fontSize: 22,
      fontWeight: '800',
      color: c.text,
      flexShrink: 1,
    },
    headerRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    rangeBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.warningSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.warning,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 10,
    },
    rangeBadgeText: {
      color: c.warning,
      fontSize: 11,
      fontWeight: '800',
    },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.background,
    },
    customerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    avatarWrap: {
      width: 48,
      height: 48,
      borderRadius: 24,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    avatar: {
      width: 48,
      height: 48,
    },
    avatarInitials: {
      color: c.primary,
      fontSize: 18,
      fontWeight: '800',
    },
    customerInfo: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    customerName: {
      color: c.text,
      fontSize: 16,
      fontWeight: '700',
    },
    phoneRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flexWrap: 'wrap',
    },
    phoneText: {
      color: c.text,
      fontSize: 13,
      fontWeight: '600',
    },
    waBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.primarySoft,
      paddingHorizontal: 7,
      paddingVertical: 4,
      borderRadius: 10,
    },
    waBtnText: {
      color: c.success,
      fontSize: 11,
      fontWeight: '800',
    },
    callBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.primary,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 10,
    },
    callBtnText: {
      color: c.onPrimary,
      fontSize: 11,
      fontWeight: '800',
    },
    muted: {
      color: c.textMuted,
      fontSize: 13,
    },
    placeBox: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 4,
    },
    placeRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 9,
      paddingVertical: 8,
    },
    dot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      marginTop: 4,
    },
    placeBody: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    placeLabel: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    placeText: {
      color: c.text,
      fontSize: 14.5,
      fontWeight: '600',
      lineHeight: 20,
    },
    placeDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.border,
    },
    metaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    metaChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: c.primarySoft,
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 10,
    },
    metaText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '700',
    },
    fareText: {
      color: c.text,
      fontSize: 17,
      fontWeight: '800',
    },
    rangeNote: {
      color: c.warning,
      fontSize: 12,
      lineHeight: 17,
    },
    offlineNote: {
      color: c.warning,
      fontSize: 12,
      lineHeight: 17,
    },
    acceptBtn: {
      backgroundColor: c.primary,
      paddingVertical: 15,
      borderRadius: 12,
      alignItems: 'center',
    },
    btnDisabled: {
      backgroundColor: c.textMuted,
    },
    acceptBtnText: {
      color: c.onPrimary,
      fontSize: 15,
      fontWeight: '800',
    },
    actionRow: {
      flexDirection: 'row',
      gap: 10,
    },
    secondaryBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 13,
      borderRadius: 12,
      borderWidth: 1,
    },
    chatBtn: {
      backgroundColor: c.primarySoft,
      borderColor: c.primary,
    },
    chatBtnText: {
      color: c.primary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    hideBtn: {
      backgroundColor: c.dangerSoft,
      borderColor: c.danger,
    },
    hideBtnText: {
      color: c.danger,
      fontSize: 13.5,
      fontWeight: '800',
    },
    hideHint: {
      color: c.textMuted,
      fontSize: 11.5,
      textAlign: 'center',
    },
  });
