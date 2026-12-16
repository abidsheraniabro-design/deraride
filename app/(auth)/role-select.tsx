import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  findNodeHandle,
} from 'react-native';
import { Redirect, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

export default function RoleSelect() {
  const session = useAuthStore(s => s.session);
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const nameRef = useRef<TextInput>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [role, setRole] = useState<'customer' | 'driver'>('customer');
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

  if (!session) return <Redirect href="/(auth)/login" />;
  const userId = session.user.id;

  async function save() {
    if (!name.trim()) return Alert.alert('Name required', 'Enter your full name to continue.');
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
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#f7fbf8' }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{
          flexGrow: 1,
          padding: 24,
          paddingBottom: insets.bottom + 30,
          justifyContent: 'center',
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        onScrollBeginDrag={Keyboard.dismiss}
      >
        <Text style={{ fontSize: 30, fontWeight: '800' }}>How will you use Dera Ride?</Text>
        <Text style={{ color: '#64748b', marginTop: 8 }}>Choose your account type.</Text>
        <TextInput
          ref={nameRef}
          value={name}
          onChangeText={setName}
          onFocus={scrollNameAboveKeyboard}
          placeholder="Full name"
          autoCapitalize="words"
          returnKeyType="done"
          style={{
            borderWidth: 1,
            borderColor: '#cbd5e1',
            padding: 14,
            borderRadius: 10,
            marginVertical: 20,
            backgroundColor: 'white',
          }}
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: role === 'customer' }}
            onPress={() => setRole('customer')}
            style={{
              flex: 1,
              padding: 16,
              borderRadius: 10,
              backgroundColor: role === 'customer' ? '#1f8a70' : '#e2e8f0',
            }}
          >
            <Text
              style={{
                textAlign: 'center',
                color: role === 'customer' ? 'white' : '#0f172a',
                fontWeight: '700',
              }}
            >
              Customer
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: role === 'driver' }}
            onPress={() => setRole('driver')}
            style={{
              flex: 1,
              padding: 16,
              borderRadius: 10,
              backgroundColor: role === 'driver' ? '#1f8a70' : '#e2e8f0',
            }}
          >
            <Text
              style={{
                textAlign: 'center',
                color: role === 'driver' ? 'white' : '#0f172a',
                fontWeight: '700',
              }}
            >
              Driver
            </Text>
          </Pressable>
        </View>
        <Pressable
          disabled={busy}
          onPress={save}
          style={{
            marginTop: 20,
            backgroundColor: '#1f8a70',
            padding: 16,
            borderRadius: 10,
            opacity: busy ? 0.7 : 1,
          }}
        >
          <Text style={{ textAlign: 'center', color: 'white', fontWeight: '700' }}>
            {busy ? 'Saving…' : 'Continue'}
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
