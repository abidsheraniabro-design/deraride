#!/usr/bin/env node
/**
 * Daily cleanup job (GitHub Actions or manual `node scripts/cleanup-chat.mjs`):
 *
 * 1. Finds rides completed or cancelled more than CHAT_RETENTION_DAYS (7) ago
 *    using rides.completed_at / rides.cancelled_at (not messages.created_at).
 * 2. Removes every Storage object referenced by those rides' messages
 *    (chat-voice audio_url and chat image buckets via image_url).
 * 3. Deletes all message rows belonging to those expired rides.
 * 4. Lists chat-voice and deletes orphaned files older than the retention
 *    window that are no longer referenced by any messages.audio_url row.
 * 5. Deletes drivers_live rows for offline drivers and rows not updated for
 *    DRIVER_STALE_MINUTES (15) minutes.
 *
 * Required env:
 *   SUPABASE_URL (or EXPO_PUBLIC_SUPABASE_URL)
 *   SUPABASE_SERVICE_ROLE_KEY
 * Optional env:
 *   CHAT_RETENTION_DAYS (default 7), DRIVER_STALE_MINUTES (default 15),
 *   DRY_RUN=1 to log planned work without deleting anything.
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    'Missing SUPABASE_URL/EXPO_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.',
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PAGE_SIZE = 1000;
const DELETE_BATCH_SIZE = 100;
const RIDE_ID_CHUNK_SIZE = 100;
const VOICE_BUCKET = 'chat-voice';
const CHAT_IMAGE_BUCKETS = new Set(['chat-images', 'chat-media', 'chat-photos', 'ride-photos']);
const RETENTION_DAYS = Number(process.env.CHAT_RETENTION_DAYS || 7);
const DRIVER_STALE_MINUTES = Number(process.env.DRIVER_STALE_MINUTES || 15);
const DRY_RUN = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const NOW = Date.now();
const CHAT_CUTOFF = new Date(NOW - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
const DRIVER_CUTOFF = new Date(NOW - DRIVER_STALE_MINUTES * 60 * 1000).toISOString();

const summary = {
  expiredRides: 0,
  storageObjectsRemoved: 0,
  messagesDeleted: 0,
  orphanedVoiceFilesRemoved: 0,
  staleDriverLocationsDeleted: 0,
  offlineDriverLocationsDeleted: 0,
};

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function log(...args) {
  console.log(`[cleanup ${new Date().toISOString()}]`, ...args);
}

/** Extract { bucket, path } from a Supabase Storage public/signed URL. */
function parseStorageRef(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(
    /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?#]+)\/([^?#]+)/,
  );
  if (!match) return null;
  let bucket = match[1];
  let path = match[2];
  try {
    bucket = decodeURIComponent(bucket);
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw values if the URL is not percent-encoded cleanly.
  }
  path = path.replace(/^\/+/, '');
  if (!bucket || !path) return null;
  return { bucket, path };
}

function isChatBucket(bucket) {
  return bucket === VOICE_BUCKET || CHAT_IMAGE_BUCKETS.has(bucket);
}

