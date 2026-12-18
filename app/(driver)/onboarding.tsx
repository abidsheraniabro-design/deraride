import { devLog } from '@/lib/logger';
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
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '@/lib/supabase';
import { isValidPakistaniMobile, normalizePhoneInput } from '@/lib/contact';
import {
  compressImageFile,
  readCompressedBase64,
  uploadBase64Image,
  type CompressedPhoto,
} from '@/lib/images';
import { describeError, withRetry } from '@/lib/network';
import { choosePhotoSource, pickPhoto, type PickedPhoto } from '@/lib/photoPicker';
import { useAuthStore } from '@/store/authStore';

type FailureStage =
  | 'Picking photo failed'
  | 'Compressing photo failed'
  | 'Reading base64 failed'
  | 'Photo upload failed'
  | 'Profile save failed';

export default function Onboarding() {
  const user = useAuthStore(s => s.session?.user)!;
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const inputRefs = useRef<Record<string, TextInput | null>>({});
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [form, setForm] = useState({
    phone: '',
    car_model: '',
    car_year: '',
    car_color: '',
    number_plate: '',
  });
  const [car, setCar] = useState<PickedPhoto | null>(null);
  const [avatar, setAvatar] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  function scrollInputAboveKeyboard(key: string) {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const node = findNodeHandle(inputRefs.current[key]);
      if (node != null) {
        scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(node, 120, true);
      }
    }, 280);
  }

  function reportFailure(label: FailureStage, error: unknown) {
    const detail = describeError(error);
    const line = `${label}: ${detail}`;
    devLog(`[driver-onboarding] ${label} full error:`, error);
    setErrorMessage(line);
    setStage('');
    Alert.alert(label, detail);
  }

  const pick = (set: (image: PickedPhoto) => void, label: string) => {
    setErrorMessage('');
    choosePhotoSource(source => {
      void (async () => {
        try {
          const photo = await pickPhoto(source);
          if (!photo) return;
          devLog(`[driver-onboarding] ${label} picked`, {
            source,
            uri: photo.uri,
            width: photo.width,
            height: photo.height,
            hasBase64: Boolean(photo.base64),
          });
          set(photo);
        } catch (error) {
          reportFailure('Picking photo failed', error);
        }
      })();
    });
  };

  async function save() {
    if (Object.values(form).some(v => !v.trim()) || !car || !avatar) {
      return Alert.alert('Complete all required fields', 'Car and driver photos are required.');
    }
    if (!isValidPakistaniMobile(form.phone)) {
      return Alert.alert(
        'Invalid phone number',
        'Enter a valid Pakistani mobile number: 03XXXXXXXXX or +92XXXXXXXXXX.',
      );
    }
    if (busy) return;
    setBusy(true);
    setErrorMessage('');
    try {
      let carCompressed: CompressedPhoto;
      let avatarCompressed: CompressedPhoto;
      try {
        setStage('Compressing photos…');
        [carCompressed, avatarCompressed] = await Promise.all([
          compressImageFile(car.uri, car.width, car.height),
          compressImageFile(avatar.uri, avatar.width, avatar.height),
        ]);
        devLog('[driver-onboarding] Compression ok', {
          car: { width: carCompressed.width, height: carCompressed.height, bytes: carCompressed.size },
          avatar: {
            width: avatarCompressed.width,
            height: avatarCompressed.height,
            bytes: avatarCompressed.size,
          },
        });
      } catch (error) {
        reportFailure('Compressing photo failed', error);
        return;
      }

      let carBase64 = '';
      let avatarBase64 = '';
      try {
        setStage('Reading photo data…');
        [carBase64, avatarBase64] = await Promise.all([
          readCompressedBase64(carCompressed.uri),
          readCompressedBase64(avatarCompressed.uri),
        ]);
        devLog('[driver-onboarding] Base64 read ok', {
          carBase64Length: carBase64.length,
          avatarBase64Length: avatarBase64.length,
        });
      } catch (error) {
        reportFailure('Reading base64 failed', error);
        return;
      }

      let carPhotoUrl = '';
      let avatarUrl = '';
      try {
        setStage('Uploading photos…');
        // ArrayBuffer uploads (decode(base64)) overwrite fixed keys and avoid
        // FormData/Blob/URI request bodies on Android release builds.
        [carPhotoUrl, avatarUrl] = await Promise.all([
          uploadBase64Image('car-photos', `${user.id}/car.jpg`, carBase64),
          uploadBase64Image('avatars', `${user.id}/avatar.jpg`, avatarBase64),
        ]);
        devLog('[driver-onboarding] Photo upload ok', { carPhotoUrl, avatarUrl });
      } catch (error) {
        reportFailure('Photo upload failed', error);
        return;
      }

      try {
        setStage('Saving driver profile…');
        await withRetry('Profile save', async () => {
          const p = await supabase
            .from('profiles')
            .update({
              full_name: user.user_metadata?.full_name || 'Driver',
              phone: normalizePhoneInput(form.phone),
              avatar_url: avatarUrl,
            })
            .eq('id', user.id);
          if (p.error) throw p.error;
          const d = await supabase.from('driver_profiles').upsert({
            user_id: user.id,
            car_model: form.car_model,
            car_year: Number(form.car_year),
            car_color: form.car_color,
            number_plate: form.number_plate.toUpperCase(),
            car_photo_url: carPhotoUrl,
          });
          if (d.error) throw d.error;
          return true;
        });
        devLog('[driver-onboarding] Profile save ok', {
          carPhotoUrl,
          avatarUrl,
          carModel: form.car_model,
        });
        await useAuthStore.getState().refresh();
        setStage('');
        router.replace('/(driver)/dashboard');
      } catch (error) {
        reportFailure('Profile save failed', error);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#f8fafc' }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 30, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        onScrollBeginDrag={Keyboard.dismiss}
      >
        <Text style={{ fontSize: 28, fontWeight: '800' }}>Driver setup</Text>
        {Object.entries(form).map(([key, value]) => (
          <TextInput
            key={key}
            ref={el => {
              inputRefs.current[key] = el;
            }}
            value={value}
            onChangeText={v => setForm(f => ({ ...f, [key]: v }))}
            onFocus={() => scrollInputAboveKeyboard(key)}
            keyboardType={key === 'car_year' ? 'numeric' : 'default'}
            placeholder={key.replace('_', ' ')}
            style={{ borderWidth: 1, borderColor: '#cbd5e1', padding: 12, borderRadius: 9 }}
          />
        ))}
        <Pressable
          onPress={() => pick(setCar, 'Car photo')}
          style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9 }}
        >
          <Text>{car ? 'Change Car Photo' : 'Add Car Photo'} (required)</Text>
        </Pressable>
        <Text style={{ color: '#64748b' }}>{car ? 'Car photo selected' : 'No car photo selected'}</Text>
        <Pressable
          onPress={() => pick(setAvatar, 'Profile photo')}
          style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9 }}
        >
          <Text>{avatar ? 'Change Profile Photo' : 'Add Profile Photo'} (required)</Text>
        </Pressable>
        <Text style={{ color: '#64748b' }}>
          {avatar ? 'Profile photo selected' : 'No profile photo selected'}
        </Text>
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
              Could not save driver profile
            </Text>
            <Text selectable style={{ color: '#991b1b' }}>
              {errorMessage}
            </Text>
          </View>
        )}
        {busy && Boolean(stage) && (
          <Text style={{ color: '#1f8a70', fontWeight: '600' }}>{stage}</Text>
        )}
        <Pressable
          onPress={() => void save()}
          disabled={busy}
          style={{ padding: 15, backgroundColor: '#1f8a70', borderRadius: 9, opacity: busy ? 0.7 : 1 }}
        >
          <Text style={{ textAlign: 'center', color: 'white', fontWeight: '700' }}>
            {busy ? stage || 'Saving…' : 'Save and continue'}
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
