import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { initials, openExternalUrl, telUrl, whatsappUrl } from '@/lib/contact';
import {
  addFavouriteCustomer,
  addFavouriteDriver,
  addFavouriteDropLocationEntry,
  loadFavouriteCustomers,
  loadFavouriteDrivers,
  loadFavouriteDropLocations,
  MAX_FAVOURITE_DROP_LOCATIONS,
  removeFavouriteCustomer,
  removeFavouriteDriver,
  removeFavouriteDropLocation,
  updateFavouriteCustomerEntry,
  updateFavouriteDriverEntry,
  updateFavouriteDropLocationEntry,
  type FavouriteCustomer,
  type FavouriteDriver,
  type FavouriteDropLocation,
} from '@/lib/favourites';
import { playDoorOpenSound } from '@/lib/soundEffects';
import { SkeletonBlock, SkeletonCard } from './Skeleton';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

const POSITION_PREFIX = '@deraride/car-pill-pos/';
const PILL_W = 58;
const PILL_H = 58;
const PEEK_WIDTH = 30;
const EDGE_SNAP = 18;

type Props = {
  role: 'customer' | 'driver';
  userId?: string | null;
  onPickDrop?: (place: FavouriteDropLocation) => void;
  currentDrop?: { address: string; city: string; coords: { latitude: number; longitude: number } | null } | null;
};

type DriverForm = {
  id?: string;
  name: string;
  phone: string;
  carModel: string;
  plate: string;
  notes: string;
};

type CustomerForm = {
  id?: string;
  name: string;
  phone: string;
  notes: string;
};

type DropForm = {
  id?: string;
  label: string;
  address: string;
  city: string;
  coords: { latitude: number; longitude: number } | null;
};

const EMPTY_DRIVER_FORM: DriverForm = { name: '', phone: '', carModel: '', plate: '', notes: '' };
const EMPTY_CUSTOMER_FORM: CustomerForm = { name: '', phone: '', notes: '' };
const EMPTY_DROP_FORM: DropForm = { label: '', address: '', city: '', coords: null };

/**
 * Draggable floating car pill for both customers and drivers.
 * - Position persists locally (AsyncStorage) and dragging to either screen
 *   edge parks the pill as a half-hidden peek tab; tapping the peek restores it.
 * - Tapping the car icon runs a door-open animation + short door sound (safe
 *   try/catch) and opens the local favourites side menu.
 * - Favourite drivers / drop locations / customers are AsyncStorage-only.
 */
