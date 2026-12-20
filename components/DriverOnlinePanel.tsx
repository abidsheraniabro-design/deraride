import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAX_RIDER_DISTANCE_KM } from '@/components/DriverRequestPopup';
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

type CustomerProfile = {
  id: string;
  full_name: string | null;
  phone: string | null;
  avatar_url: string | null;
};

type Props = {
  visible: boolean;
  online: boolean;
  activeRide: Ride | null;
  pendingRides: Ride[];
  skippedRideIds: ReadonlySet<string>;
  driverCoords: Coordinates | null;
  accepting: boolean;
  updating: boolean;
  cancelling: boolean;
  savingFare: boolean;
  onClose: () => void;
  onAccept: (ride: Ride) => void;
  onChat: (ride: Ride) => void;
  onHide: (ride: Ride) => void;
  onOpenRide: (ride: Ride) => void;
  onAdvance: (ride: Ride) => void;
  onCancel: (ride: Ride) => void;
  onRelease: (ride: Ride) => void;
  onSaveFare: (ride: Ride, value: number) => void;
};

const STATUS_LABEL: Record<string, string> = {
  accepted: 'Heading to pickup',
  arrived: 'Waiting at pickup',
  in_progress: 'Ride in progress',
};

const ADVANCE_LABEL: Record<string, string> = {
  accepted: 'Mark Arrived',
  arrived: 'Start Ride (OTP)',
  in_progress: 'Complete Ride',
};

/**
 * Driver online floating panel. Shows the currently assigned active ride
 * (customer contact, route, status actions, agreed fare, cancel/release) and
 * the nearby unassigned pending requests (Accept / Chat / Hide-Skip).
 */
