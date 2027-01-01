import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export type PhotoSource = 'camera' | 'library';

export type PickedPhoto = {
  uri: string;
  width: number;
  height: number;
  base64?: string;
  fileName?: string;
};

/** Show the two required photo options for car/profile photos. */
export function choosePhotoSource(onSelect: (source: PhotoSource) => void) {
  Alert.alert('Add photo', 'Choose how to add your photo', [
    { text: 'Take Photo (Camera)', onPress: () => onSelect('camera') },
    { text: 'Choose from Gallery', onPress: () => onSelect('library') },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

/**
 * Camera capture asks for CAMERA permission at runtime; gallery uses the
 * system photo picker. Both request quality 0.5 + base64 from the picker;
 * the picked file is then compressed with expo-image-manipulator.
 */
export async function pickPhoto(source: PhotoSource): Promise<PickedPhoto | null> {
  let result: ImagePicker.ImagePickerResult;
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new Error(
        permission.canAskAgain
          ? 'Camera permission denied. Allow camera access and try again.'
          : 'Camera permission blocked. Enable Camera for Dera Ride in system settings and try again.',
      );
    }
    result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.5,
      base64: true,
    });
  } else {
    result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.5,
      base64: true,
    });
  }
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  return {
    uri: asset.uri,
    width: asset.width ?? 0,
    height: asset.height ?? 0,
    base64: asset.base64 ?? undefined,
    fileName: asset.fileName ?? undefined,
  };
}
