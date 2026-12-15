import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { decode } from 'base64-arraybuffer';
import { supabase } from './supabase';
import { withRetry } from './network';

const MAX_IMAGE_EDGE = 1024;
const JPEG_QUALITY = 0.65;

/**
 * Resize so the longest edge is at most 1024px (aspect ratio kept), re-encode
 * as JPEG at quality 0.65 and return base64. Re-encoding drops EXIF metadata.
 */
export async function compressImageToBase64(
  uri: string,
  width?: number,
  height?: number,
): Promise<string> {
  const actions: Parameters<typeof manipulateAsync>[1] = [];
  if (width && height) {
    if (width >= height && width > MAX_IMAGE_EDGE) {
      actions.push({ resize: { width: MAX_IMAGE_EDGE } });
    } else if (height > width && height > MAX_IMAGE_EDGE) {
      actions.push({ resize: { height: MAX_IMAGE_EDGE } });
    }
  } else {
    // Unknown source dimensions: capping width also caps the common
    // landscape/portrait camera outputs well below the old raw size.
    actions.push({ resize: { width: MAX_IMAGE_EDGE } });
  }

  const result = await manipulateAsync(uri, actions, {
    compress: JPEG_QUALITY,
    format: SaveFormat.JPEG,
    base64: true,
  });
  if (!result.base64) throw new Error('Image compression returned no base64 data.');
  return result.base64;
}

/**
 * Upload compressed JPEG base64 as an ArrayBuffer (no FormData/Blob) to a
 * fixed path with upsert. Each attempt decodes fresh bytes; one retry after a
 * 30s timeout.
 */
export async function uploadBase64Image(
  bucket: 'avatars' | 'car-photos',
  path: string,
  base64Data: string,
): Promise<string> {
  const { error } = await withRetry(`Photo upload (${bucket})`, () =>
    supabase.storage.from(bucket).upload(path, decode(base64Data), {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: '3600',
    }),
  );
  if (error) throw error;
  // Fixed path means an old avatar/car URL is reused; version the URL so the
  // app and Supabase CDN fetch the freshly uploaded image.
  const publicUrl = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  return `${publicUrl}?v=${Date.now()}`;
}

/**
 * Compress and upload to a fixed object path with upsert so choosing a new
 * photo replaces the old file instead of leaving duplicates in storage.
 */
export async function uploadCompressedImage(
  bucket: 'avatars' | 'car-photos',
  path: string,
  uri: string,
  width?: number,
  height?: number,
): Promise<string> {
  const base64 = await compressImageToBase64(uri, width, height);
  return uploadBase64Image(bucket, path, base64);
}
