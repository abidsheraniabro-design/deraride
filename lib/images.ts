import { manipulateAsync, SaveFormat, type Action } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { decode } from 'base64-arraybuffer';
import { supabase, supabaseAnonKey, supabaseUrl } from './supabase';
import { withRetry } from './network';
import { clampPercent } from './uploadProgress';

// Small uploads for free-tier storage: max edge 800px, JPEG quality 0.55.
// If a noisy photo still encodes above ~170 KB, re-encode at 640px / 0.5.
const MAX_IMAGE_EDGE = 800;
const JPEG_QUALITY = 0.55;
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

export type UploadProgressOptions = {
  onProgress?: (percent: number) => void;
  timeoutMs?: number;
};

/**
 * Upload compressed JPEG bytes through XMLHttpRequest so the UI gets real
 * upload progress (`xhr.upload.onprogress`) instead of an indeterminate
 * spinner. Uses the same fixed path + upsert + cache-busted public URL as
 * `uploadBase64Image` so existing avatar URLs keep working.
 */
export async function uploadBase64ImageWithProgress(
  bucket: 'avatars' | 'car-photos',
  path: string,
  base64Data: string,
  options: UploadProgressOptions = {},
): Promise<string> {
  let token = supabaseAnonKey;
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) token = data.session.access_token;
  } catch {
    // Fall back to the anon key; the request will surface any auth failure.
  }
  const bytes = decode(base64Data);
  const encodedPath = path
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/');
  const url = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${bucket}/${encodedPath}`;

  return new Promise<string>((resolve, reject) => {
    let progress = 0;
    const report = (value: number) => {
      const next = clampPercent(value);
      if (next < progress) return;
      progress = next;
      try {
        options.onProgress?.(next);
      } catch {
        // Progress UI failures must never abort the upload.
      }
    };
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('apikey', supabaseAnonKey);
      xhr.setRequestHeader('Content-Type', 'image/jpeg');
      xhr.setRequestHeader('Cache-Control', '3600');
      xhr.setRequestHeader('x-upsert', 'true');
      xhr.timeout = options.timeoutMs ?? 45000;

      xhr.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0) {
          report((event.loaded / event.total) * 100);
        }
      };
      xhr.upload.onload = () => report(100);
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          report(100);
          const publicUrl = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
          resolve(`${publicUrl}?v=${Date.now()}`);
          return;
        }
        let detail = xhr.responseText || `HTTP ${xhr.status}`;
        try {
          const parsed = JSON.parse(xhr.responseText) as {
            message?: string;
            error?: string;
            statusCode?: string;
          };
          detail = parsed.message || parsed.error || detail;
        } catch {
          // Keep the raw response text.
        }
        reject(new Error(`Photo upload failed (${xhr.status}): ${detail}`));
      };
      xhr.onerror = () =>
        reject(new Error('Photo upload failed: network error. Check your connection and retry.'));
      xhr.ontimeout = () => reject(new Error('Photo upload timed out. Please retry.'));
      xhr.onabort = () => reject(new Error('Photo upload was cancelled.'));
      xhr.send(bytes);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