async function fetchExpiredRideIds() {
  const ids = new Set();
  const statuses = [
    ['completed', 'completed_at'],
    ['cancelled', 'cancelled_at'],
  ];
  for (const [status, timestampColumn] of statuses) {
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from('rides')
        .select('id')
        .eq('status', status)
        .lt(timestampColumn, CHAT_CUTOFF)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(`Querying expired ${status} rides failed: ${error.message}`);
      for (const row of data || []) ids.add(row.id);
      if (!data || data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
  }
  return [...ids];
}

async function removeStoragePaths(bucket, paths) {
  let removed = 0;
  for (const batch of chunk([...new Set(paths)], DELETE_BATCH_SIZE)) {
    if (DRY_RUN) {
      log(`DRY RUN: would remove ${batch.length} object(s) from ${bucket}`);
      removed += batch.length;
      continue;
    }
    const { error } = await supabase.storage.from(bucket).remove(batch);
    if (error) throw new Error(`Removing objects from ${bucket} failed: ${error.message}`);
    removed += batch.length;
  }
  return removed;
}

async function deleteExpiredRideChats(rideIds) {
  for (const rideChunk of chunk(rideIds, RIDE_ID_CHUNK_SIZE)) {
    const storageByBucket = new Map();
    const messages = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from('messages')
        .select('id,audio_url,image_url')
        .in('ride_id', rideChunk)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(`Querying expired ride messages failed: ${error.message}`);
      for (const row of data || []) {
        messages.push(row);
        for (const url of [row.audio_url, row.image_url]) {
          const ref = parseStorageRef(url);
          if (!ref || !isChatBucket(ref.bucket)) continue;
          if (!storageByBucket.has(ref.bucket)) storageByBucket.set(ref.bucket, new Set());
          storageByBucket.get(ref.bucket).add(ref.path);
        }
      }
      if (!data || data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }

    for (const [bucket, paths] of storageByBucket) {
      summary.storageObjectsRemoved += await removeStoragePaths(bucket, [...paths]);
    }

    if (DRY_RUN) {
      log(`DRY RUN: would delete ${messages.length} message row(s) for ${rideChunk.length} ride(s)`);
      summary.messagesDeleted += messages.length;
      continue;
    }
    const { count, error } = await supabase
      .from('messages')
      .delete({ count: 'exact' })
      .in('ride_id', rideChunk);
    if (error) throw new Error(`Deleting expired ride messages failed: ${error.message}`);
    summary.messagesDeleted += count ?? messages.length;
  }
}

async function fetchReferencedChatPaths() {
  const refs = new Set();
  for (const column of ['audio_url', 'image_url']) {
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from('messages')
        .select(`id,${column}`)
        .not(column, 'is', null)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(`Querying referenced ${column} failed: ${error.message}`);
      for (const row of data || []) {
        const ref = parseStorageRef(row[column]);
        if (ref) refs.add(`${ref.bucket}/${ref.path}`);
      }
      if (!data || data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
  }
  return refs;
}

async function listAllObjects(bucket, prefix = '', out = []) {
  let offset = 0;
  while (true) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, {
      limit: PAGE_SIZE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error(`Listing ${bucket}/${prefix} failed: ${error.message}`);
    const entries = data || [];
    for (const entry of entries) {
      if (!entry.name) continue;
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (!entry.id) {
        // Folder entry: recurse to find files inside it.
        await listAllObjects(bucket, fullPath, out);
      } else {
        out.push({
          path: fullPath,
          created_at: entry.created_at || entry.updated_at || null,
        });
      }
    }
    if (entries.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return out;
}

async function cleanupOrphanedVoiceFiles() {
  const referenced = await fetchReferencedChatPaths();
  const objects = await listAllObjects(VOICE_BUCKET);
  const cutoffMs = Date.parse(CHAT_CUTOFF);
  const orphaned = [];
  for (const object of objects) {
    const createdMs = object.created_at ? Date.parse(object.created_at) : NaN;
    const olderThanCutoff = Number.isFinite(createdMs) ? createdMs < cutoffMs : true;
    if (!olderThanCutoff) continue;
    if (referenced.has(`${VOICE_BUCKET}/${object.path}`)) continue;
    orphaned.push(object.path);
  }
  log(`Found ${objects.length} ${VOICE_BUCKET} file(s), ${orphaned.length} orphaned and older than ${RETENTION_DAYS} days`);
  summary.orphanedVoiceFilesRemoved = await removeStoragePaths(VOICE_BUCKET, orphaned);
}

async function cleanupDriverLocations() {
  // Remove live rows for drivers who are offline.
  const { data: offlineDrivers, error: offlineError } = await supabase
    .from('driver_profiles')
    .select('user_id')
    .eq('is_online', false);
  if (offlineError) throw new Error(`Querying offline drivers failed: ${offlineError.message}`);
  const offlineIds = [...new Set((offlineDrivers || []).map(row => row.user_id).filter(Boolean))];
  for (const batch of chunk(offlineIds, DELETE_BATCH_SIZE)) {
    if (DRY_RUN) {
      summary.offlineDriverLocationsDeleted += batch.length;
      continue;
    }
    const { count, error } = await supabase
      .from('drivers_live')
      .delete({ count: 'exact' })
      .in('driver_id', batch);
    if (error) throw new Error(`Deleting offline driver locations failed: ${error.message}`);
    summary.offlineDriverLocationsDeleted += count ?? 0;
  }

  // Remove live rows not updated for DRIVER_STALE_MINUTES.
  if (DRY_RUN) {
    const { count, error } = await supabase
      .from('drivers_live')
      .select('driver_id', { count: 'exact', head: true })
      .lt('updated_at', DRIVER_CUTOFF);
    if (error) throw new Error(`Counting stale driver locations failed: ${error.message}`);
    summary.staleDriverLocationsDeleted += count ?? 0;
  } else {
    const { count, error } = await supabase
      .from('drivers_live')
      .delete({ count: 'exact' })
      .lt('updated_at', DRIVER_CUTOFF);
    if (error) throw new Error(`Deleting stale driver locations failed: ${error.message}`);
    summary.staleDriverLocationsDeleted += count ?? 0;
  }
}

async function main() {
  log(
    DRY_RUN ? 'DRY RUN: no data will be deleted' : 'Starting cleanup',
    `(retention=${RETENTION_DAYS}d, driverStale=${DRIVER_STALE_MINUTES}m)`,
  );

  const expiredRideIds = await fetchExpiredRideIds();
  summary.expiredRides = expiredRideIds.length;
  log(`Found ${expiredRideIds.length} ride(s) completed/cancelled before ${CHAT_CUTOFF}`);
  if (expiredRideIds.length) await deleteExpiredRideChats(expiredRideIds);

  await cleanupOrphanedVoiceFiles();
  await cleanupDriverLocations();

  log('Cleanup finished:', JSON.stringify(summary));
}

main().catch(error => {
  console.error('[cleanup] FAILED:', error instanceof Error ? error.message : error);
  process.exit(1);
});
