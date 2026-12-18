#!/usr/bin/env node
/**
 * MANUAL pre-pilot cleanup (never scheduled, never auto-run by CI).
 *
 * Deletes old test rides + their messages + referenced chat media, and removes
 * orphaned files from Supabase Storage buckets that are no longer referenced by
 * any database row. The daily 7-day cleanup workflow
 * (.github/workflows/cleanup-chat.yml -> scripts/cleanup-chat.mjs) is separate
 * and stays untouched.
 *
 * SAFE BY DEFAULT: without `--apply` this script only prints what it would
 * delete (dry run).
 *
 * Required env:
 *   SUPABASE_URL (or EXPO_PUBLIC_SUPABASE_URL)
 *   SUPABASE_SERVICE_ROLE_KEY   (server-side only; never put in the app)
 *
 * Usage:
 *   node scripts/pilot-cleanup.mjs --before=2026-12-01T00:00:00Z
 *   node scripts/pilot-cleanup.mjs --before=2026-12-01T00:00:00Z --apply
 *   node scripts/pilot-cleanup.mjs --ride-ids=<uuid1>,<uuid2> --apply
 *   node scripts/pilot-cleanup.mjs --before=... --apply --include-active
 *   node scripts/pilot-cleanup.mjs --before=... --skip-orphans
 *
 * Options:
 *   --before=<ISO>     Select rides created before this timestamp. Default
 *                      statuses are completed/cancelled; add --include-active
 *                      to also select pending/accepted/arrived/in_progress.
 *   --ride-ids=a,b     Explicitly target these ride IDs (any status/cutoff).
 *   --include-active   With --before, include active ride statuses too.
 *   --skip-orphans     Skip the Storage orphan scan/deletion.
 *   --apply            Actually delete. Omit for a dry run.
 *
 * Orphan scan buckets: chat-voice, avatars, car-photos, ride-photos,
 * chat-images, chat-media, chat-photos. Only objects older than --before
 * (or older than the moment the script starts when only --ride-ids is given)
 * and not referenced by messages.audio_url/messages.image_url,
 * profiles.avatar_url, driver_profiles.car_photo_url/license_photo_url are
 * removed. Missing/legacy buckets are skipped with a log line.
 */
import { createClient } from '@supabase/supabase-js';

const PAGE_SIZE = 1000;
const DELETE_BATCH_SIZE = 100;
const CHUNK_SIZE = 100;
const ORPHAN_BUCKETS = [
  'chat-voice',
  'avatars',
  'car-photos',
  'ride-photos',
  'chat-images',
  'chat-media',
  'chat-photos',
];
const DEFAULT_STATUSES = ['completed', 'cancelled'];

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function usage(message) {
  console.error(`[pilot-cleanup] ${message}`);
  console.error(
    'Usage: node scripts/pilot-cleanup.mjs --before=<ISO> [--apply] [--include-active] [--skip-orphans]\n' +
      '   or: node scripts/pilot-cleanup.mjs --ride-ids=<uuid1>,<uuid2> [--apply] [--skip-orphans]',
  );
  process.exit(1);
}