export function DriverOnlinePanel({
  visible,
  online,
  activeRide,
  pendingRides,
  skippedRideIds,
  driverCoords,
  accepting,
  updating,
  cancelling,
  savingFare,
  onClose,
  onAccept,
  onChat,
  onHide,
  onOpenRide,
  onAdvance,
  onCancel,
  onRelease,
  onSaveFare,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const fareRef = useRef<TextInput>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeCustomer, setActiveCustomer] = useState<CustomerProfile | null>(null);
  const [customers, setCustomers] = useState<Record<string, CustomerProfile>>({});
  const [fareText, setFareText] = useState('');
  const [brokenAvatar, setBrokenAvatar] = useState('');

  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  useEffect(() => {
    setFareText(
      activeRide?.agreed_fare !== null && activeRide?.agreed_fare !== undefined
        ? String(activeRide.agreed_fare)
        : '',
    );
  }, [activeRide?.id, activeRide?.agreed_fare]);

  const activeCustomerId = activeRide?.customer_id ?? null;
  useEffect(() => {
    if (!activeCustomerId) {
      setActiveCustomer(null);
      return;
    }
    let mounted = true;
    void supabase
      .from('profiles')
      .select('id,full_name,phone,avatar_url')
      .eq('id', activeCustomerId)
      .maybeSingle()
      .then(({ data }) => {
        if (mounted) setActiveCustomer((data as CustomerProfile | null) ?? null);
      });
    return () => {
      mounted = false;
    };
  }, [activeCustomerId]);

  const pendingIds = useMemo(
    () => Array.from(new Set(pendingRides.map(ride => ride.customer_id))),
    [pendingRides],
  );
  const pendingKey = pendingIds.join(',');
  useEffect(() => {
    if (!pendingIds.length) {
      setCustomers({});
      return;
    }
    let mounted = true;
    void supabase
      .from('profiles')
      .select('id,full_name,phone,avatar_url')
      .in('id', pendingIds)
      .then(({ data }) => {
        if (!mounted) return;
        const next: Record<string, CustomerProfile> = {};
        for (const profile of (data || []) as CustomerProfile[]) next[profile.id] = profile;
        setCustomers(next);
      });
    return () => {
      mounted = false;
    };
    // pendingKey captures the list of customer ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey]);

  function scrollFareAboveKeyboard() {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(fareRef.current);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 140, true);
      }
    }, 280);
  }

  function submitFare() {
    if (!activeRide || savingFare) return;
    const value = Number(fareText.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(value) || value <= 0) {
      Alert.alert('Agreed fare', 'Enter the price you agreed with the customer in chat.');
      return;
    }
    Keyboard.dismiss();
    onSaveFare(activeRide, value);
  }

  function confirmCancelOrRelease() {
    if (!activeRide || cancelling) return;
    const canRelease =
      activeRide.status === 'accepted' || activeRide.status === 'arrived';
    Alert.alert(
      canRelease ? 'Cancel or release this ride?' : 'Cancel this active ride?',
      canRelease
        ? 'Release returns the request to the pending pool for other drivers. Cancel ends the ride for the customer too.'
        : 'The customer will be notified immediately and the ride will be cancelled.',
      [
        { text: 'Keep ride', style: 'cancel' },
        ...(canRelease
          ? [
              {
                text: 'Release',
                onPress: () => onRelease(activeRide),
              },
            ]
          : []),
        {
          text: 'Cancel ride',
          style: 'destructive' as const,
          onPress: () => onCancel(activeRide),
        },
      ],
    );
  }

  const activeCustomerName = activeCustomer?.full_name?.trim() || 'Customer';
  const activePhone = activeCustomer?.phone?.trim() || '';
  const activeAvatar = activeCustomer?.avatar_url?.trim() || '';
  const activeAvatarOk = Boolean(activeAvatar) && brokenAvatar !== activeAvatar;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel="Close driver panel"
        />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 14) }]}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              {activeRide ? 'Active ride' : 'Driver requests'}
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close driver panel"
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={20} color={colors.textMuted} />
            </Pressable>
          </View>

          <ScrollView
            ref={scrollRef}
            style={{ flexShrink: 1 }}
            contentContainerStyle={styles.sheetContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            onScrollBeginDrag={Keyboard.dismiss}
            showsVerticalScrollIndicator={false}
          >
            {activeRide ? (
              <View style={styles.activeCard}>
                <View style={styles.activeTopRow}>
                  <View style={styles.statusPill}>
                    <Text style={styles.statusPillText}>
                      {STATUS_LABEL[activeRide.status] || activeRide.status.replace('_', ' ')}
                    </Text>
                  </View>
                </View>

                <View style={styles.customerRow}>
                  <View style={styles.avatarWrap}>
                    {activeAvatarOk ? (
                      <Image
                        source={{ uri: activeAvatar }}
                        style={styles.avatar}
                        onError={() => setBrokenAvatar(activeAvatar)}
                      />
                    ) : (
                      <Text style={styles.avatarInitials}>{initials(activeCustomerName)}</Text>
                    )}
                  </View>
                  <View style={styles.customerInfo}>
                    <Text numberOfLines={1} style={styles.customerName}>
                      {activeCustomerName}
                    </Text>
                    <View style={styles.phoneRow}>
                      <Ionicons name="call-outline" size={13} color={colors.primary} />
                      {activePhone ? (
                        <>
                          <Text numberOfLines={1} style={styles.phoneText}>
                            {activePhone}
                          </Text>
                          <Pressable
                            onPress={() => void openExternalUrl(telUrl(activePhone), 'Call')}
                            accessibilityRole="button"
                            accessibilityLabel={`Call ${activeCustomerName}`}
                            style={styles.callBtn}
                          >
                            <Ionicons name="call" size={11} color={colors.onPrimary} />
                            <Text style={styles.callBtnText}>Call</Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              void openExternalUrl(whatsappUrl(activePhone), 'WhatsApp')
                            }
                            accessibilityRole="button"
                            accessibilityLabel={`WhatsApp ${activeCustomerName}`}
                            style={styles.waBtn}
                          >
                            <Ionicons name="logo-whatsapp" size={13} color={colors.success} />
                            <Text style={styles.waBtnText}>WhatsApp</Text>
                          </Pressable>
                        </>
                      ) : (
                        <Text style={styles.muted}>Phone not provided</Text>
                      )}
                    </View>
                  </View>
                </View>

                <View style={styles.placeBox}>
                  <View style={styles.placeRow}>
                    <View style={[styles.dot, { backgroundColor: colors.primary }]} />
                    <View style={styles.placeBody}>
                      <Text style={styles.placeLabel}>Pickup</Text>
                      <Text style={styles.placeText}>
                        {placeText(activeRide.pickup_city, activeRide.pickup_address) ||
                          'Not provided'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.placeDivider} />
                  <View style={styles.placeRow}>
                    <View style={[styles.dot, { backgroundColor: colors.textMuted }]} />
                    <View style={styles.placeBody}>
                      <Text style={styles.placeLabel}>Drop / Destination</Text>
                      <Text style={styles.placeText}>
                        {placeText(activeRide.drop_city, activeRide.drop_address) ||
                          'Not provided'}
                      </Text>
                    </View>
                  </View>
                </View>

                <Text style={styles.fareText}>
                  {activeRide.agreed_fare !== null && activeRide.agreed_fare !== undefined
                    ? `Agreed fare: PKR ${Number(activeRide.agreed_fare).toFixed(0)}`
                    : 'Fare: Negotiable in chat'}
                </Text>

                <View style={styles.agreeRow}>
                  <TextInput
                    ref={fareRef}
                    value={fareText}
                    onChangeText={setFareText}
                    onFocus={scrollFareAboveKeyboard}
                    keyboardType="numeric"
                    placeholder="Agreed fare (PKR)"
                    placeholderTextColor={colors.textMuted}
                    style={styles.agreeInput}
                    accessibilityLabel="Agreed fare in Pakistani rupees"
                  />
                  <Pressable
                    disabled={savingFare}
                    onPress={submitFare}
                    accessibilityRole="button"
                    accessibilityLabel="Save agreed fare"
                    style={[styles.agreeBtn, savingFare && styles.disabled]}
                  >
                    {savingFare ? (
                      <ActivityIndicator color={colors.onPrimary} size="small" />
                    ) : (
                      <Text style={styles.agreeBtnText}>Save</Text>
                    )}
                  </Pressable>
                </View>

                <View style={styles.activeActions}>
                  <Pressable
                    disabled={updating}
                    onPress={() => onAdvance(activeRide)}
                    accessibilityRole="button"
                    accessibilityLabel={ADVANCE_LABEL[activeRide.status] || 'Advance ride'}
                    style={[styles.primaryBtn, updating && styles.disabled]}
                  >
                    {updating ? (
                      <ActivityIndicator color={colors.onPrimary} size="small" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        {ADVANCE_LABEL[activeRide.status] || 'Update ride'}
                      </Text>
                    )}
                  </Pressable>
                  <Pressable
                    onPress={() => onOpenRide(activeRide)}
                    accessibilityRole="button"
                    accessibilityLabel="Open full ride screen"
                    style={styles.secondaryBtn}
                  >
                    <Ionicons name="map-outline" size={15} color={colors.primary} />
                    <Text style={styles.secondaryBtnText}>Open Ride</Text>
                  </Pressable>
                </View>

                <View style={styles.activeActions}>
                  <Pressable
                    onPress={() => onChat(activeRide)}
                    accessibilityRole="button"
                    accessibilityLabel="Chat with customer"
                    style={styles.secondaryBtn}
                  >
                    <Ionicons name="chatbubbles-outline" size={15} color={colors.primary} />
                    <Text style={styles.secondaryBtnText}>Chat</Text>
                  </Pressable>
                  <Pressable
                    disabled={cancelling}
                    onPress={confirmCancelOrRelease}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel or release ride"
                    style={[styles.cancelBtn, cancelling && styles.disabled]}
                  >
                    <Text style={styles.cancelBtnText}>
                      {cancelling
                        ? 'Working…'
                        : activeRide.status === 'accepted' || activeRide.status === 'arrived'
                          ? 'Cancel / Release Ride'
                          : 'Cancel Ride'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            <Text style={styles.sectionTitle}>
              Nearby Pending Ride Requests ({pendingRides.length})
            </Text>
            {pendingRides.length === 0 ? (
              <Text style={styles.muted}>
                {online ? 'Searching for nearby requests…' : 'Go online to receive requests.'}
              </Text>
            ) : (
              pendingRides.map(ride => {
                const customer = customers[ride.customer_id];
                const name = customer?.full_name?.trim() || 'Customer';
                const phone = customer?.phone?.trim() || '';
                const pickupDistance = driverCoords
                  ? haversineKm(driverCoords, {
                      latitude: ride.pickup_lat,
                      longitude: ride.pickup_lng,
                    })
                  : null;
                const outOfRange =
                  pickupDistance !== null && pickupDistance > MAX_RIDER_DISTANCE_KM;
                const skipped = skippedRideIds.has(ride.id);
                return (
                  <View
                    key={ride.id}
                    style={[styles.requestCard, skipped && styles.requestCardSkipped]}
                  >
                    <View style={styles.requestHeader}>
                      <View style={styles.requestNameRow}>
                        <View style={styles.smallAvatar}>
                          <Text style={styles.smallAvatarText}>{initials(name)}</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text numberOfLines={1} style={styles.requestName}>
                            {name}
                          </Text>
                          {phone ? (
                            <Text numberOfLines={1} style={styles.requestPhone}>
                              {phone}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <View style={styles.requestBadges}>
                        {skipped ? (
                          <View style={styles.skippedBadge}>
                            <Ionicons name="eye-off-outline" size={11} color={colors.textMuted} />
                            <Text style={styles.skippedBadgeText}>Skipped</Text>
                          </View>
                        ) : null}
                        {outOfRange ? (
                          <View style={styles.rangeBadge}>
                            <Ionicons name="warning-outline" size={11} color={colors.warning} />
                            <Text style={styles.rangeBadgeText}>Out of range</Text>
                          </View>
                        ) : null}
                      </View>
                    </View>

                    <Text style={styles.requestPlace}>
                      <Text style={styles.requestPlaceLabel}>Pickup: </Text>
                      {placeText(ride.pickup_city, ride.pickup_address) || 'Not provided'}
                    </Text>
                    <Text style={styles.requestPlace}>
                      <Text style={styles.requestPlaceLabel}>Drop: </Text>
                      {placeText(ride.drop_city, ride.drop_address) || 'Not provided'}
                    </Text>
                    <Text style={styles.requestMeta}>
                      {pickupDistance !== null
                        ? `${pickupDistance.toFixed(1)} km from you · `
                        : ''}
                      Fare: Negotiable in chat
                    </Text>

                    <View style={styles.requestActions}>
                      <Pressable
                        disabled={accepting || !online}
                        onPress={() => onAccept(ride)}
                        accessibilityRole="button"
                        accessibilityLabel="Accept ride"
                        style={[
                          styles.acceptBtn,
                          (accepting || !online) && styles.disabled,
                        ]}
                      >
                        <Text style={styles.acceptBtnText}>
                          {accepting ? 'Accepting…' : online ? 'Accept' : 'Offline'}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => onChat(ride)}
                        accessibilityRole="button"
                        accessibilityLabel="Chat with customer to negotiate"
                        style={[styles.smallBtn, styles.chatBtn]}
                      >
                        <Ionicons name="chatbubbles-outline" size={14} color={colors.primary} />
                        <Text style={styles.chatBtnText}>Chat</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => onHide(ride)}
                        accessibilityRole="button"
                        accessibilityLabel="Hide or skip this request for 3 minutes"
                        style={[styles.smallBtn, styles.hideBtn]}
                      >
                        <Ionicons name="eye-off-outline" size={14} color={colors.danger} />
                        <Text style={styles.hideBtnText}>{skipped ? 'Snoozed' : 'Hide'}</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
            <Text style={styles.footerHint}>
              Hide / Skip dismisses the popup and snoozes alerts for 3 minutes only. The request
              stays listed here so you can still Accept or Chat.
            </Text>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const sharedStatusPill = {
  alignSelf: 'flex-start' as const,
};

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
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
      maxHeight: '92%',
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingTop: 16,
      paddingBottom: 8,
    },
    sheetTitle: {
      color: c.text,
      fontSize: 20,
      fontWeight: '800',
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.card,
    },
    sheetContent: {
      paddingHorizontal: 18,
      paddingBottom: 24,
      gap: 12,
    },
    activeCard: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      padding: 13,
      gap: 10,
      shadowColor: c.shadow,
      shadowOpacity: 0.16,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 4,
    },
    activeTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    statusPill: {
      ...sharedStatusPill,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 11,
    },
    statusPillText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
    customerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    avatarWrap: {
      width: 46,
      height: 46,
      borderRadius: 23,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    avatar: {
      width: 46,
      height: 46,
    },
    avatarInitials: {
      color: c.primary,
      fontSize: 17,
      fontWeight: '800',
    },
    customerInfo: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    customerName: {
      color: c.text,
      fontSize: 15.5,
      fontWeight: '800',
    },
    phoneRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 5,
    },
    phoneText: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '600',
    },
    callBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.primary,
      paddingHorizontal: 7,
      paddingVertical: 4,
      borderRadius: 9,
    },
    callBtnText: {
      color: c.onPrimary,
      fontSize: 11,
      fontWeight: '800',
    },
    waBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.primarySoft,
      paddingHorizontal: 7,
      paddingVertical: 4,
      borderRadius: 9,
    },
    waBtnText: {
      color: c.success,
      fontSize: 11,
      fontWeight: '800',
    },
    placeBox: {
      backgroundColor: c.surface,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 11,
    },
    placeRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      paddingVertical: 8,
    },
    dot: {
      width: 9,
      height: 9,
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
      fontSize: 10.5,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    placeText: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '600',
      lineHeight: 19,
    },
    placeDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.border,
    },
    fareText: {
      color: c.text,
      fontSize: 15.5,
      fontWeight: '800',
    },
    agreeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    agreeInput: {
      flex: 1,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: c.text,
      backgroundColor: c.inputBg,
      fontSize: 14,
    },
    agreeBtn: {
      backgroundColor: c.primary,
      borderRadius: 10,
      paddingHorizontal: 15,
      paddingVertical: 10,
      minWidth: 68,
      alignItems: 'center',
    },
    agreeBtnText: {
      color: c.onPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    activeActions: {
      flexDirection: 'row',
      gap: 8,
    },
    primaryBtn: {
      flex: 1,
      backgroundColor: c.primary,
      borderRadius: 10,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryBtnText: {
      color: c.onPrimary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    secondaryBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.primary,
      borderRadius: 10,
      paddingVertical: 10,
      paddingHorizontal: 8,
    },
    secondaryBtnText: {
      color: c.primary,
      fontSize: 13,
      fontWeight: '800',
    },
    cancelBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.dangerSoft,
      borderRadius: 10,
      paddingVertical: 10,
      paddingHorizontal: 8,
    },
    cancelBtnText: {
      color: c.danger,
      fontSize: 12.5,
      fontWeight: '800',
      textAlign: 'center',
    },
    sectionTitle: {
      color: c.text,
      fontSize: 16,
      fontWeight: '800',
      marginTop: 4,
    },
    requestCard: {
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      padding: 13,
      gap: 6,
      shadowColor: c.shadow,
      shadowOpacity: 0.06,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 2,
    },
    requestCardSkipped: {
      borderColor: c.border,
      backgroundColor: c.surface,
    },
    requestHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    requestBadges: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      justifyContent: 'flex-end',
      gap: 4,
      flexShrink: 1,
    },
    skippedBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.background,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 9,
    },
    skippedBadgeText: {
      color: c.textMuted,
      fontSize: 10.5,
      fontWeight: '800',
    },
    requestNameRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    smallAvatar: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    smallAvatarText: {
      color: c.primary,
      fontSize: 11,
      fontWeight: '800',
    },
    requestName: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    requestPhone: {
      color: c.textMuted,
      fontSize: 11.5,
    },
    rangeBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: c.warningSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.warning,
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 9,
    },
    rangeBadgeText: {
      color: c.warning,
      fontSize: 10.5,
      fontWeight: '800',
    },
    requestPlace: {
      color: c.text,
      fontSize: 12.5,
      lineHeight: 17,
    },
    requestPlaceLabel: {
      color: c.text,
      fontWeight: '800',
    },
    requestMeta: {
      color: c.textMuted,
      fontSize: 11.5,
    },
    requestActions: {
      flexDirection: 'row',
      gap: 6,
      marginTop: 2,
    },
    acceptBtn: {
      flex: 1,
      backgroundColor: c.primary,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
    },
    acceptBtnText: {
      color: c.onPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    smallBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      borderRadius: 9,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderWidth: 1,
    },
    chatBtn: {
      backgroundColor: c.primarySoft,
      borderColor: c.primary,
    },
    chatBtnText: {
      color: c.primary,
      fontSize: 12.5,
      fontWeight: '800',
    },
    hideBtn: {
      backgroundColor: c.dangerSoft,
      borderColor: c.danger,
    },
    hideBtnText: {
      color: c.danger,
      fontSize: 12.5,
      fontWeight: '800',
    },
    muted: {
      color: c.textMuted,
      fontSize: 13,
    },
    footerHint: {
      color: c.textMuted,
      fontSize: 11,
      textAlign: 'center',
    },
    disabled: {
      opacity: 0.6,
    },
  });
