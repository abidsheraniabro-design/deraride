/** Pure upload-progress and filename helpers (unit-testable, no RN imports). */

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function uploadProgressPercent(
  loaded: number,
  total: number,
  previous = 0,
): number {
  const safePrevious = clampPercent(previous);
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0) {
    return safePrevious;
  }
  const next = clampPercent((loaded / total) * 100);
  // Upload progress must never move backwards on a single upload attempt.
  return Math.max(safePrevious, next);
}

/** Asset filename when present, else `photo-<timestamp>.jpg`. */
export function defaultPhotoFileName(
  fileName?: string | null,
  now: number = Date.now(),
): string {
  const cleaned = (fileName || '').trim().split('/').pop()?.trim() || '';
  if (cleaned) return cleaned;
  return `photo-${now}.jpg`;
}