function parseArgs(argv) {
  const opts = {
    apply: false,
    before: null,
    rideIds: [],
    includeActive: false,
    skipOrphans: false,
  };
  for (const arg of argv) {
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--dry-run') opts.apply = false;
    else if (arg === '--include-active') opts.includeActive = true;
    else if (arg === '--skip-orphans') opts.skipOrphans = true;
    else if (arg.startsWith('--before=')) opts.before = arg.slice('--before='.length).trim();
    else if (arg.startsWith('--ride-ids=')) {
      opts.rideIds = arg
        .slice('--ride-ids='.length)
        .split(',')
        .map(value => value.trim())
        .filter(Boolean);
    } else if (arg === '--help' || arg === '-h') {
      usage('Help requested.');
    } else {
      usage(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function log(...args) {
  console.log(`[pilot-cleanup ${new Date().toISOString()}]`, ...args);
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
    // Keep raw values if percent-decoding fails.
  }
  path = path.replace(/^\/+/, '');
  if (!bucket || !path) return null;
  return { bucket, path };
}

const opts = parseArgs(process.argv.slice(2));
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  usage(
    'Missing SUPABASE_URL/EXPO_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.',
  );
}
if (!opts.before && opts.rideIds.length === 0) {
  usage('Refusing to run without an explicit --before=<ISO> cutoff or --ride-ids=<...>.');
}

let beforeIso = null;
if (opts.before) {
  const ms = Date.parse(opts.before);
  if (!Number.isFinite(ms)) usage(`Invalid --before timestamp: ${opts.before}`);
  beforeIso = new Date(ms).toISOString();
}
const orphanCutoffMs = beforeIso ? Date.parse(beforeIso) : Date.now();

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const summary = {
  mode: opts.apply ? 'APPLY' : 'DRY RUN',
  cutoff: beforeIso || '(explicit ride IDs only)',
  selectedRides: 0,
  selectedRidesByStatus: {},
  messagesToDelete: 0,
  referencedMediaForSelectedRides: 0,
  referencedMediaRemoved: 0,
  storageObjectsFromDeletedMessages: 0,
  orphanedStorageObjectsFound: 0,
  orphanedStorageObjectsRemoved: 0,
  orphanedByBucket: {},
  deletedRides: 0,
  deletedMessages: 0,
};

async function fetchSelectedRides() {
  if (opts.rideIds.length > 0) {
    const rides = [];
    for (const ids of chunk(opts.rideIds, CHUNK_SIZE)) {
      const { data, error } = await supabase
        .from('rides')
        .select('id,status,created_at')
        .in('id', ids)
        .order('id', { ascending: true });
      if (error) throw new Error(`Querying explicit rides failed: ${error.message}`);
      rides.push(...(data || []));
    }
    const found = new Set(rides.map(ride => ride.id));
    const missing = opts.rideIds.filter(id => !found.has(id));
    if (missing.length) log(`Warning: ${missing.length} ride ID(s) not found: ${missing.join(', ')}`);
    return rides;
  }

  const statuses = opts.includeActive
    ? ['pending', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled']
    : DEFAULT_STATUSES;
  const rides = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('rides')
      .select('id,status,created_at')
      .in('status', statuses)
      .lt('created_at', beforeIso)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Querying rides before cutoff failed: ${error.message}`);
    rides.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rides;
}

async function fetchMessagesForRides(rideIds) {
  const messages = [];
  for (const rideChunk of chunk(rideIds, CHUNK_SIZE)) {
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from('messages')
        .select('id,ride_id,audio_url,image_url')
        .in('ride_id', rideChunk)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(`Querying messages for selected rides failed: ${error.message}`);
      messages.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
  }
  return messages;
}

async function removeStoragePaths(bucket, paths) {
  let removed = 0;
  for (const batch of chunk([...new Set(paths)], DELETE_BATCH_SIZE)) {
    if (!opts.apply) {
      removed += batch.length;
      continue;
    }
    const { error } = await supabase.storage.from(bucket).remove(batch);
    if (error) {
      // A missing legacy bucket should not abort the rest of the cleanup.
      if (/bucket not found/i.test(error.message)) {
        log(`Bucket ${bucket} not found; skipping ${batch.length} object(s).`);
        continue;
      }
      throw new Error(`Removing objects from ${bucket} failed: ${error.message}`);
    }
    removed += batch.length;
  }
  return removed;
}

function collectRefs(rows, columns) {
  const refs = [];
  for (const row of rows) {
    for (const column of columns) {
      const ref = parseStorageRef(row[column]);
      if (ref) refs.push(ref);
    }
  }
  return refs;
}

async function deleteSelectedRides(rides, messages) {
  const rideIds = rides.map(ride => ride.id);
  const mediaByBucket = new Map();
  for (const ref of collectRefs(messages, ['audio_url', 'image_url'])) {
    if (!mediaByBucket.has(ref.bucket)) mediaByBucket.set(ref.bucket, new Set());
    mediaByBucket.get(ref.bucket).add(ref.path);
  }

  summary.referencedMediaForSelectedRides = [...mediaByBucket.values()].reduce(
    (total, paths) => total + paths.size,
    0,
  );
  for (const [bucket, paths] of mediaByBucket) {
    summary.referencedMediaRemoved += await removeStoragePaths(bucket, [...paths]);
  }

  if (!opts.apply) {
    summary.deletedMessages = messages.length;
    summary.deletedRides = rides.length;
    return;
  }

  for (const rideChunk of chunk(rideIds, CHUNK_SIZE)) {
    const { count, error } = await supabase
      .from('messages')
      .delete({ count: 'exact' })
      .in('ride_id', rideChunk);
    if (error) throw new Error(`Deleting messages for selected rides failed: ${error.message}`);
    summary.deletedMessages += count ?? 0;
  }
  for (const rideChunk of chunk(rideIds, CHUNK_SIZE)) {
    // ratings and ride_hides cascade from rides.
    const { count, error } = await supabase
      .from('rides')
      .delete({ count: 'exact' })
      .in('id', rideChunk);
    if (error) throw new Error(`Deleting selected rides failed: ${error.message}`);
    summary.deletedRides += count ?? 0;
  }
}

async function fetchAllColumnValues(table, column, keyColumn = 'id') {
  const rows = [];
  let from = 0;
  const select = [keyColumn, column].join(',');
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select(select)
      .not(column, 'is', null)
      .order(keyColumn, { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Querying ${table}.${column} failed: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

async function fetchReferencedPaths(selectedMessageRideIds) {
  const refs = new Set();

  // Messages: skip rows that will be deleted; all other messages remain.
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('messages')
      .select('id,ride_id,audio_url,image_url')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Querying remaining message references failed: ${error.message}`);
    for (const row of data || []) {
      if (selectedMessageRideIds.has(row.ride_id)) continue;
      for (const column of ['audio_url', 'image_url']) {
        const ref = parseStorageRef(row[column]);
        if (ref) refs.add(`${ref.bucket}/${ref.path}`);
      }
    }
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  // Profile and vehicle photos stay referenced even if unrelated to rides.
  for (const row of await fetchAllColumnValues('profiles', 'avatar_url', 'id')) {
    const ref = parseStorageRef(row.avatar_url);
    if (ref) refs.add(`${ref.bucket}/${ref.path}`);
  }
  for (const row of await fetchAllColumnValues('driver_profiles', 'car_photo_url', 'user_id')) {
    const ref = parseStorageRef(row.car_photo_url);
    if (ref) refs.add(`${ref.bucket}/${ref.path}`);
  }
  for (const row of await fetchAllColumnValues('driver_profiles', 'license_photo_url', 'user_id')) {
    const ref = parseStorageRef(row.license_photo_url);
    if (ref) refs.add(`${ref.bucket}/${ref.path}`);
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
    if (error) {
      if (/bucket not found/i.test(error.message)) return null;
      throw new Error(`Listing ${bucket}/${prefix} failed: ${error.message}`);
    }
    const entries = data || [];
    for (const entry of entries) {
      if (!entry.name) continue;
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (!entry.id) {
        const nested = await listAllObjects(bucket, fullPath, out);
        if (nested === null) return null;
      } else {
        out.push({ path: fullPath, created_at: entry.created_at || entry.updated_at || null });
      }
    }
    if (entries.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return out;
}

async function cleanupOrphanedStorage(selectedMessageRideIds) {
  const referenced = await fetchReferencedPaths(selectedMessageRideIds);
  log(`Loaded ${referenced.size} referenced storage path(s) from the database`);

  for (const bucket of ORPHAN_BUCKETS) {
    const objects = await listAllObjects(bucket);
    if (objects === null) {
      log(`Bucket ${bucket} not present; skipping.`);
      continue;
    }
    const orphaned = [];
    for (const object of objects) {
      const createdMs = object.created_at ? Date.parse(object.created_at) : NaN;
      const olderThanCutoff = Number.isFinite(createdMs) ? createdMs < orphanCutoffMs : true;
      if (!olderThanCutoff) continue;
      if (referenced.has(`${bucket}/${object.path}`)) continue;
      orphaned.push(object.path);
    }
    if (orphaned.length) {
      summary.orphanedByBucket[bucket] = orphaned.length;
      summary.orphanedStorageObjectsFound += orphaned.length;
      log(`[${bucket}] ${orphaned.length} orphaned object(s) older than cutoff`);
      summary.orphanedStorageObjectsRemoved += await removeStoragePaths(bucket, orphaned);
    } else {
      log(`[${bucket}] no orphaned objects (${objects.length} listed)`);
    }
  }
}

async function main() {
  log(
    `${opts.apply ? 'APPLY (destructive)' : 'DRY RUN (no data will be deleted)'} — cutoff=${summary.cutoff}`,
  );

  const rides = await fetchSelectedRides();
  summary.selectedRides = rides.length;
  for (const ride of rides) {
    summary.selectedRidesByStatus[ride.status] =
      (summary.selectedRidesByStatus[ride.status] || 0) + 1;
  }
  log(`Selected ${rides.length} ride(s): ${JSON.stringify(summary.selectedRidesByStatus)}`);

  let messages = [];
  if (rides.length) {
    messages = await fetchMessagesForRides(rides.map(ride => ride.id));
    summary.messagesToDelete = messages.length;
    log(`Selected ${messages.length} message(s) belonging to those rides`);
    await deleteSelectedRides(rides, messages);
  }

  if (!opts.skipOrphans) {
    const selectedMessageRideIds = new Set(rides.map(ride => ride.id));
    await cleanupOrphanedStorage(selectedMessageRideIds);
  } else {
    log('Skipping orphaned storage scan (--skip-orphans)');
  }

  log(`Finished (${opts.apply ? 'APPLIED' : 'DRY RUN — re-run with --apply to delete'}):`);
  log(JSON.stringify(summary, null, 2));
}

main().catch(error => {
  console.error(
    '[pilot-cleanup] FAILED:',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
