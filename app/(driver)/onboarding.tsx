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
import { Redirect } from 'expo-router';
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
import { useTheme } from '@/lib/theme';
import { resolveAuthDestination, useAuthStore } from '@/store/authStore';

type FailureStage =
  | 'Picking photo failed'
  | 'Compressing photo failed'
  | 'Reading base64 failed'
  | 'Photo upload failed'
  | 'Profile save failed';

export default function Onboarding() {
  const { colors } = useTheme();
  const session = useAuthStore(s => s.session);
  const user = session?.user;
  const authLoading = useAuthStore(s => s.loading);
  const profile = useAuthStore(s => s.profile);
  const profileStatus = useAuthStore(s => s.profileStatus);
  const driverProfileComplete = useAuthStore(s => s.driverProfileComplete);
  const refresh = useAuthStore(s => s.refresh);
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

  useEffect(() => {
    if (!authLoading && session && profileStatus === 'idle') void refresh();
  }, [authLoading, session, profileStatus, refresh]);

  // Driver Setup is only valid for a DB driver account that still lacks a
  // complete driver_profiles row. Everything else goes back through the
  // single DB-driven router at "/".
  if (authLoading || !session || !user || profileStatus !== 'ready') {
    return <Redirect href="/" />;
  }
  const destination = resolveAuthDestination({
    session,
    profile,
    profileStatus,
    driverProfileComplete,
  });
  if (destination !== '/(driver)/onboarding') {
    return <Redirect href={destination ?? '/'} />;
  }
  const userId = session.user.id;
  const defaultFullName = session.user.user_metadata?.full_name || 'Driver';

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
          uploadBase64Image('car-photos', `${userId}/car.jpg`, carBase64),
          uploadBase64Image('avatars', `${userId}/avatar.jpg`, avatarBase64),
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
              full_name: defaultFullName,
              phone: normalizePhoneInput(form.phone),
              avatar_url: avatarUrl,
            })
            .eq('id', userId);
          if (p.error) throw p.error;
          const d = await supabase.from('driver_profiles').upsert({
            user_id: userId,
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
      } catch (error) {
        reportFailure('Profile save failed', error);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 30, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        onScrollBeginDrag={Keyboard.dismiss}
      >
        <Text style={{ fontSize: 28, fontWeight: '800', color: colors.text }}>Driver setup</Text>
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
            placeholderTextColor={colors.textMuted}
            style={{
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.inputBg,
              color: colors.text,
              padding: 12,
              borderRadius: 9,
            }}
          />
        ))}
        <Pressable
          onPress={() => pick(setCar, 'Car photo')}
          style={{ padding: 14, backgroundColor: colors.card, borderRadius: 9 }}
        >
          <Text style={{ color: colors.text }}>
            {car ? 'Change Car Photo' : 'Add Car Photo'} (required)
          </Text>
        </Pressable>
        <Text style={{ color: colors.textMuted }}>
          {car ? 'Car photo selected' : 'No car photo selected'}
        </Text>
        <Pressable
          onPress={() => pick(setAvatar, 'Profile photo')}
          style={{ padding: 14, backgroundColor: colors.card, borderRadius: 9 }}
        >
          <Text style={{ color: colors.text }}>
            {avatar ? 'Change Profile Photo' : 'Add Profile Photo'} (required)
          </Text>
        </Pressable>
        <Text style={{ color: colors.textMuted }}>
          {avatar ? 'Profile photo selected' : 'No profile photo selected'}
        </Text>
        {Boolean(errorMessage) && (
          <View
            style={{
              padding: 12,
              borderRadius: 9,
              backgroundColor: colors.dangerSoft,
              borderWidth: 1,
              borderColor: colors.danger,
            }}
          >
            <Text style={{ color: colors.danger, fontWeight: '700', marginBottom: 4 }}>
              Could not save driver profile
            </Text>
            <Text selectable style={{ color: colors.danger }}>
              {errorMessage}
            </Text>
          </View>
        )}
        {busy && Boolean(stage) && (
          <Text style={{ color: colors.primary, fontWeight: '600' }}>{stage}</Text>
        )}
        <Pressable
          onPress={() => void save()}
          disabled={busy}
          style={{
            padding: 15,
            backgroundColor: colors.primary,
            borderRadius: 9,
            opacity: busy ? 0.7 : 1,
          }}
        >
          <Text style={{ textAlign: 'center', color: colors.onPrimary, fontWeight: '700' }}>
            {busy ? stage || 'Saving…' : 'Save and continue'}
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
