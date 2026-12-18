import { useEffect, useRef, useState } from 'react';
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
import { Redirect, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CustomerNeonIcon, DriverNeonIcon } from '@/components/NeonRoleIcons';
import { ScenicBackdrop } from '@/components/ScenicBackdrop';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

type Role = 'customer' | 'driver';

function RoleCard({
  selected,
  role,
  title,
  subtitle,
  onPress,
}: {
  selected: boolean;
  role: Role;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const customer = role === 'customer';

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
          shadowColor: customer ? '#22d3ee' : '#ff5a3c',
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
            selected
              ? customer
                ? ['rgba(34, 211, 238, 0.30)', 'rgba(10, 38, 36, 0.82)']
                : ['rgba(255, 90, 60, 0.30)', 'rgba(42, 14, 14, 0.84)']
              : ['rgba(255, 255, 255, 0.16)', 'rgba(8, 26, 23, 0.68)']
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
              backgroundColor: customer ? '#22d3ee' : '#ff5a3c',
              borderColor: customer ? '#cffafe' : '#fee2e2',
            },
          ]}
        >
          {selected ? <Ionicons name="checkmark" size={15} color="#042f2e" /> : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}

export default function RoleSelect() {
  const session = useAuthStore(s => s.session);
  const loading = useAuthStore(s => s.loading);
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

  function scrollNameAboveKeyboard() {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(nameRef.current);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 120, true);
      }
    }, 280);
  }

  if (loading && !session) {
    return (
      <ScenicBackdrop>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color="#5eead4" size="large" />
          <Text style={styles.loadingText}>Restoring your session…</Text>
        </View>
      </ScenicBackdrop>
    );
  }
  if (!session) return <Redirect href="/(auth)/login" />;
  const userId = session.user.id;

  async function save() {
    if (!name.trim()) {
      return Alert.alert('Name required', 'Enter your full name to continue.');
    }
    setBusy(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ role, full_name: name.trim() })
        .eq('id', userId);
      if (error) throw error;
      await useAuthStore.getState().markRoleSelected(userId);
      await useAuthStore.getState().refresh();
      router.replace(
        role === 'driver' ? '/(driver)/onboarding' : '/(customer)/profile?setup=1',
      );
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
              placeholderTextColor="rgba(226, 255, 248, 0.55)"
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
              />
              <RoleCard
                selected={role === 'driver'}
                role="driver"
                title="Driver"
                subtitle="Go online, accept rides & earn"
                onPress={() => setRole('driver')}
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
                colors={['#34d3b7', '#1f8a70', '#0f766e']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.continueBtn}
              >
                <Text style={styles.continueText}>{busy ? 'Saving…' : 'Continue'}</Text>
                <Ionicons name="arrow-forward" size={18} color="#ffffff" />
              </LinearGradient>
            </Pressable>
          </View>

          <View style={styles.footer}>
            <Text style={styles.footerName}>Developed by Abid Sherani</Text>
            <Text style={styles.footerVersion}>Dera Ride v1.0.17</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScenicBackdrop>
  );
}

const styles = StyleSheet.create({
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
    color: '#ccfbf1',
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
    backgroundColor: 'rgba(6, 24, 21, 0.55)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(94, 234, 212, 0.4)',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  kickerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#5eead4',
  },
  kickerText: {
    color: '#ccfbf1',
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
    backgroundColor: 'rgba(6, 24, 21, 0.58)',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.25)',
    padding: 16,
    gap: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.32,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  inputLabel: {
    color: 'rgba(226, 255, 248, 0.82)',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  input: {
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.35)',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    color: '#ffffff',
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
    borderColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 12,
    paddingVertical: 14,
    minHeight: 132,
  },
  roleCardCustomer: {
    borderColor: 'rgba(103, 232, 249, 0.95)',
  },
  roleCardDriver: {
    borderColor: 'rgba(255, 122, 89, 0.95)',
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
    color: '#ffffff',
    fontSize: 23,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  roleSubtitle: {
    color: 'rgba(226, 255, 248, 0.86)',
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
    borderColor: 'rgba(255, 255, 255, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
  },
  continueWrap: {
    marginTop: 4,
    borderRadius: 17,
    shadowColor: '#2dd4bf',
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
    color: '#ffffff',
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
