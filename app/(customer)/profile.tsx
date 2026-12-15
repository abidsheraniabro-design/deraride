import { useState } from 'react';
import { Alert, Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { signOut } from '@/lib/auth';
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
  const profile = useAuthStore(s => s.profile);
  const [phone, setPhone] = useState(profile?.phone || '');
  const [avatar, setAvatar] = useState(profile?.avatar_url || '');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  function reportFailure(label: FailureStage, error: unknown) {
    const detail = describeError(error);
    console.log(`[customer-profile] ${label} full error:`, error);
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
          console.log('[customer-profile] Photo picked', {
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
            console.log('[customer-profile] Compression ok', {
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
            console.log('[customer-profile] Base64 read ok', { length: base64.length });
          } catch (error) {
            reportFailure('Reading base64 failed', error);
            return;
          }

          let url = '';
          try {
            setStage('Uploading photo…');
            url = await uploadBase64Image('avatars', `${profile.id}/avatar.jpg`, base64);
            console.log('[customer-profile] Photo upload ok', { url });
          } catch (error) {
            reportFailure('Photo upload failed', error);
            return;
          }

          setAvatar(url);
          setStage('');
        } finally {
          setBusy(false);
        }
      })();
    });
  }

  async function save() {
    if (!profile || busy) return;
    setBusy(true);
    setErrorMessage('');
    setStage('Saving profile…');
    try {
      await withRetry('Profile save', async () => {
        const { error } = await supabase
          .from('profiles')
          .update({ phone, avatar_url: avatar || null })
          .eq('id', profile.id);
        if (error) throw error;
        return true;
      });
      console.log('[customer-profile] Profile save ok', { phone, hasAvatar: Boolean(avatar) });
      await useAuthStore.getState().refresh();
      setStage('');
      Alert.alert('Saved', 'Your profile was updated.');
    } catch (error) {
      reportFailure('Profile save failed', error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Text style={{ fontSize: 28, fontWeight: '800' }}>Profile</Text>
      {avatar ? (
        <Image source={{ uri: avatar }} style={{ width: 96, height: 96, borderRadius: 48 }} />
      ) : (
        <Text>No profile photo</Text>
      )}
      <Pressable
        onPress={choosePhoto}
        disabled={busy}
        style={{ padding: 14, backgroundColor: '#e2e8f0', borderRadius: 9, opacity: busy ? 0.7 : 1 }}
      >
        <Text>
          {busy && stage ? stage : avatar ? 'Change Profile Photo' : 'Add Profile Photo'}
        </Text>
      </Pressable>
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
      <TextInput
        value={phone}
        onChangeText={setPhone}
        placeholder="Phone number"
        keyboardType="phone-pad"
        style={{ borderWidth: 1, borderColor: '#cbd5e1', padding: 12, borderRadius: 9 }}
      />
      <Pressable
        onPress={() => void save()}
        disabled={busy}
        style={{ padding: 14, backgroundColor: '#1f8a70', borderRadius: 9, opacity: busy ? 0.7 : 1 }}
      >
        <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>
          {busy && stage === 'Saving profile…' ? 'Saving profile…' : 'Save profile'}
        </Text>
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
    </ScrollView>
  );
}
