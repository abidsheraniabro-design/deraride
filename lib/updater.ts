import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';

/**
 * In-app APK updater.
 *
 * Dera Ride is distributed as a GitHub Release APK (not through the Play
 * Store), so the app checks the public `releases/latest` endpoint on launch /
 * foreground resume, compares the tag with the installed version, downloads
 * the new `app-release.apk` into the cache directory and hands it to Android's
 * package installer. Every release from v1.0.15 onward is signed with the same
 * permanent keystore, so the installer updates in place without an uninstall.
 */

export const UPDATE_REPO = 'abidsheraniabro-design/deraride';
export const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const RELEASES_PAGE_URL = `https://github.com/${UPDATE_REPO}/releases/latest`;
export const APP_PACKAGE = 'com.deraride.app';
export const UPDATE_APK_NAME = 'app-release.apk';

const UPDATE_CACHE_KEY = '@deraride/update-check/v1';
const UPDATE_CACHE_TTL_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;
const MIN_APK_BYTES = 10 * 1024 * 1024;

export type UpdateRelease = {
  tag: string;
  version: string;
  name: string;
  notes: string;
  publishedAt: string | null;
  htmlUrl: string;
  apkUrl: string;
  apkSize: number | null;
};

export type UpdateCheckResult = {
  currentVersion: string;
  latest: UpdateRelease | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  /** Time the release data was fetched from GitHub (or read from cache). */
  checkedAt: number;
  fromCache: boolean;
  error: string | null;
};

type UpdateCache = {
  fetchedAt: number;
  release: UpdateRelease | null;
};

export type DownloadProgress = {
  bytesWritten: number;
  totalBytes: number | null;
  percent: number | null;
};

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : 'Unknown error';
}

/** Returns the installed app version, e.g. "1.0.15". */
export function getCurrentVersion(): string {
  const configVersion = Constants.expoConfig?.version ?? null;
  const nativeVersion = Application.nativeApplicationVersion;
  // In Expo Go, nativeApplicationVersion is Expo Go's own version, so prefer
  // the app config version unless this is the real standalone package.
  if (Application.applicationId === APP_PACKAGE && nativeVersion) return nativeVersion;
  return configVersion || nativeVersion || '0.0.0';
}

export function normalizeVersion(value: string | null | undefined): string {
  const trimmed = String(value ?? '').trim();
  const withoutPrefix = trimmed.replace(/^v/i, '');
  return withoutPrefix.split('+')[0].trim();
}

