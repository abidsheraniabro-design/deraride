import { useState } from 'react';
import { Alert, Image, Pressable, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { signOut } from '@/lib/auth';
import { uploadCompressedImage } from '@/lib/images';
import { describeError } from '@/lib/network';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

export default function Profile() {
  const profile = useAuthStore(s => s.profile);
  const [phone, setPhone] = useState(profile?.phone || '');
  const [avatar, setAvatar] = useState(profile?.avatar_url || '');
  const [busy, setBusy] = useState(false);

  async function choosePhoto() {
    if (!profile) return;
    let asset: ImagePicker.ImagePickerAsset;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
        base64: true,
      });
      if (result.canceled) return;
      asset = result.assets[0];
    } catch (e) {
      console.log('[customer-profile] Picking photo failed full error:', e);
      Alert.alert('Picking photo failed', describeError(e));
      return;
    }
    try {
      setBusy(true);
      // Fixed key + upsert: a new avatar replaces the old file in storage.
      const url = await uploadCompressedImage(
        'avatars',
        `${profile.id}/avatar.jpg`,
        asset.uri,
        asset.width ?? 0,
        asset.height ?? 0,
      );
      setAvatar(url);
    } catch (e) {
      console.log('[customer-profile] Photo upload failed full error:', e);
      Alert.alert('Photo upload failed', describeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!profile) return;
    setBusy(true);
    const { error } = await supabase
      .from('profiles')
      .update({ phone, avatar_url: avatar || null })
      .eq('id', profile.id);
    setBusy(false);
    if (error) Alert.alert('Could not save profile', error.message);
    else {
      await useAuthStore.getState().refresh();
      Alert.alert('Saved', 'Your profile was updated.');
    }
  }

  return (
    <View style={{ flex: 1, padding: 20, gap: 12 }}>
      <Text style={{ fontSize: 28, fontWeight: '800' }}>Profile</Text>
      {avatar ? (
        <Image source={{ uri: avatar }} style={{ width: 96, height: 96, borderRadius: 48 }} />
      ) : (
        <Text>No profile photo</Text>
      )}
      <Pressable
        onPress={choosePhoto}
        disabled={busy}
        style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9 }}
      >
        <Text>{busy ? 'Compressing…' : 'Choose profile photo'}</Text>
      </Pressable>
      <TextInput
        value={phone}
        onChangeText={setPhone}
        placeholder="Phone number"
        keyboardType="phone-pad"
        style={{ borderWidth: 1, borderColor: '#cbd5e1', padding: 12, borderRadius: 9 }}
      />
      <Pressable
        onPress={save}
        disabled={busy}
        style={{ padding: 14, backgroundColor: '#1f8a70', borderRadius: 9 }}
      >
        <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>Save profile</Text>
      </Pressable>
      <Pressable
        onPress={async () => {
          await signOut();
          router.replace('/(auth)/login');
        }}
        style={{ padding: 14, backgroundColor: '#e76f51', borderRadius: 9 }}
      >
        <Text style={{ color: 'white', textAlign: 'center' }}>Sign out</Text>
      </Pressable>
    </View>
  );
}
