/**
 * Pure helpers for deduping and ordering ride / live-location updates.
 * No React Native imports so they can be unit tested with `node --test`.
 */

export type Coords = { latitude: number; longitude: number };

const LIVE_COORD_KEYS = new Set(['customer_lat', 'customer_lng']);
const STATUS_RANK: Record<string, number> = {
  pending: 0,
  accepted: 1,
  arrived: 2,
  in_progress: 3,
  completed: 4,
  cancelled: 4,
};

function stableValue(value: unknown, omit?: Set<string>): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) {
    return `[${value.map(item => stableValue(item, omit)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter(key => !(omit?.has(key) ?? false))
      .filter(key => record[key] !== undefined)
      .sort();
    return `{${keys
      .map(key => `${JSON.stringify(key)}:${stableValue(record[key], omit)}`)
      .join(',')}}`;
  }
  return 'null';
}

/** Deep, key-order-independent equality ignoring mirrored live coordinates. */
export function sameRideIgnoringLiveCoords<T extends object>(
  current: T | null | undefined,
  incoming: T | null | undefined,
): boolean {
  if (current === incoming) return true;
  if (!current || !incoming) return false;
  return (
    stableValue(current, LIVE_COORD_KEYS) === stableValue(incoming, LIVE_COORD_KEYS)
  );
}

export function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** True only when `next` is a valid, strictly newer timestamp than `previous`. */
export function isNewerTimestamp(
  previous: number | null | undefined,
  next: number | null | undefined,
): boolean {
  if (next === null || next === undefined || !Number.isFinite(next)) return false;
  if (previous === null || previous === undefined || !Number.isFinite(previous)) return true;
  return next > previous;
}

function field(record: object, key: string): unknown {
  return (record as Record<string, unknown>)[key];
}

function statusOf(record: object): string {
  const value = field(record, 'status');
  return typeof value === 'string' ? value : '';
}

function rankOf(status: string): number {
  return STATUS_RANK[status] ?? -1;
}

function isTerminal(status: string): boolean {
  return status === 'completed' || status === 'cancelled';
}

function maxRideTimestamp(record: object): number | null {
  let latest: number | null = null;
  for (const key of ['updated_at', 'completed_at', 'cancelled_at', 'accepted_at', 'created_at']) {
    const parsed = parseTimestamp(field(record, key));
    if (parsed !== null && (latest === null || parsed > latest)) latest = parsed;
  }
  return latest;
}

function isReleaseToPending(current: object, incoming: object): boolean {
  const currentStatus = statusOf(current);
  if (statusOf(incoming) !== 'pending') return false;
  if (field(incoming, 'driver_id') != null) return false;
  if (field(incoming, 'accepted_at') != null) return false;
  if (currentStatus !== 'accepted' && currentStatus !== 'arrived') return false;
  return field(current, 'driver_id') != null;
}

/**
 * Decide whether an incoming ride row should replace the locally held row.
 * Uses `updated_at` when the payload carries it, then falls back to the ride's
 * own monotonic timestamp fields and status progression (rides table currently
 * has no `updated_at` column).
 */
export function shouldApplyRide<T extends object>(
  current: T | null | undefined,
  incoming: T | null | undefined,
): boolean {
  if (!incoming) return false;
  if (!current) return true;
  if (sameRideIgnoringLiveCoords(current, incoming)) return false;

  const currentUpdated = parseTimestamp(field(current, 'updated_at'));
  const incomingUpdated = parseTimestamp(field(incoming, 'updated_at'));
  if (
    currentUpdated !== null &&
    incomingUpdated !== null &&
    incomingUpdated <= currentUpdated
  ) {
    return false;
  }

  const currentStatus = statusOf(current);
  const incomingStatus = statusOf(incoming);
  if (isTerminal(currentStatus) && incomingStatus !== currentStatus) return false;
  if (isReleaseToPending(current, incoming)) return true;

  const currentMax = maxRideTimestamp(current);
  const incomingMax = maxRideTimestamp(incoming);
  if (currentMax !== null && incomingMax !== null && incomingMax < currentMax) {
    return false;
  }

  const currentRank = rankOf(currentStatus);
  const incomingRank = rankOf(incomingStatus);
  if (currentRank >= 0 && incomingRank >= 0 && incomingRank < currentRank) {
    return false;
  }

  return true;
}

/** Ignore sub-~5m GPS jitter, matching the fallback polling threshold. */
export function coordsDifferEnough(
  current: Coords | null | undefined,
  next: Coords | null | undefined,
  threshold = 0.00005,
): boolean {
  if (!next) return false;
  if (!Number.isFinite(next.latitude) || !Number.isFinite(next.longitude)) return false;
  if (!current) return true;
  return (
    Math.abs(current.latitude - next.latitude) > threshold ||
    Math.abs(current.longitude - next.longitude) > threshold
  );
}