/** Semver-style compare: returns >0 when a is newer than b. */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const normalized = normalizeVersion(value);
    const [core, prerelease] = normalized.split('-', 2);
    const parts = core.split('.').map(part => {
      const parsed = Number.parseInt(part, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
    while (parts.length < 3) parts.push(0);
    return { parts, prerelease: prerelease ?? '' };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (left.parts[i] !== right.parts[i]) return left.parts[i] - right.parts[i];
  }
  if (left.prerelease === right.prerelease) return 0;
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;
  return left.prerelease.localeCompare(right.prerelease);
}

function isUpdateAvailable(current: string, latest: string): boolean {
  return compareVersions(latest, current) > 0;
}

async function readCache(): Promise<UpdateCache | null> {
  try {
    const raw = await AsyncStorage.getItem(UPDATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpdateCache>;
    if (!parsed || typeof parsed.fetchedAt !== 'number') return null;
    const release = parsed.release && typeof parsed.release === 'object' ? (parsed.release as UpdateRelease) : null;
    if (release && (!release.tag || !release.apkUrl)) return { fetchedAt: parsed.fetchedAt, release: null };
    return { fetchedAt: parsed.fetchedAt, release };
  } catch (error) {
    console.log('[updater] cache read failed', errorText(error));
    return null;
  }
}

async function writeCache(cache: UpdateCache): Promise<void> {
  try {
    await AsyncStorage.setItem(UPDATE_CACHE_KEY, JSON.stringify(cache));
  } catch (error) {
    console.log('[updater] cache write failed', errorText(error));
  }
}

type GitHubAsset = {
  name?: string;
  browser_download_url?: string;
  size?: number;
};

type GitHubRelease = {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: GitHubAsset[];
};

function parseRelease(raw: GitHubRelease): UpdateRelease | null {
  if (!raw || raw.draft || raw.prerelease) return null;
  const tag = String(raw.tag_name ?? '').trim();
  if (!tag) return null;
  const version = normalizeVersion(tag);
  if (!/^\d+(\.\d+)*([-.][0-9A-Za-z.-]+)?$/.test(version)) return null;
  const assets = Array.isArray(raw.assets) ? raw.assets : [];
  const asset =
    assets.find(item => item.name === UPDATE_APK_NAME) ??
    assets.find(item => typeof item.name === 'string' && item.name.toLowerCase().endsWith('.apk'));
  if (!asset?.browser_download_url) return null;
  return {
    tag,
    version,
    name: raw.name?.trim() || `Dera Ride ${tag}`,
    notes: raw.body?.trim() || '',
    publishedAt: raw.published_at ?? null,
    htmlUrl: raw.html_url || RELEASES_PAGE_URL,
    apkUrl: asset.browser_download_url,
    apkSize: typeof asset.size === 'number' ? asset.size : null,
  };
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLatestRelease(): Promise<UpdateRelease | null> {
  const response = await fetchWithTimeout(LATEST_RELEASE_API_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DeraRide-Updater',
    },
  });
  if (response.status === 404) {
    console.log('[updater] no releases published yet');
    return null;
  }
  if (!response.ok) {
    const remaining = response.headers.get('x-ratelimit-remaining');
    const hint = response.status === 403 && remaining === '0' ? ' (GitHub API rate limit)' : '';
    throw new Error(`GitHub releases request failed: HTTP ${response.status}${hint}`);
  }
  const data = (await response.json()) as GitHubRelease;
  return parseRelease(data);
}

function buildCheckResult(
  currentVersion: string,
  release: UpdateRelease | null,
  checkedAt: number,
  fromCache: boolean,
  error: string | null,
): UpdateCheckResult {
  return {
    currentVersion,
    latest: release,
    latestVersion: release?.version ?? null,
    updateAvailable: Boolean(release && isUpdateAvailable(currentVersion, release.version)),
    checkedAt,
    fromCache,
    error,
  };
}

/**
 * Returns the cached check result without hitting the network (used by the
 * Profile/About screen to show "last checked" immediately).
 */
export async function getCachedUpdateCheck(): Promise<UpdateCheckResult | null> {
  const cached = await readCache();
  if (!cached) return null;
  return buildCheckResult(getCurrentVersion(), cached.release, cached.fetchedAt, true, null);
}

/**
 * Checks GitHub for the latest release. Uses the 1-hour AsyncStorage cache
 * unless `force` is true (manual "Check for Updates").
 */
export async function checkForUpdate(options?: { force?: boolean }): Promise<UpdateCheckResult> {
  const currentVersion = getCurrentVersion();
  const now = Date.now();
  const cached = await readCache();

  if (!options?.force && cached && now - cached.fetchedAt < UPDATE_CACHE_TTL_MS) {
    console.log(
      `[updater] using cached release check (${cached.release?.tag ?? 'none'}) from ${new Date(cached.fetchedAt).toISOString()}`,
    );
    return buildCheckResult(currentVersion, cached.release, cached.fetchedAt, true, null);
  }

  try {
    const release = await fetchLatestRelease();
    await writeCache({ fetchedAt: now, release });
    const result = buildCheckResult(currentVersion, release, now, false, null);
    console.log(
      `[updater] checked GitHub: current=${currentVersion} latest=${release?.tag ?? 'none'} updateAvailable=${result.updateAvailable}`,
    );
    return result;
  } catch (error) {
    const message = errorText(error);
    console.log('[updater] check failed', message);
    if (cached) {
      return buildCheckResult(currentVersion, cached.release, cached.fetchedAt, true, message);
    }
    return buildCheckResult(currentVersion, null, now, false, message);
  }
}

/** First few lines of the release notes for the update modal. */
export function releaseNotesExcerpt(notes: string, maxLength = 420): string {
  const cleaned = notes
    .replace(/\r/g, '')
    .split('\n')
    .map(line => line.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '• ').trim())
    .filter(Boolean)
    .join('\n');
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength).trimEnd()}…`;
}

/** Download the release APK into cache; returns its file:// URI. */
export async function downloadUpdateApk(
  release: UpdateRelease,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<string> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app updates are only supported on Android.');
  }
  if (!release.apkUrl) {
    throw new Error('This release does not include a downloadable APK.');
  }
  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory) {
    throw new Error('App cache directory is unavailable on this device.');
  }
  const apkUri = `${cacheDirectory}deraride-update.apk`;

  try {
    await FileSystem.deleteAsync(apkUri, { idempotent: true });
  } catch (error) {
    console.log('[updater] could not clear previous update file', errorText(error));
  }

  console.log(`[updater] downloading ${release.tag} APK from ${release.apkUrl}`);
  const resumable = FileSystem.createDownloadResumable(
    release.apkUrl,
    apkUri,
    { headers: { Accept: 'application/octet-stream', 'User-Agent': 'DeraRide-Updater' } },
    data => {
      const total = data.totalBytesExpectedToWrite > 0 ? data.totalBytesExpectedToWrite : null;
      const percent = total ? Math.min(100, Math.round((data.totalBytesWritten / total) * 100)) : null;
      onProgress?.({ bytesWritten: data.totalBytesWritten, totalBytes: total, percent });
    },
  );

  const result = await resumable.downloadAsync();
  if (!result?.uri) throw new Error('Download did not finish. Please try again.');

  const info = await FileSystem.getInfoAsync(result.uri);
  if (!info.exists || info.isDirectory) {
    throw new Error('Downloaded update file is missing.');
  }
  const size = typeof info.size === 'number' ? info.size : 0;
  if (size < MIN_APK_BYTES) {
    await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
    throw new Error('Downloaded update file is incomplete. Please try again.');
  }
  console.log(`[updater] downloaded APK (${size} bytes) to ${result.uri}`);
  return result.uri;
}

/**
 * Opens Android's package installer for the downloaded APK. Needs the
 * REQUEST_INSTALL_PACKAGES permission and "Install unknown apps" allowed for
 * Dera Ride on Android 8+.
 */
export async function installUpdateApk(apkUri: string): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app updates are only supported on Android.');
  }
  const contentUri = await FileSystem.getContentUriAsync(apkUri);
  console.log('[updater] launching package installer');
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    flags: 1,
    type: 'application/vnd.android.package-archive',
  });
}

/** Opens the per-app "Install unknown apps" settings screen (with fallback). */
export async function openInstallPermissionSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const pkg = Application.applicationId || APP_PACKAGE;
  try {
    await IntentLauncher.startActivityAsync('android.settings.MANAGE_UNKNOWN_APP_SOURCES', {
      data: `package:${pkg}`,
    });
  } catch (error) {
    console.log('[updater] unknown-sources settings failed, opening app details', errorText(error));
    await IntentLauncher.startActivityAsync('android.settings.APPLICATION_DETAILS_SETTINGS', {
      data: `package:${pkg}`,
    });
  }
}

// ---- Prompt event bus (auto check + manual check can both open the modal) ----

type UpdatePromptListener = (release: UpdateRelease) => void;
const promptListeners = new Set<UpdatePromptListener>();

export function onUpdatePrompt(listener: UpdatePromptListener): () => void {
  promptListeners.add(listener);
  return () => {
    promptListeners.delete(listener);
  };
}

export function showUpdatePrompt(release: UpdateRelease): void {
  for (const listener of promptListeners) listener(release);
}
