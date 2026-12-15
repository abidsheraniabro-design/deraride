import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { supabase } from './supabase';

const MAX_IMAGE_EDGE = 1024;
const JPEG_QUALITY = 0.65;

const B64_LOOKUP = new Uint8Array(128).fill(255);
'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  .split('')
  .forEach((char, index) => {
    B64_LOOKUP[char.charCodeAt(0)] = index;
  });

/** Decode base64 to raw bytes without relying on atob/Buffer (Hermes-safe). */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const length = clean.length;
  const out = new Uint8Array(Math.floor((length * 3) / 4));
  let outIndex = 0;
  for (let i = 0; i < length; i += 4) {
    const c0 = B64_LOOKUP[clean.charCodeAt(i)];
    const c1 = B64_LOOKUP[clean.charCodeAt(i + 1)];
    const c2 = i + 2 < length ? B64_LOOKUP[clean.charCodeAt(i + 2)] : 0;
    const c3 = i + 3 < length ? B64_LOOKUP[clean.charCodeAt(i + 3)] : 0;
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIndex < out.length) out[outIndex++] = (triple >> 16) & 0xff;
    if (outIndex < out.length) out[outIndex++] = (triple >> 8) & 0xff;
    if (outIndex < out.length) out[outIndex++] = triple & 0xff;
  }
  return out;
}

/**
 * Resize so the longest edge is at most 1024px (aspect ratio kept), re-encode
 * as JPEG at quality 0.65 and return bytes. Re-encoding drops EXIF metadata.
 */
export async function compressImage(
  uri: string,
  width?: number,
  height?: number,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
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
  if (!result.base64) throw new Error('Image compression returned no data.');
  return {
    bytes: base64ToBytes(result.base64),
    width: result.width,
    height: result.height,
  };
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
  const { bytes } = await compressImage(uri, width, height);
  const { error } = await supabase.storage.from(bucket).upload(path, bytes, {
    contentType: 'image/jpeg',
    upsert: true,
    cacheControl: '3600',
  });
  if (error) throw error;
  // Fixed path means an old avatar/car URL is reused; version the URL so the
  // app and Supabase CDN fetch the freshly uploaded image.
  const publicUrl = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  return `${publicUrl}?v=${Date.now()}`;
}
