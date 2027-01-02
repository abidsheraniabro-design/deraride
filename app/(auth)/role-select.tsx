import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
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
import { Redirect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CustomerNeonIcon, DriverNeonIcon } from '@/components/NeonRoleIcons';
import { ScenicBackdrop } from '@/components/ScenicBackdrop';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import {
  normalizeProfileRole,
  resolveAuthDestination,
  useAuthStore,
} from '@/store/authStore';

type Role = 'customer' | 'driver';
type Styles = ReturnType<typeof createStyles>;

function RoleCard({
  selected,
  role,
  title,
  subtitle,
  onPress,
  styles,
  colors,
}: {
  selected: boolean;
  role: Role;
  title: string;
  subtitle: string;
  onPress: () => void;
  styles: Styles;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const customer = role === 'customer';
  const selectedColor = customer ? colors.accent : colors.warning;
  const selectedFg = customer ? colors.onAccent : colors.onWarning;

  function animate(toValue: number) {
    Animated.spring(scale, {
      toValue,
      useNativeDriver: true,
      speed: 26,
      bounciness: 7,
    }).start();
  }

  return (
    <Animated.View
      style={[
        styles.roleCardWrap,
        selected && {
          shadowColor: selectedColor,
          shadowOpacity: 0.6,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 0 },
          elevation: 8,
        },
        { transform: [{ scale }] },
      ]}
    >
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={`${title}. ${subtitle}`}
        onPress={onPress}
        onPressIn={() => animate(0.965)}
        onPressOut={() => animate(1)}
        style={[
          styles.roleCard,
          selected && (customer ? styles.roleCardCustomer : styles.roleCardDriver),
        ]}
      >
        <LinearGradient
          pointerEvents="none"
          colors={
            (selected
              ? customer
                ? [colors.accentSoft, colors.card]
                : [colors.warningSoft, colors.card]
              : [colors.cardGradient[0], colors.cardGradient[1]]) as [string, string]
          }
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.roleIconHalo}>
          {customer ? <CustomerNeonIcon size={112} /> : <DriverNeonIcon size={112} />}
        </View>
        <View style={styles.roleTextWrap}>
          <Text style={styles.roleTitle}>{title}</Text>
          <Text style={styles.roleSubtitle}>{subtitle}</Text>
        </View>
        <View
          style={[
            styles.radioDot,
            selected && {
              backgroundColor: selectedColor,
              borderColor: colors.card,
            },
          ]}
        >
          {selected ? <Ionicons name="checkmark" size={15} color={selectedFg} /> : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}

export default function RoleSelect() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const session = useAuthStore(s => s.session);
  const authLoading = useAuthStore(s => s.loading);
  const profile = useAuthStore(s => s.profile);
  const profileStatus = useAuthStore(s => s.profileStatus);
  const driverProfileComplete = useAuthStore(s => s.driverProfileComplete);
  const refresh = useAuthStore(s => s.refresh);
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const nameRef = useRef<TextInput>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [role, setRole] = useState<Role>('customer');
  const [name, setName] = useState(
    session?.user.user_metadata?.full_name || session?.user.user_metadata?.name || '',
  );
  const [busy, setBusy] = useState(false);

  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!authLoading && session && profileStatus === 'idle') void refresh();
  }, [authLoading, session, profileStatus, refresh]);

  function scrollNameAboveKeyboard() {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(nameRef.current);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 120, true);
      }
    }, 280);
  }

  if (authLoading && !session) {
    return (
      <ScenicBackdrop>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={styles.loadingText}>Restoring your session…</Text>
        </View>
      </ScenicBackdrop>
    );
  }
  if (!session) return <Redirect href="/(auth)/login" />;
  if (profileStatus === 'error') return <Redirect href="/" />;
  if (profileStatus !== 'ready') {
    return (
      <ScenicBackdrop>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={styles.loadingText}>Checking your account…</Text>
        </View>
      </ScenicBackdrop>
    );
  }

  const destination = resolveAuthDestination({
    session,
    profile,
    profileStatus,
    driverProfileComplete,
  });
  // Role Selection is only for accounts whose DB profiles.role is still unset.
  if (destination && destination !== '/(auth)/role-select') {
    return <Redirect href={destination} />;
  }

  const userId = session.user.id;

  async function save() {
    if (!name.trim()) {
      return Alert.alert('Name required', 'Enter your full name to continue.');
    }
    setBusy(true);
    try {
      // Upsert so an auth user whose profile row is missing can still be saved.
      const { error } = await supabase
        .from('profiles')
        .upsert({ id: userId, role, full_name: name.trim() }, { onConflict: 'id' });
      if (error) throw error;
      await useAuthStore.getState().refresh();
      const saved = useAuthStore.getState();
      if (saved.profileStatus === 'ready' && normalizeProfileRole(saved.profile?.role) !== role) {
        throw new Error('Your role could not be saved. Please try again.');
      }
    } catch (e) {
      Alert.alert(
        'Could not save profile',
        e instanceof Error ? e.message : 'Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScenicBackdrop>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          ref={scrollRef}
          style={styles.flex}
          contentContainerStyle={[
            styles.scroll,
            { paddingTop: insets.top + 26, paddingBottom: insets.bottom + 30 },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          onScrollBeginDrag={Keyboard.dismiss}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.headingWrap}>
            <View style={styles.kicker}>
              <View style={styles.kickerDot} />
              <Text style={styles.kickerText}>WELCOME TO DERA RIDE</Text>
            </View>
            <Text style={styles.title}>How will you use Dera Ride?</Text>
            <Text style={styles.subtitle}>
              Pick your side of the ride. You can switch later in Profile.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.inputLabel}>Full name</Text>
            <TextInput
              ref={nameRef}
              value={name}
              onChangeText={setName}
              onFocus={scrollNameAboveKeyboard}
              placeholder="Full name"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="words"
              returnKeyType="done"
              style={styles.input}
            />

            <View style={styles.roleGrid}>
              <RoleCard
                selected={role === 'customer'}
                role="customer"
                title="Customer"
                subtitle="Book a ride & negotiate in chat"
                onPress={() => setRole('customer')}
                styles={styles}
                colors={colors}
              />
              <RoleCard
                selected={role === 'driver'}
                role="driver"
                title="Driver"
                subtitle="Go online, accept rides & earn"
                onPress={() => setRole('driver')}
                styles={styles}
                colors={colors}
              />
            </View>

            <Pressable
              disabled={busy}
              onPress={save}
              accessibilityRole="button"
              accessibilityLabel="Continue"
              style={({ pressed }) => [
                styles.continueWrap,
                pressed && !busy && styles.pressed,
                busy && styles.disabled,
              ]}
            >
              <LinearGradient
                colors={[...colors.buttonGradient] as [string, string, string]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.continueBtn}
              >
                <Text style={styles.continueText}>{busy ? 'Saving…' : 'Continue'}</Text>
                <Ionicons name="arrow-forward" size={18} color={colors.onPrimary} />
              </LinearGradient>
            </Pressable>
          </View>

          <View style={styles.footer}>
            <Text style={styles.footerName}>Developed by Abid Sherani</Text>
            <Text style={styles.footerVersion}>Dera Ride v1.0.27</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScenicBackdrop>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    loadingWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
    },
    loadingText: {
      color: c.onDarkMuted,
      fontSize: 14,
      fontWeight: '600',
    },
    scroll: {
      flexGrow: 1,
      paddingHorizontal: 18,
      justifyContent: 'center',
    },
    headingWrap: {
      marginBottom: 16,
      gap: 7,
    },
    kicker: {
      alignSelf: 'flex-start',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: c.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      borderRadius: 14,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    kickerDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: c.accent,
    },
    kickerText: {
      color: c.text,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.9,
    },
    title: {
      color: '#ffffff',
      fontSize: 30,
      lineHeight: 35,
      fontWeight: '900',
      letterSpacing: -0.6,
    },
    subtitle: {
      color: 'rgba(226, 255, 248, 0.85)',
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '500',
    },
    card: {
      backgroundColor: c.card,
      borderRadius: 28,
      borderWidth: 1,
      borderColor: c.border,
      padding: 16,
      gap: 12,
      shadowColor: c.shadow,
      shadowOpacity: 0.32,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 10 },
      elevation: 10,
    },
    inputLabel: {
      color: c.textMuted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 0.5,
      textTransform: 'uppercase',
    },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.inputBg,
      color: c.text,
      paddingHorizontal: 14,
      paddingVertical: 13,
      borderRadius: 14,
      fontSize: 16,
      fontWeight: '600',
    },
    roleGrid: {
      gap: 12,
      marginTop: 2,
    },
    roleCardWrap: {
      borderRadius: 24,
    },
    roleCard: {
      overflow: 'hidden',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderRadius: 24,
      borderWidth: 1.5,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 14,
      minHeight: 132,
    },
    roleCardCustomer: {
      borderColor: c.accent,
    },
    roleCardDriver: {
      borderColor: c.warning,
    },
    roleIconHalo: {
      width: 104,
      height: 104,
      alignItems: 'center',
      justifyContent: 'center',
    },
    roleTextWrap: {
      flex: 1,
      minWidth: 0,
      gap: 5,
    },
    roleTitle: {
      color: c.text,
      fontSize: 23,
      fontWeight: '900',
      letterSpacing: -0.3,
    },
    roleSubtitle: {
      color: c.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '500',
    },
    radioDot: {
      position: 'absolute',
      top: 12,
      right: 12,
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.overlay,
    },
    continueWrap: {
      marginTop: 4,
      borderRadius: 17,
      shadowColor: c.shadow,
      shadowOpacity: 0.4,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 7,
    },
    continueBtn: {
      minHeight: 54,
      borderRadius: 17,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 18,
    },
    continueText: {
      textAlign: 'center',
      color: c.onPrimary,
      fontWeight: '800',
      fontSize: 16,
    },
    pressed: {
      transform: [{ scale: 0.985 }],
      opacity: 0.92,
    },
    disabled: {
      opacity: 0.7,
    },
    footer: {
      marginTop: 18,
      alignItems: 'center',
      gap: 2,
    },
    footerName: {
      color: 'rgba(255, 255, 255, 0.9)',
      fontSize: 12.5,
      fontWeight: '700',
    },
    footerVersion: {
      color: 'rgba(226, 255, 248, 0.68)',
      fontSize: 11.5,
    },
  });
