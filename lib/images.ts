import { manipulateAsync, SaveFormat, type Action } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { decode } from 'base64-arraybuffer';
import { supabase } from './supabase';
import { withRetry } from './network';

// Small uploads for free-tier storage: max edge 800px, JPEG quality 0.55.
// If a noisy photo still encodes above ~170 KB, re-encode at 640px / 0.5.
export const MAX_IMAGE_EDGE = 800;
export const JPEG_QUALITY = 0.55;
const FALLBACK_IMAGE_EDGE = 640;
const FALLBACK_JPEG_QUALITY = 0.5;
const TARGET_MAX_BYTES = 170 * 1024;

export type CompressedPhoto = {
  uri: string;
  width: number;
  height: number;
  size: number | null;
};

function resizeActions(width: number | undefined, height: number | undefined, maxEdge: number): Action[] {
  if (width && height) {
    const longest = Math.max(width, height);
    if (longest > maxEdge) {
      return width >= height
        ? [{ resize: { width: maxEdge } }]
        : [{ resize: { height: maxEdge } }];
    }
    return [];
  }
  // Unknown source dimensions: cap one edge so huge camera photos stay small.
  return [{ resize: { width: maxEdge } }];
}

/**
 * Resize to max 800px on the longest edge (aspect ratio preserved), re-encode
 * as JPEG at quality 0.55 and strip EXIF metadata (manipulator writes a fresh
 * pixel-only JPEG). Returns the compressed cache file URI.
 */
export async function compressImageFile(
  uri: string,
  width?: number,
  height?: number,
): Promise<CompressedPhoto> {
  let result = await manipulateAsync(uri, resizeActions(width, height, MAX_IMAGE_EDGE), {
    compress: JPEG_QUALITY,
    format: SaveFormat.JPEG,
    base64: false,
  });
  let size = new File(result.uri).size;
  if (size > TARGET_MAX_BYTES) {
    result = await manipulateAsync(
      result.uri,
      resizeActions(result.width, result.height, FALLBACK_IMAGE_EDGE),
      {
        compress: FALLBACK_JPEG_QUALITY,
        format: SaveFormat.JPEG,
        base64: false,
      },
    );
    size = new File(result.uri).size;
  }
  return {
    uri: result.uri,
    width: result.width,
    height: result.height,
    size: Number.isFinite(size) && size > 0 ? size : null,
  };
}

/** Read the compressed file from disk as base64 (expo-file-system, not Blob/FormData). */
export async function readCompressedBase64(uri: string): Promise<string> {
  const base64 = await new File(uri).base64();
  if (!base64) throw new Error('Compressed photo file returned empty base64 data.');
  return base64;
}

/** Compress + read base64 in one call. */
export async function compressImageToBase64(
  uri: string,
  width?: number,
  height?: number,
): Promise<string> {
  const compressed = await compressImageFile(uri, width, height);
  return readCompressedBase64(compressed.uri);
}

/**
 * Upload compressed JPEG base64 as an ArrayBuffer (no FormData/Blob/URI) to a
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
