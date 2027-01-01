import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { compressImageFile, readCompressedBase64, uploadBase64ImageWithProgress } from '@/lib/images';
import { describeError, withRetry } from '@/lib/network';
import { supabase } from '@/lib/supabase';
import { choosePhotoSource, pickPhoto, type PhotoSource, type PickedPhoto } from '@/lib/photoPicker';
import { defaultPhotoFileName } from '@/lib/uploadProgress';
import { useAuthStore } from '@/store/authStore';

export type AvatarUploadStatus = 'idle' | 'uploading' | 'success' | 'error';

const SUCCESS_VISIBLE_MS = 2600;

/**
 * Profile photo upload state: real percentage progress via XHR upload events,
 * "Done ✓" + "✓ Uploaded: <filename>" success pill that auto-hides, and a
 * persistent "Upload failed — Retry" error state. Retry re-uploads the same
 * picked photo when the failure happened during compression/upload.
 */
export function useAvatarUpload(profileId: string | undefined, initialAvatar: string) {
  const [avatarUrl, setAvatarUrl] = useState(initialAvatar);
  const [previewUri, setPreviewUri] = useState('');
  const [status, setStatus] = useState<AvatarUploadStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [uploadedName, setUploadedName] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [stage, setStage] = useState('');
  const lastSource = useRef<PhotoSource | null>(null);
  const lastPhoto = useRef<PickedPhoto | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runId = useRef(0);

  useEffect(() => {
    setAvatarUrl(initialAvatar);
  }, [initialAvatar]);

  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      runId.current += 1;
    },
    [],
  );

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const uploadPicked = useCallback(
    async (photo: PickedPhoto) => {
      if (!profileId) return;
      const mine = ++runId.current;
      clearHideTimer();
      setStatus('uploading');
      setProgress(0);
      setErrorMessage('');
      setPreviewUri(photo.uri);
      const fileName = defaultPhotoFileName(photo.fileName);
      setUploadedName(fileName);

      try {
        setStage('Compressing photo…');
        const compressed = await compressImageFile(photo.uri, photo.width, photo.height);
        if (mine !== runId.current) return;

        setStage('Reading photo data…');
        const base64 = await readCompressedBase64(compressed.uri);
        if (mine !== runId.current) return;

        setStage('Uploading photo…');
        const url = await uploadBase64ImageWithProgress(
          'avatars',
          `${profileId}/avatar.jpg`,
          base64,
          {
            onProgress: percent => {
              if (mine !== runId.current) return;
              setProgress(percent);
              setStage(`Uploading photo… ${percent}%`);
            },
          },
        );
        if (mine !== runId.current) return;

        setStage('Saving profile photo…');
        await withRetry('Profile photo save', async () => {
          const { error } = await supabase
            .from('profiles')
            .update({ avatar_url: url })
            .eq('id', profileId);
          if (error) throw error;
          return true;
        });
        if (mine !== runId.current) return;

        setProgress(100);
        setAvatarUrl(url);
        setPreviewUri('');
        setStatus('success');
        setStage('');
        setUploadedName(fileName);
        lastPhoto.current = null;
        await useAuthStore.getState().refresh();
        hideTimer.current = setTimeout(() => {
          if (mine === runId.current) setStatus('idle');
        }, SUCCESS_VISIBLE_MS);
      } catch (error) {
        if (mine !== runId.current) return;
        setPreviewUri('');
        setStatus('error');
        setStage('');
        setErrorMessage(describeError(error));
        Alert.alert('Photo upload failed', describeError(error));
      }
    },
    [clearHideTimer, profileId],
  );

  const pickAndUpload = useCallback(
    async (source: PhotoSource) => {
      if (!profileId) return;
      const mine = ++runId.current;
      clearHideTimer();
      setStatus('uploading');
      setProgress(0);
      setErrorMessage('');
      setUploadedName('');
      setStage('Choosing photo…');
      setPreviewUri('');
      lastPhoto.current = null;

      try {
        const photo = await pickPhoto(source);
        if (mine !== runId.current) return;
        if (!photo) {
          setStatus('idle');
          setStage('');
          return;
        }
        setPreviewUri(photo.uri);
        lastPhoto.current = photo;
        await uploadPicked(photo);
      } catch (error) {
        if (mine !== runId.current) return;
        setStatus('error');
        setStage('');
        setErrorMessage(describeError(error));
      }
    },
    [clearHideTimer, profileId, uploadPicked],
  );

  const choosePhoto = useCallback(() => {
    if (!profileId || status === 'uploading') return;
    choosePhotoSource(source => {
      lastSource.current = source;
      void pickAndUpload(source);
    });
  }, [pickAndUpload, profileId, status]);

  const retry = useCallback(() => {
    if (!profileId || status === 'uploading') return;
    const pending = lastPhoto.current;
    if (pending) {
      void uploadPicked(pending);
      return;
    }
    lastSource.current = lastSource.current ?? 'library';
    void pickAndUpload(lastSource.current);
  }, [pickAndUpload, profileId, status, uploadPicked]);

  const resetSuccess = useCallback(() => {
    clearHideTimer();
    if (status === 'success') setStatus('idle');
  }, [clearHideTimer, status]);

  return {
    avatarUrl,
    previewUri,
    status,
    progress,
    uploadedName,
    errorMessage,
    stage,
    choosePhoto,
    retry,
    resetSuccess,
  };
}
