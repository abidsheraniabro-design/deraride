import { useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { uploadCompressedImage } from '@/lib/images';
import { useAuthStore } from '@/store/authStore';

type PickedImage = { uri: string; width: number; height: number };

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

  const pick = async (set: (image: PickedImage) => void) => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (!result.canceled) {
      const asset = result.assets[0];
      set({ uri: asset.uri, width: asset.width ?? 0, height: asset.height ?? 0 });
    }
  };

  async function save() {
    if (Object.values(form).some(v => !v.trim()) || !car || !avatar) {
      return Alert.alert('Complete all required fields', 'Car and driver photos are required.');
    }
    if (busy) return;
    setBusy(true);
    try {
      // Compressed JPEGs (max 1024px, quality 0.65, EXIF stripped) overwrite
      // the same object keys on re-upload, so storage never accumulates copies.
      const [car_photo_url, avatar_url] = await Promise.all([
        uploadCompressedImage('car-photos', `${user.id}/car.jpg`, car.uri, car.width, car.height),
        uploadCompressedImage('avatars', `${user.id}/avatar.jpg`, avatar.uri, avatar.width, avatar.height),
      ]);
      const p = await supabase
        .from('profiles')
        .update({ full_name: user.user_metadata?.full_name || 'Driver', phone: form.phone, avatar_url })
        .eq('id', user.id);
      if (p.error) throw p.error;
      const { error } = await supabase.from('driver_profiles').upsert({
        user_id: user.id,
        car_model: form.car_model,
        car_year: Number(form.car_year),
        car_color: form.car_color,
        number_plate: form.number_plate.toUpperCase(),
        car_photo_url,
      });
      if (error) throw error;
      await useAuthStore.getState().refresh();
      router.replace('/(driver)/dashboard');
    } catch (e) {
      Alert.alert('Could not save driver profile', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, padding: 20, gap: 10 }}>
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
      <Pressable onPress={() => pick(setCar)} style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9 }}>
        <Text>{car ? 'Car photo selected' : 'Choose car photo (required)'}</Text>
      </Pressable>
      <Pressable onPress={() => pick(setAvatar)} style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9 }}>
        <Text>{avatar ? 'Driver photo selected' : 'Choose driver photo (required)'}</Text>
      </Pressable>
      <Pressable
        onPress={save}
        disabled={busy}
        style={{ padding: 15, backgroundColor: '#1f8a70', borderRadius: 9 }}
      >
        <Text style={{ textAlign: 'center', color: 'white', fontWeight: '700' }}>
          {busy ? 'Compressing and saving…' : 'Save and continue'}
        </Text>
      </Pressable>
    </View>
  );
}
