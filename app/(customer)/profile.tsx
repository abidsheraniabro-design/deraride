import { devLog } from '@/lib/logger';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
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
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RealtimeDebugSettings } from '@/components/RealtimeDebugSettings';
import { UpdateSection } from '@/components/UpdateSection';
import { signOut } from '@/lib/auth';
import { isValidPakistaniMobile, normalizePhoneInput } from '@/lib/contact';
import { compressImageFile, readCompressedBase64, uploadBase64Image } from '@/lib/images';
import { describeError, withRetry } from '@/lib/network';
import { choosePhotoSource, pickPhoto } from '@/lib/photoPicker';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

type FailureStage =
  | 'Picking photo failed'
  | 'Compressing photo failed'
  | 'Reading base64 failed'
  | 'Photo upload failed'
  | 'Profile save failed';

export default function Profile() {
  const { setup } = useLocalSearchParams<{ setup?: string }>();
  const profile = useAuthStore(s => s.profile);
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const phoneRef = useRef<TextInput>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSetup = setup === '1' || setup === 'true';
  const [phone, setPhone] = useState(profile?.phone || '');
  const [avatar, setAvatar] = useState(profile?.avatar_url || '');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [photoNote, setPhotoNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const phoneValid = isValidPakistaniMobile(phone);

  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  function scrollPhoneAboveKeyboard() {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(phoneRef.current);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 140, true);
      }
    }, 280);
  }

  useEffect(() => {
    setPhone(profile?.phone || '');
    setAvatar(profile?.avatar_url || '');
    // Only re-sync when the profile row changes, never while the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  function reportFailure(label: FailureStage, error: unknown) {
    const detail = describeError(error);
    devLog(`[customer-profile] ${label} full error:`, error);
    setErrorMessage(`${label}: ${detail}`);
    setStage('');
    Alert.alert(label, detail);
  }

  function choosePhoto() {
    if (!profile || busy) return;
    setErrorMessage('');
    choosePhotoSource(source => {
      void (async () => {
        let photo;
        try {
          photo = await pickPhoto(source);
          if (!photo) return;
          devLog('[customer-profile] Photo picked', {
            source,
            width: photo.width,
            height: photo.height,
            hasBase64: Boolean(photo.base64),
          });
        } catch (error) {
          reportFailure('Picking photo failed', error);
          return;
        }

        setBusy(true);
        try {
          let compressed;
          try {
            setStage('Compressing photo…');
            compressed = await compressImageFile(photo.uri, photo.width, photo.height);
            devLog('[customer-profile] Compression ok', {
              width: compressed.width,
              height: compressed.height,
              bytes: compressed.size,
            });
          } catch (error) {
            reportFailure('Compressing photo failed', error);
            return;
          }

          let base64 = '';
          try {
            setStage('Reading photo data…');
            base64 = await readCompressedBase64(compressed.uri);
            devLog('[customer-profile] Base64 read ok', { length: base64.length });
          } catch (error) {
            reportFailure('Reading base64 failed', error);
            return;
          }

          let url = '';
          try {
            setStage('Uploading photo…');
            url = await uploadBase64Image('avatars', `${profile.id}/avatar.jpg`, base64);
            devLog('[customer-profile] Photo upload ok', { url });
          } catch (error) {
            reportFailure('Photo upload failed', error);
            return;
          }

          setAvatar(url);
          setPhotoNote(
            compressed.size
              ? `Photo uploaded (~${Math.max(1, Math.round(compressed.size / 1024))} KB).`
              : 'Photo uploaded.',
          );
          setStage('');
        } finally {
          setBusy(false);
        }
      })();
    });
  }

  async function save() {
    if (!profile || busy) return;
    setPhoneTouched(true);
    if (!phoneValid) {
      Alert.alert(
        'Phone number required',
        'Enter a valid Pakistani mobile number: 03XXXXXXXXX or +92XXXXXXXXXX.',
      );
      return;
    }
    if (!avatar) {
      Alert.alert(
        'Profile photo required',
        'Add a profile photo (camera or gallery) so your driver can recognise you.',
      );
      return;
    }
    setBusy(true);
    setErrorMessage('');
    setStage('Saving profile…');
    try {
      const cleanPhone = normalizePhoneInput(phone);
      await withRetry('Profile save', async () => {
        const { error } = await supabase
          .from('profiles')
          .update({ phone: cleanPhone, avatar_url: avatar || null })
          .eq('id', profile.id);
        if (error) throw error;
        return true;
      });
      devLog('[customer-profile] Profile save ok', { phone: cleanPhone, hasAvatar: Boolean(avatar) });
      setPhone(cleanPhone);
      await useAuthStore.getState().refresh();
      setStage('');
      if (isSetup) {
        setPhotoNote('');
        router.replace('/(customer)/home');
      } else {
        Alert.alert('Saved', 'Your profile was updated.');
      }
    } catch (error) {
      reportFailure('Profile save failed', error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 30, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        onScrollBeginDrag={Keyboard.dismiss}
      >
        <Text style={{ fontSize: 28, fontWeight: '800' }}>
          {isSetup ? 'Complete your profile' : 'Profile'}
        </Text>
      {isSetup && (
        <Text style={{ color: '#475569', fontSize: 13 }}>
          Your phone number and photo are shared with your driver so they can reach you and recognise you at pickup. Both are required before booking.
        </Text>
      )}

      {avatar ? (
        <Image source={{ uri: avatar }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarEmpty]}>
          <Text style={{ color: '#64748b', fontSize: 12, textAlign: 'center' }}>No profile{'\n'}photo</Text>
        </View>
      )}
      <Pressable
        onPress={choosePhoto}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={avatar ? 'Change profile photo' : 'Add profile photo'}
        style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9, opacity: busy ? 0.7 : 1 }}
      >
        <Text style={{ textAlign: 'center', fontWeight: '600' }}>
          {busy && stage && stage !== 'Saving profile…'
            ? stage
            : avatar
              ? 'Change Profile Photo (Camera / Gallery)'
              : 'Add Profile Photo (Camera / Gallery) *'}
        </Text>
      </Pressable>
      {Boolean(photoNote) && <Text style={{ color: '#1f8a70', fontSize: 12 }}>{photoNote}</Text>}

      {Boolean(errorMessage) && (
        <View
          style={{
            padding: 12,
            borderRadius: 9,
            backgroundColor: '#fee2e2',
            borderWidth: 1,
            borderColor: '#fecaca',
          }}
        >
          <Text style={{ color: '#991b1b', fontWeight: '700', marginBottom: 4 }}>
            Photo / profile update failed
          </Text>
          <Text selectable style={{ color: '#991b1b' }}>
            {errorMessage}
          </Text>
        </View>
      )}

      <Text style={{ fontWeight: '700', color: '#0f172a' }}>Phone number *</Text>
      <TextInput
        ref={phoneRef}
        value={phone}
        onChangeText={value => {
          setPhone(value);
          if (!phoneTouched && value.length > 0) setPhoneTouched(true);
        }}
        onFocus={scrollPhoneAboveKeyboard}
        onBlur={() => setPhoneTouched(true)}
        placeholder="03XXXXXXXXX or +92XXXXXXXXXX"
        keyboardType="phone-pad"
        autoComplete="tel"
        style={[
          styles.input,
          phoneTouched && !phoneValid && styles.inputInvalid,
        ]}
      />
      <Text style={{ color: phoneTouched && !phoneValid ? '#b91c1c' : '#64748b', fontSize: 12 }}>
        {phoneTouched && !phoneValid
          ? 'Enter a valid Pakistani mobile number (03XXXXXXXXX or +92XXXXXXXXXX).'
          : 'Pakistani mobile format: 03XXXXXXXXX or +92XXXXXXXXXX.'}
      </Text>

      <Pressable
        onPress={() => void save()}
        disabled={busy}
        style={{
          padding: 14,
          backgroundColor: '#1f8a70',
          borderRadius: 9,
          opacity: busy ? 0.7 : 1,
          marginTop: 4,
        }}
      >
        <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>
          {busy && stage === 'Saving profile…'
            ? 'Saving profile…'
            : isSetup
              ? 'Save & continue'
              : 'Save profile'}
        </Text>
      </Pressable>

      <UpdateSection />
      <RealtimeDebugSettings />

      <Pressable
        onPress={async () => {
          await signOut();
          router.replace('/(auth)/login');
        }}
        style={{ padding: 14, backgroundColor: '#e76f51', borderRadius: 9 }}
      >
        <Text style={{ color: 'white', textAlign: 'center' }}>Sign out</Text>
      </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#e2e8f0',
  },
  avatarEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    padding: 12,
    borderRadius: 9,
    backgroundColor: '#ffffff',
  },
  inputInvalid: {
    borderColor: '#dc2626',
  },
});