export function FloatingCarMenu({ role, userId, onPickDrop, currentDrop }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [menuOpen, setMenuOpen] = useState(false);
  const [drivers, setDrivers] = useState<FavouriteDriver[]>([]);
  const [customers, setCustomers] = useState<FavouriteCustomer[]>([]);
  const [drops, setDrops] = useState<FavouriteDropLocation[]>([]);
  const [busyData, setBusyData] = useState(false);
  const [driverForm, setDriverForm] = useState<DriverForm | null>(null);
  const [customerForm, setCustomerForm] = useState<CustomerForm | null>(null);
  const [dropForm, setDropForm] = useState<DropForm | null>(null);
  const [nearby, setNearby] = useState<Array<{ name: string; phone: string; carModel: string; plate: string }>>([]);
  const [formError, setFormError] = useState('');
  const [hint, setHint] = useState('');

  const pos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const posRef = useRef({ x: 0, y: 0 });
  const screenRef = useRef({ width: screenWidth, height: screenHeight, insets });
  screenRef.current = { width: screenWidth, height: screenHeight, insets };
  const [positioned, setPositioned] = useState(false);
  const doorAnim = useRef(new Animated.Value(0)).current;
  const mounted = useRef(true);
  const handlersRef = useRef<{ onTap: () => void }>({ onTap: () => {} });
  const userRef = useRef(userId);
  userRef.current = userId;
  const roleRef = useRef(role);
  roleRef.current = role;

  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  useEffect(() => {
    if (!userId) return;
    setBusyData(true);
    void Promise.all([
      loadFavouriteDrivers(userId),
      loadFavouriteCustomers(userId),
      loadFavouriteDropLocations(userId),
    ])
      .then(([driverList, customerList, dropList]) => {
        if (!mounted.current) return;
        setDrivers(driverList);
        setCustomers(customerList);
        setDrops(dropList);
      })
      .finally(() => {
        if (mounted.current) setBusyData(false);
      });
  }, [userId, menuOpen]);

  const clampPosition = useCallback((x: number, y: number) => {
    const { width, height, insets: safe } = screenRef.current;
    const minX = -PILL_W + PEEK_WIDTH;
    const maxX = width - PEEK_WIDTH;
    const minY = Math.max(54, safe.top + 12);
    const maxY = Math.max(minY, height - PILL_H - Math.max(safe.bottom, 12) - 104);
    return {
      x: Math.min(maxX, Math.max(minX, x)),
      y: Math.min(maxY, Math.max(minY, y)),
    };
  }, []);

  const setAndPersistPosition = useCallback(
    (x: number, y: number, persist = true) => {
      const next = clampPosition(x, y);
      posRef.current = next;
      pos.setValue(next);
      const persistUser = userRef.current;
      if (persist && persistUser) {
        void AsyncStorage.setItem(
          `${POSITION_PREFIX}${roleRef.current}/${persistUser}`,
          JSON.stringify(next),
        ).catch(() => {});
      }
    },
    [clampPosition, pos],
  );

  useEffect(() => {
    if (!userId) {
      setPositioned(true);
      return;
    }
    let active = true;
    void AsyncStorage.getItem(`${POSITION_PREFIX}${role}/${userId}`)
      .then(raw => {
        if (!active) return;
        let x = screenRef.current.width - PILL_W - 14;
        let y = screenRef.current.height - PILL_H - 190;
        if (raw) {
          try {
            const stored = JSON.parse(raw) as { x?: number; y?: number };
            if (typeof stored.x === 'number' && typeof stored.y === 'number') {
              x = stored.x;
              y = stored.y;
            }
          } catch {
            // Invalid stored position: fall back to default.
          }
        }
        const next = clampPosition(x, y);
        posRef.current = next;
        pos.setValue(next);
        setPositioned(true);
      })
      .catch(() => {
        if (!active) return;
        const next = clampPosition(
          screenRef.current.width - PILL_W - 14,
          screenRef.current.height - PILL_H - 190,
        );
        posRef.current = next;
        pos.setValue(next);
        setPositioned(true);
      });
    return () => {
      active = false;
    };
  }, [clampPosition, pos, role, userId]);

  // Keep the pill on-screen when rotation / window size changes.
  useEffect(() => {
    if (!positioned) return;
    const next = clampPosition(posRef.current.x, posRef.current.y);
    if (next.x !== posRef.current.x || next.y !== posRef.current.y) {
      posRef.current = next;
      pos.setValue(next);
    }
  }, [clampPosition, positioned, pos, screenHeight, screenWidth]);

  const isParkedLeft = () => posRef.current.x <= -PILL_W + PEEK_WIDTH + 2;
  const isParkedRight = () =>
    posRef.current.x + PILL_W >= screenRef.current.width - PEEK_WIDTH - 2;

  function openMenu() {
    setFormError('');
    setHint('');
    setNearby([]);
    setDriverForm(null);
    setCustomerForm(null);
    setDropForm(null);
    Animated.timing(doorAnim, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
    try {
      void playDoorOpenSound().catch(() => {});
    } catch {
      // Sound is optional.
    }
    setMenuOpen(true);
  }

  function closeMenu() {
    Animated.timing(doorAnim, {
      toValue: 0,
      duration: 220,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    }).start(() => setMenuOpen(false));
  }

  handlersRef.current.onTap = () => {
    if (isParkedLeft()) {
      setAndPersistPosition(14, posRef.current.y);
      return;
    }
    if (isParkedRight()) {
      setAndPersistPosition(screenRef.current.width - PILL_W - 14, posRef.current.y);
      return;
    }
    openMenu();
  };

  const startRef = useRef({ x: 0, y: 0 });

  const pan = useMemo(() => {
    const config = {
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        startRef.current = { ...posRef.current };
      },
      onPanResponderMove: (_: unknown, gesture: { dx: number; dy: number }) => {
        const { width, height, insets: safe } = screenRef.current;
        const minX = -PILL_W + PEEK_WIDTH;
        const maxX = width - PEEK_WIDTH;
        const minY = Math.max(54, safe.top + 12);
        const maxY = Math.max(minY, height - PILL_H - Math.max(safe.bottom, 12) - 104);
        pos.setValue({
          x: Math.min(maxX, Math.max(minX, startRef.current.x + gesture.dx)),
          y: Math.min(maxY, Math.max(minY, startRef.current.y + gesture.dy)),
        });
      },
      onPanResponderRelease: (_: unknown, gesture: { dx: number; dy: number }) => {
        const moved = Math.abs(gesture.dx) + Math.abs(gesture.dy);
        if (moved < 6) {
          handlersRef.current.onTap();
          return;
        }
        const { width, height, insets: safe } = screenRef.current;
        const minY = Math.max(54, safe.top + 12);
        const maxY = Math.max(minY, height - PILL_H - Math.max(safe.bottom, 12) - 104);
        let rawX = startRef.current.x + gesture.dx;
        const rawY = Math.min(maxY, Math.max(minY, startRef.current.y + gesture.dy));
        if (rawX <= EDGE_SNAP) rawX = -PILL_W + PEEK_WIDTH;
        else if (rawX + PILL_W >= width - EDGE_SNAP) rawX = width - PEEK_WIDTH;
        setAndPersistPosition(rawX, rawY);
      },
      onPanResponderTerminate: () => {
        setAndPersistPosition(posRef.current.x, posRef.current.y, false);
      },
    };
    return PanResponder.create(config);
    // Intentionally stable; handlers read latest refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- Customer favourites handlers ----------
  async function saveDriverForm() {
    if (!userId || !driverForm) return;
    setFormError('');
    try {
      if (driverForm.id) {
        const next = await updateFavouriteDriverEntry(userId, driverForm.id, driverForm);
        setDrivers(next);
      } else {
        const next = await addFavouriteDriver(userId, driverForm);
        setDrivers(next);
      }
      setDriverForm(null);
      setHint('Favourite driver saved on this device.');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save favourite driver.');
    }
  }

  async function prefillDriverFromLastRide() {
    if (!userId) return;
    try {
      const { data: ride } = await supabase
        .from('rides')
        .select('driver_id')
        .eq('customer_id', userId)
        .eq('status', 'completed')
        .not('driver_id', 'is', null)
        .order('completed_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const driverId = (ride as { driver_id?: string } | null)?.driver_id;
      if (!driverId) {
        setHint('No completed ride with a driver yet.');
        return;
      }
      const [{ data: profile }, { data: car }] = await Promise.all([
        supabase.from('profiles').select('full_name,phone').eq('id', driverId).maybeSingle(),
        supabase
          .from('driver_profiles')
          .select('car_model,car_color,number_plate')
          .eq('user_id', driverId)
          .maybeSingle(),
      ]);
      const p = profile as { full_name?: string | null; phone?: string | null } | null;
      const c = car as { car_model?: string | null; car_color?: string | null; number_plate?: string | null } | null;
      setFormError('');
      setDriverForm({
        name: p?.full_name || '',
        phone: p?.phone || '',
        carModel: [c?.car_model, c?.car_color].filter(Boolean).join(' · '),
        plate: c?.number_plate || '',
        notes: '',
      });
      setHint('Loaded driver from your last completed ride.');
    } catch {
      setHint('Could not load last completed ride. Add manually.');
    }
  }

  async function loadNearbyDrivers() {
    try {
      const { data: live } = await supabase
        .from('driver_profiles')
        .select('user_id,car_model,car_color,number_plate')
        .eq('is_online', true)
        .limit(8);
      const rows = ((live || []) as Array<{
        user_id: string;
        car_model?: string | null;
        car_color?: string | null;
        number_plate?: string | null;
      }>).filter(row => row.user_id !== userId);
      if (!rows.length) {
        setHint('No nearby online drivers found right now.');
        setNearby([]);
        return;
      }
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id,full_name,phone')
        .in('id', rows.map(row => row.user_id));
      const byId = new Map(
        ((profiles || []) as Array<{ id: string; full_name?: string | null; phone?: string | null }>).map(
          p => [p.id, p],
        ),
      );
      setNearby(
        rows.map(row => ({
          name: byId.get(row.user_id)?.full_name || 'Driver',
          phone: byId.get(row.user_id)?.phone || '',
          carModel: [row.car_model, row.car_color].filter(Boolean).join(' · '),
          plate: row.number_plate || '',
        })),
      );
      setHint('Tap a nearby driver to prefill the form.');
    } catch {
      setHint('Could not load nearby drivers.');
    }
  }

  async function removeDriver(id: string) {
    if (!userId) return;
    const next = await removeFavouriteDriver(userId, id);
    setDrivers(next);
  }

  async function saveCustomerForm() {
    if (!userId || !customerForm) return;
    setFormError('');
    try {
      if (customerForm.id) {
        const next = await updateFavouriteCustomerEntry(userId, customerForm.id, customerForm);
        setCustomers(next);
      } else {
        const next = await addFavouriteCustomer(userId, customerForm);
        setCustomers(next);
      }
      setCustomerForm(null);
      setHint('Customer saved on this device.');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save customer.');
    }
  }

  async function prefillCustomerFromLastRide() {
    if (!userId) return;
    try {
      const { data: ride } = await supabase
        .from('rides')
        .select('customer_id')
        .eq('driver_id', userId)
        .eq('status', 'completed')
        .order('completed_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const customerId = (ride as { customer_id?: string } | null)?.customer_id;
      if (!customerId) {
        setHint('No completed ride with a customer yet.');
        return;
      }
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name,phone')
        .eq('id', customerId)
        .maybeSingle();
      const p = profile as { full_name?: string | null; phone?: string | null } | null;
      setFormError('');
      setCustomerForm({ name: p?.full_name || '', phone: p?.phone || '', notes: '' });
      setHint('Loaded customer from your last completed ride.');
    } catch {
      setHint('Could not load last completed ride. Add manually.');
    }
  }

  async function removeCustomer(id: string) {
    if (!userId) return;
    const next = await removeFavouriteCustomer(userId, id);
    setCustomers(next);
  }

  async function saveDropForm() {
    if (!userId || !dropForm) return;
    setFormError('');
    try {
      const input = {
        label: dropForm.label,
        address: dropForm.address,
        city: dropForm.city,
        coords: dropForm.coords,
      };
      if (dropForm.id) {
        const next = await updateFavouriteDropLocationEntry(userId, dropForm.id, input);
        setDrops(next);
      } else {
        const next = await addFavouriteDropLocationEntry(userId, input);
        setDrops(next);
      }
      setDropForm(null);
      setHint('Favourite drop location saved.');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save drop location.');
    }
  }

  async function removeDrop(id: string) {
    if (!userId) return;
    const next = await removeFavouriteDropLocation(userId, id);
    setDrops(next);
  }

  function pickDrop(place: FavouriteDropLocation) {
    if (onPickDrop) {
      onPickDrop(place);
      closeMenu();
      return;
    }
    if (userId) {
      void AsyncStorage.setItem(
        `@deraride/pending-fav-drop/${userId}`,
        JSON.stringify(place),
      ).catch(() => {});
    }
    setHint('Pick this drop on the Home booking screen.');
    closeMenu();
  }

  const doorRotate = doorAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '-24deg'],
  });
  const doorScale = doorAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.12],
  });
  const parkingOpacity = positioned ? 1 : 0;

  return (
    <>
      <Animated.View
        {...pan.panHandlers}
        accessibilityRole="button"
        accessibilityLabel={
          menuOpen
            ? 'Car menu open'
            : 'Floating car menu. Drag to move, tap to open favourites.'
        }
        style={[
          styles.pill,
          {
            opacity: parkingOpacity,
            transform: [{ translateX: pos.x }, { translateY: pos.y }],
          },
          isParkedLeft() && styles.pillParkedLeft,
          isParkedRight() && styles.pillParkedRight,
        ]}
      >
        <Animated.View
          style={{
            transform: [{ rotate: doorRotate }, { scale: doorScale }],
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="car-sport" size={27} color={colors.onPrimary} />
        </Animated.View>
        {isParkedLeft() || isParkedRight() ? (
          <View style={[styles.peekChevron, isParkedLeft() ? styles.peekChevronLeft : styles.peekChevronRight]}>
            <Ionicons
              name={isParkedLeft() ? 'chevron-forward' : 'chevron-back'}
              size={12}
              color={colors.onPrimary}
            />
          </View>
        ) : null}
      </Animated.View>

      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={closeMenu}>
        <View style={styles.overlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeMenu}
            accessibilityLabel="Close car menu"
          />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 14) + 6 }]}>
            <View style={styles.handle} />
            <View style={styles.headerRow}>
              <View style={styles.headerIcon}>
                <Ionicons name="car-sport" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.title}>
                  {role === 'customer' ? 'Favourite Drivers & Drops' : 'Favourite Customers'}
                </Text>
                <Text style={styles.subtitle}>Saved privately on this device only.</Text>
              </View>
              <Pressable
                onPress={closeMenu}
                accessibilityRole="button"
                accessibilityLabel="Close menu"
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={18} color={colors.text} />
              </Pressable>
            </View>

            <ScrollView
              style={styles.sheetScroll}
              contentContainerStyle={styles.sheetContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {hint ? <Text style={styles.hint}>{hint}</Text> : null}
              {formError ? <Text style={styles.formError}>{formError}</Text> : null}

              {role === 'customer' ? (
                <>
                  <Text style={styles.sectionTitle}>
                    Favourite Drivers ({drivers.length})
                  </Text>
                  <View style={styles.actionRow}>
                    <Pressable
                      onPress={() => {
                        setFormError('');
                        setDriverForm({ ...EMPTY_DRIVER_FORM });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Add favourite driver manually"
                      style={styles.addBtn}
                    >
                      <Ionicons name="add" size={15} color={colors.primary} />
                      <Text style={styles.addBtnText}>Add manually</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void prefillDriverFromLastRide()}
                      accessibilityRole="button"
                      accessibilityLabel="Add driver from last completed ride"
                      style={styles.secondaryBtn}
                    >
                      <Ionicons name="time-outline" size={14} color={colors.primary} />
                      <Text style={styles.secondaryBtnText}>Last ride</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void loadNearbyDrivers()}
                      accessibilityRole="button"
                      accessibilityLabel="Show nearby drivers to add"
                      style={styles.secondaryBtn}
                    >
                      <Ionicons name="navigate-outline" size={14} color={colors.primary} />
                      <Text style={styles.secondaryBtnText}>Nearby</Text>
                    </Pressable>
                  </View>

                  {nearby.length > 0 ? (
                    <View style={styles.nearbyList}>
                      {nearby.map((item, index) => (
                        <Pressable
                          key={`${item.phone}-${index}`}
                          onPress={() => {
                            setFormError('');
                            setDriverForm({
                              name: item.name,
                              phone: item.phone,
                              carModel: item.carModel,
                              plate: item.plate,
                              notes: '',
                            });
                            setNearby([]);
                          }}
                          style={styles.nearbyRow}
                        >
                          <Ionicons name="car-outline" size={14} color={colors.primary} />
                          <Text style={styles.nearbyText} numberOfLines={1}>
                            {item.name}
                            {item.carModel ? ` · ${item.carModel}` : ''}
                            {item.plate ? ` · ${item.plate}` : ''}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}

                  {driverForm ? (
                    <View style={styles.formCard}>
                      <Text style={styles.formTitle}>
                        {driverForm.id ? 'Edit favourite driver' : 'New favourite driver'}
                      </Text>
                      <TextInput
                        value={driverForm.name}
                        onChangeText={value => setDriverForm({ ...driverForm, name: value })}
                        placeholder="Name *"
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                      />
                      <TextInput
                        value={driverForm.phone}
                        onChangeText={value => setDriverForm({ ...driverForm, phone: value })}
                        placeholder="Phone (e.g. 03001234567) *"
                        placeholderTextColor={colors.textMuted}
                        keyboardType="phone-pad"
                        style={styles.input}
                      />
                      <View style={styles.formRow}>
                        <TextInput
                          value={driverForm.carModel}
                          onChangeText={value => setDriverForm({ ...driverForm, carModel: value })}
                          placeholder="Car / colour"
                          placeholderTextColor={colors.textMuted}
                          style={[styles.input, styles.formRowInput]}
                        />
                        <TextInput
                          value={driverForm.plate}
                          onChangeText={value => setDriverForm({ ...driverForm, plate: value })}
                          placeholder="Plate"
                          placeholderTextColor={colors.textMuted}
                          autoCapitalize="characters"
                          style={[styles.input, styles.formRowInput]}
                        />
                      </View>
                      <TextInput
                        value={driverForm.notes}
                        onChangeText={value => setDriverForm({ ...driverForm, notes: value })}
                        placeholder="Notes (optional)"
                        placeholderTextColor={colors.textMuted}
                        multiline
                        style={[styles.input, styles.notesInput]}
                      />
                      <View style={styles.formActions}>
                        <Pressable
                          onPress={() => void saveDriverForm()}
                          accessibilityRole="button"
                          accessibilityLabel="Save favourite driver"
                          style={styles.primaryBtn}
                        >
                          <Text style={styles.primaryBtnText}>Save</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setDriverForm(null)}
                          accessibilityRole="button"
                          accessibilityLabel="Cancel driver edit"
                          style={styles.cancelBtn}
                        >
                          <Text style={styles.cancelBtnText}>Cancel</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {busyData ? (
                    <View style={styles.skeletonList} accessibilityLabel="Loading saved drivers">
                      <SkeletonCard height={82} style={styles.skeletonCard}>
                        <View style={styles.skeletonRow}>
                          <SkeletonBlock width={38} height={38} radius={19} />
                          <View style={{ flex: 1, gap: 6 }}>
                            <SkeletonBlock width="52%" height={12} />
                            <SkeletonBlock width="38%" height={10} />
                          </View>
                        </View>
                        <SkeletonBlock width="72%" height={26} radius={9} />
                      </SkeletonCard>
                    </View>
                  ) : drivers.length === 0 ? (
                    <Text style={styles.emptyText}>No favourite drivers saved yet.</Text>
                  ) : (
                    drivers.map(item => (
                      <View key={item.id} style={styles.card}>
                        <View style={styles.cardMain}>
                          <View style={styles.avatar}>
                            <Text style={styles.avatarText}>{initials(item.name)}</Text>
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.cardName} numberOfLines={1}>
                              {item.name}
                            </Text>
                            <Text style={styles.cardMeta} numberOfLines={1}>
                              {item.phone}
                            </Text>
                            {item.carModel || item.plate ? (
                              <Text style={styles.cardMeta} numberOfLines={1}>
                                {[item.carModel, item.plate].filter(Boolean).join(' · ')}
                              </Text>
                            ) : null}
                            {item.notes ? (
                              <Text style={styles.cardNotes} numberOfLines={2}>
                                {item.notes}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                        <View style={styles.cardActions}>
                          <Pressable
                            onPress={() => void openExternalUrl(telUrl(item.phone), 'Call driver')}
                            accessibilityRole="button"
                            accessibilityLabel={`Call ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="call-outline" size={15} color={colors.primary} />
                            <Text style={styles.iconActionText}>Call</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void openExternalUrl(whatsappUrl(item.phone), 'WhatsApp driver')}
                            accessibilityRole="button"
                            accessibilityLabel={`WhatsApp ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="logo-whatsapp" size={15} color={colors.success} />
                            <Text style={styles.iconActionText}>WhatsApp</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              setFormError('');
                              setDriverForm({
                                id: item.id,
                                name: item.name,
                                phone: item.phone,
                                carModel: item.carModel,
                                plate: item.plate,
                                notes: item.notes,
                              });
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="create-outline" size={15} color={colors.text} />
                            <Text style={styles.iconActionText}>Edit</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void removeDriver(item.id)}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="trash-outline" size={15} color={colors.danger} />
                            <Text style={[styles.iconActionText, { color: colors.danger }]}>Delete</Text>
                          </Pressable>
                        </View>
                      </View>
                    ))
                  )}

                  <Text style={[styles.sectionTitle, styles.sectionSpacing]}>
                    Favourite Drop Locations ({drops.length}/{MAX_FAVOURITE_DROP_LOCATIONS})
                  </Text>
                  <View style={styles.actionRow}>
                    <Pressable
                      onPress={() => {
                        setFormError('');
                        setDropForm({ ...EMPTY_DROP_FORM });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Add favourite drop location"
                      style={styles.addBtn}
                    >
                      <Ionicons name="add" size={15} color={colors.primary} />
                      <Text style={styles.addBtnText}>Add drop</Text>
                    </Pressable>
                    {currentDrop?.address?.trim() ? (
                      <Pressable
                        onPress={() => {
                          setFormError('');
                          setDropForm({
                            label: '',
                            address: currentDrop.address,
                            city: currentDrop.city || '',
                            coords: currentDrop.coords ?? null,
                          });
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Save current Drop as favourite"
                        style={styles.secondaryBtn}
                      >
                        <Ionicons name="pin-outline" size={14} color={colors.primary} />
                        <Text style={styles.secondaryBtnText}>Use current Drop</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {dropForm ? (
                    <View style={styles.formCard}>
                      <Text style={styles.formTitle}>
                        {dropForm.id ? 'Edit drop location' : 'New favourite drop location'}
                      </Text>
                      <TextInput
                        value={dropForm.label}
                        onChangeText={value => setDropForm({ ...dropForm, label: value })}
                        placeholder="Label (e.g. Home, Office) *"
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                      />
                      <TextInput
                        value={dropForm.address}
                        onChangeText={value => setDropForm({ ...dropForm, address: value })}
                        placeholder="Address *"
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                      />
                      <TextInput
                        value={dropForm.city}
                        onChangeText={value => setDropForm({ ...dropForm, city: value })}
                        placeholder="City (optional)"
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                      />
                      <View style={styles.formActions}>
                        <Pressable
                          onPress={() => void saveDropForm()}
                          accessibilityRole="button"
                          accessibilityLabel="Save favourite drop location"
                          style={styles.primaryBtn}
                        >
                          <Text style={styles.primaryBtnText}>Save</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setDropForm(null)}
                          accessibilityRole="button"
                          accessibilityLabel="Cancel drop edit"
                          style={styles.cancelBtn}
                        >
                          <Text style={styles.cancelBtnText}>Cancel</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {drops.length === 0 ? (
                    <Text style={styles.emptyText}>
                      No favourite drop locations saved yet. Tap a saved drop to prefill Drop.
                    </Text>
                  ) : (
                    drops.map(item => (
                      <View key={item.id} style={styles.card}>
                        <Pressable
                          onPress={() => pickDrop(item)}
                          accessibilityRole="button"
                          accessibilityLabel={`Use ${item.label} as Drop: ${item.address}`}
                          style={styles.dropMain}
                        >
                          <View style={[styles.avatar, { backgroundColor: colors.accentSoft }]}>
                            <Ionicons name="location" size={18} color={colors.primary} />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.cardName} numberOfLines={1}>
                              {item.label}
                            </Text>
                            <Text style={styles.cardMeta} numberOfLines={1}>
                              {[item.city, item.address].filter(Boolean).join(', ')}
                            </Text>
                            {item.coords ? (
                              <Text style={styles.cardMeta} numberOfLines={1}>
                                Pin: {item.coords.latitude.toFixed(4)}, {item.coords.longitude.toFixed(4)}
                              </Text>
                            ) : null}
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                        </Pressable>
                        <View style={styles.cardActions}>
                          <Pressable
                            onPress={() =>
                              setDropForm({
                                id: item.id,
                                label: item.label,
                                address: item.address,
                                city: item.city,
                                coords: item.coords,
                              })
                            }
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${item.label}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="create-outline" size={15} color={colors.text} />
                            <Text style={styles.iconActionText}>Edit</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void removeDrop(item.id)}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${item.label}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="trash-outline" size={15} color={colors.danger} />
                            <Text style={[styles.iconActionText, { color: colors.danger }]}>Delete</Text>
                          </Pressable>
                        </View>
                      </View>
                    ))
                  )}
                </>
              ) : (
                <>
                  <Text style={styles.sectionTitle}>Customers ({customers.length})</Text>
                  <View style={styles.actionRow}>
                    <Pressable
                      onPress={() => {
                        setFormError('');
                        setCustomerForm({ ...EMPTY_CUSTOMER_FORM });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Add customer manually"
                      style={styles.addBtn}
                    >
                      <Ionicons name="add" size={15} color={colors.primary} />
                      <Text style={styles.addBtnText}>Add manually</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void prefillCustomerFromLastRide()}
                      accessibilityRole="button"
                      accessibilityLabel="Add customer from last completed ride"
                      style={styles.secondaryBtn}
                    >
                      <Ionicons name="time-outline" size={14} color={colors.primary} />
                      <Text style={styles.secondaryBtnText}>Last ride</Text>
                    </Pressable>
                  </View>

                  {customerForm ? (
                    <View style={styles.formCard}>
                      <Text style={styles.formTitle}>
                        {customerForm.id ? 'Edit customer' : 'New favourite customer'}
                      </Text>
                      <TextInput
                        value={customerForm.name}
                        onChangeText={value => setCustomerForm({ ...customerForm, name: value })}
                        placeholder="Name *"
                        placeholderTextColor={colors.textMuted}
                        style={styles.input}
                      />
                      <TextInput
                        value={customerForm.phone}
                        onChangeText={value => setCustomerForm({ ...customerForm, phone: value })}
                        placeholder="Phone (e.g. 03001234567) *"
                        placeholderTextColor={colors.textMuted}
                        keyboardType="phone-pad"
                        style={styles.input}
                      />
                      <TextInput
                        value={customerForm.notes}
                        onChangeText={value => setCustomerForm({ ...customerForm, notes: value })}
                        placeholder="Notes (optional)"
                        placeholderTextColor={colors.textMuted}
                        multiline
                        style={[styles.input, styles.notesInput]}
                      />
                      <View style={styles.formActions}>
                        <Pressable
                          onPress={() => void saveCustomerForm()}
                          accessibilityRole="button"
                          accessibilityLabel="Save customer"
                          style={styles.primaryBtn}
                        >
                          <Text style={styles.primaryBtnText}>Save</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setCustomerForm(null)}
                          accessibilityRole="button"
                          accessibilityLabel="Cancel customer edit"
                          style={styles.cancelBtn}
                        >
                          <Text style={styles.cancelBtnText}>Cancel</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {busyData ? (
                    <View style={styles.skeletonList} accessibilityLabel="Loading saved customers">
                      <SkeletonCard height={82} style={styles.skeletonCard}>
                        <View style={styles.skeletonRow}>
                          <SkeletonBlock width={38} height={38} radius={19} />
                          <View style={{ flex: 1, gap: 6 }}>
                            <SkeletonBlock width="52%" height={12} />
                            <SkeletonBlock width="38%" height={10} />
                          </View>
                        </View>
                        <SkeletonBlock width="72%" height={26} radius={9} />
                      </SkeletonCard>
                    </View>
                  ) : customers.length === 0 ? (
                    <Text style={styles.emptyText}>No favourite customers saved yet.</Text>
                  ) : (
                    customers.map(item => (
                      <View key={item.id} style={styles.card}>
                        <View style={styles.cardMain}>
                          <View style={styles.avatar}>
                            <Text style={styles.avatarText}>{initials(item.name)}</Text>
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.cardName} numberOfLines={1}>
                              {item.name}
                            </Text>
                            <Text style={styles.cardMeta} numberOfLines={1}>
                              {item.phone}
                            </Text>
                            {item.notes ? (
                              <Text style={styles.cardNotes} numberOfLines={2}>
                                {item.notes}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                        <View style={styles.cardActions}>
                          <Pressable
                            onPress={() => void openExternalUrl(telUrl(item.phone), 'Call customer')}
                            accessibilityRole="button"
                            accessibilityLabel={`Call ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="call-outline" size={15} color={colors.primary} />
                            <Text style={styles.iconActionText}>Call</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void openExternalUrl(whatsappUrl(item.phone), 'WhatsApp customer')}
                            accessibilityRole="button"
                            accessibilityLabel={`WhatsApp ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="logo-whatsapp" size={15} color={colors.success} />
                            <Text style={styles.iconActionText}>WhatsApp</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              setFormError('');
                              setCustomerForm({
                                id: item.id,
                                name: item.name,
                                phone: item.phone,
                                notes: item.notes,
                              });
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="create-outline" size={15} color={colors.text} />
                            <Text style={styles.iconActionText}>Edit</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void removeCustomer(item.id)}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${item.name}`}
                            style={styles.iconAction}
                          >
                            <Ionicons name="trash-outline" size={15} color={colors.danger} />
                            <Text style={[styles.iconActionText, { color: colors.danger }]}>Delete</Text>
                          </Pressable>
                        </View>
                      </View>
                    ))
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    pill: {
      position: 'absolute',
      left: 0,
      top: 0,
      width: PILL_W,
      height: PILL_H,
      borderRadius: PILL_W / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
      borderWidth: 2,
      borderColor: c.accent,
      zIndex: 45,
      elevation: 18,
      shadowColor: c.accent,
      shadowOpacity: 0.55,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
    },
    pillParkedLeft: {
      borderTopLeftRadius: 0,
      borderBottomLeftRadius: 0,
    },
    pillParkedRight: {
      borderTopRightRadius: 0,
      borderBottomRightRadius: 0,
    },
    peekChevron: {
      position: 'absolute',
      bottom: -4,
      width: 18,
      height: 18,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accent,
    },
    peekChevronLeft: {
      right: -2,
    },
    peekChevronRight: {
      left: -2,
    },
    overlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: c.overlay,
    },
    sheet: {
      maxHeight: '90%',
      backgroundColor: c.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 16,
      paddingTop: 10,
      gap: 10,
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
    headerIcon: {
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
      fontSize: 11.5,
      marginTop: 1,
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
    sheetScroll: {
      flexGrow: 0,
    },
    sheetContent: {
      gap: 10,
      paddingBottom: 8,
    },
    hint: {
      color: c.primary,
      fontSize: 11.5,
      fontWeight: '700',
    },
    formError: {
      color: c.danger,
      fontSize: 11.5,
      fontWeight: '700',
    },
    sectionTitle: {
      color: c.text,
      fontSize: 14.5,
      fontWeight: '900',
    },
    sectionSpacing: {
      marginTop: 10,
    },
    actionRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    addBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 11,
      paddingVertical: 8,
      borderRadius: 11,
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.border,
    },
    addBtnText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
    secondaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 11,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    secondaryBtnText: {
      color: c.primary,
      fontSize: 11.5,
      fontWeight: '700',
    },
    nearbyList: {
      gap: 6,
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      padding: 8,
    },
    nearbyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingVertical: 5,
    },
    nearbyText: {
      flex: 1,
      color: c.text,
      fontSize: 12,
      fontWeight: '600',
    },
    formCard: {
      gap: 8,
      backgroundColor: c.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.primary,
      padding: 11,
    },
    formTitle: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '800',
    },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      backgroundColor: c.inputBg,
      color: c.text,
      fontSize: 13,
    },
    formRow: {
      flexDirection: 'row',
      gap: 8,
    },
    formRowInput: {
      flex: 1,
      minWidth: 0,
    },
    notesInput: {
      minHeight: 56,
      textAlignVertical: 'top',
    },
    formActions: {
      flexDirection: 'row',
      gap: 8,
    },
    primaryBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      borderRadius: 11,
      backgroundColor: c.primary,
    },
    primaryBtnText: {
      color: c.onPrimary,
      fontSize: 12.5,
      fontWeight: '800',
    },
    cancelBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      borderRadius: 11,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
    },
    cancelBtnText: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    skeletonList: {
      gap: 8,
    },
    skeletonCard: {
      height: 82,
      gap: 8,
      padding: 10,
      justifyContent: 'center',
    },
    skeletonRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
    },
    emptyText: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
    },
    card: {
      gap: 8,
      backgroundColor: c.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.border,
      padding: 10,
    },
    cardMain: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 9,
    },
    dropMain: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
    },
    avatar: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
    },
    avatarText: {
      color: c.onPrimary,
      fontSize: 13,
      fontWeight: '900',
    },
    cardName: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '800',
    },
    cardMeta: {
      color: c.textMuted,
      fontSize: 11.5,
      marginTop: 1,
    },
    cardNotes: {
      color: c.text,
      fontSize: 11.5,
      lineHeight: 16,
      marginTop: 3,
      fontStyle: 'italic',
    },
    cardActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    iconAction: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
    },
    iconActionText: {
      color: c.text,
      fontSize: 11,
      fontWeight: '700',
    },
  });
