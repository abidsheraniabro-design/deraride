import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { compressImageToBase64, uploadBase64Image } from '@/lib/images';
import { describeError, withRetry } from '@/lib/network';
import { useAuthStore } from '@/store/authStore';

type PickedImage = {
  uri: string;
  width: number;
  height: number;
  base64?: string;
};

type FailureStage =
  | 'Picking photo failed'
  | 'Base64 read failed'
  | 'Photo upload failed'
  | 'Profile save failed';

export default function Onboarding() {
  const user = useAuthStore(s => s.session?.user)!;
  const [form, setForm] = useState({
    phone: '',
    car_model: '',
    car_year: '',
    car_color: '',
    number_plate: '',
  });
  const [car, setCar] = useState<PickedImage | null>(null);
  const [avatar, setAvatar] = useState<PickedImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  function reportFailure(label: FailureStage, error: unknown) {
    const detail = describeError(error);
    const line = `${label}: ${detail}`;
    console.log(`[driver-onboarding] ${label} full error:`, error);
    setErrorMessage(line);
    setStage('');
    Alert.alert(label, detail);
  }

  const pick = async (set: (image: PickedImage) => void, label: string) => {
    setErrorMessage('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
        base64: true,
      });
      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        console.log(`[driver-onboarding] ${label} picked`, {
          uri: asset.uri,
          width: asset.width,
          height: asset.height,
          hasBase64: Boolean(asset.base64),
        });
        set({
          uri: asset.uri,
          width: asset.width ?? 0,
          height: asset.height ?? 0,
          base64: asset.base64 ?? undefined,
        });
      }
    } catch (error) {
      reportFailure('Picking photo failed', error);
    }
  };

  async function save() {
    if (Object.values(form).some(v => !v.trim()) || !car || !avatar) {
      return Alert.alert('Complete all required fields', 'Car and driver photos are required.');
    }
    if (busy) return;
    setBusy(true);
    setErrorMessage('');
    try {
      let carBase64 = '';
      let avatarBase64 = '';
      try {
        setStage('Reading and compressing photos…');
        [carBase64, avatarBase64] = await Promise.all([
          compressImageToBase64(car.uri, car.width, car.height),
          compressImageToBase64(avatar.uri, avatar.width, avatar.height),
        ]);
        if (!carBase64 || !avatarBase64) {
          throw new Error('Photo compression returned empty base64 data.');
        }
        console.log('[driver-onboarding] Base64 read ok', {
          carBase64Length: carBase64.length,
          avatarBase64Length: avatarBase64.length,
        });
      } catch (error) {
        reportFailure('Base64 read failed', error);
        return;
      }

      let carPhotoUrl = '';
      let avatarUrl = '';
      try {
        setStage('Uploading photos…');
        // ArrayBuffer uploads (decode(base64)) overwrite fixed keys and avoid
        // FormData/Blob request bodies that fail on some Android release builds.
        [carPhotoUrl, avatarUrl] = await Promise.all([
          uploadBase64Image('car-photos', `${user.id}/car.jpg`, carBase64),
          uploadBase64Image('avatars', `${user.id}/avatar.jpg`, avatarBase64),
        ]);
        console.log('[driver-onboarding] Photo upload ok', { carPhotoUrl, avatarUrl });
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
              phone: form.phone,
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
        console.log('[driver-onboarding] Profile save ok', {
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
    <ScrollView contentContainerStyle={{ padding: 20, gap: 10 }}>
      <Text style={{ fontSize: 28, fontWeight: '800' }}>Driver setup</Text>
      {Object.entries(form).map(([key, value]) => (
        <TextInput
          key={key}
          value={value}
          onChangeText={v => setForm(f => ({ ...f, [key]: v }))}
          keyboardType={key === 'car_year' ? 'numeric' : 'default'}
          placeholder={key.replace('_', ' ')}
          style={{ borderWidth: 1, borderColor: '#cbd5e1', padding: 12, borderRadius: 9 }}
        />
      ))}
      <Pressable onPress={() => void pick(setCar, 'Car photo')} style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9 }}>
        <Text>{car ? 'Car photo selected' : 'Choose car photo (required)'}</Text>
      </Pressable>
      <Pressable onPress={() => void pick(setAvatar, 'Driver photo')} style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9 }}>
        <Text>{avatar ? 'Driver photo selected' : 'Choose driver photo (required)'}</Text>
      </Pressable>
      {Boolean(errorMessage) && (
        <View style={{ padding: 12, borderRadius: 9, backgroundColor: '#fee2e2', borderWidth: 1, borderColor: '#fecaca' }}>
          <Text style={{ color: '#991b1b', fontWeight: '700', marginBottom: 4 }}>Could not save driver profile</Text>
          <Text selectable style={{ color: '#991b1b' }}>{errorMessage}</Text>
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
  );
}
