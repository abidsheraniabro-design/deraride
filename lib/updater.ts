import { devLog } from './logger';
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
 * Store), so the app checks the public releases list on launch / foreground
 * resume, keeps only the single highest non-draft/non-prerelease semver
 * release, compares it with the installed version, downloads that one APK
 * into a fixed cache file and hands it to Android's package installer. Every
 * release from v1.0.15 onward is signed with the same permanent keystore, so
 * the installer updates in place without an uninstall.
 */

export const UPDATE_REPO = 'abidsheraniabro-design/deraride';
export const RELEASES_API_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=100`;
export const RELEASES_PAGE_URL = `https://github.com/${UPDATE_REPO}/releases/latest`;
export const APP_PACKAGE = 'com.deraride.app';
export const UPDATE_APK_NAME = 'app-release.apk';
export const UPDATE_APK_FILENAME = 'deraride-update.apk';
export const UPDATER_SKIPPED_KEY = 'updater_skipped_version';

const UPDATE_CACHE_KEY = '@deraride/update-check/v2';
const UPDATE_CACHE_TTL_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;
const MIN_APK_BYTES = 10 * 1024 * 1024;
const MAX_RELEASE_SWITCHES = 4;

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

export type UpdatePromptOptions = {
  /** Manual "Check for Updates" bypasses a persisted "Later" choice. */
  ignoreSkipped?: boolean;
};

export type PreparedUpdate = {
  release: UpdateRelease;
  apkUri: string;
};

export type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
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

/** Strict semver parser accepting an optional leading "v". */
export function parseSemver(value: string | null | undefined): ParsedSemver | null {
  const trimmed = String(value ?? '').trim();
  const match =
    /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
      trimmed,
    );
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return {
    major,
    minor,
    patch,
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

export function formatSemver(parsed: ParsedSemver): string {
  const core = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  return parsed.prerelease.length ? `${core}-${parsed.prerelease.join('.')}` : core;
}

export function normalizeVersion(value: string | null | undefined): string {
  const parsed = parseSemver(value);
  if (parsed) return formatSemver(parsed);
  const trimmed = String(value ?? '').trim();
  const withoutPrefix = trimmed.replace(/^v/i, '');
  return withoutPrefix.split('+')[0].trim();
}

function comparePrerelease(left: string[], right: string[]): number {
  if (!left.length && !right.length) return 0;
  if (!left.length) return 1;
  if (!right.length) return -1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const diff = Number(a) - Number(b);
      if (diff !== 0) return diff;
      continue;
    }
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

/** Semver compare: returns >0 when a is newer than b. */
export function compareVersions(a: string, b: string): number {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (left && right) {
    if (left.major !== right.major) return left.major - right.major;
    if (left.minor !== right.minor) return left.minor - right.minor;
    if (left.patch !== right.patch) return left.patch - right.patch;
    return comparePrerelease(left.prerelease, right.prerelease);
  }
  if (left) return 1;
  if (right) return -1;
  return normalizeVersion(a).localeCompare(normalizeVersion(b));
}

function isUpdateAvailable(current: string, latest: string): boolean {
  return compareVersions(latest, current) > 0;
}

export async function getSkippedUpdateVersion(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(UPDATER_SKIPPED_KEY);
    if (!raw) return null;
    return normalizeVersion(raw) || null;
  } catch (error) {
    devLog('[updater] skipped version read failed', errorText(error));
    return null;
  }
}

export async function setSkippedUpdateVersion(version: string): Promise<void> {
  try {
    await AsyncStorage.setItem(UPDATER_SKIPPED_KEY, normalizeVersion(version));
  } catch (error) {
    devLog('[updater] skipped version write failed', errorText(error));
  }
}

/**
 * True when an automatic prompt should be shown for releaseVersion. A version
 * the user chose "Later" for is suppressed, but any newer semver release
 * prompts again.
 */
export function shouldPromptForUpdate(
  releaseVersion: string,
  skippedVersion: string | null | undefined,
): boolean {
  if (!skippedVersion) return true;
  return compareVersions(releaseVersion, skippedVersion) > 0;
}

async function readCache(): Promise<UpdateCache | null> {
  try {
    const raw = await AsyncStorage.getItem(UPDATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpdateCache>;
    if (!parsed || typeof parsed.fetchedAt !== 'number') return null;
    const release =
      parsed.release && typeof parsed.release === 'object'
        ? (parsed.release as UpdateRelease)
        : null;
    if (release && (!release.tag || !release.apkUrl)) {
      return { fetchedAt: parsed.fetchedAt, release: null };
    }
    return { fetchedAt: parsed.fetchedAt, release };
  } catch (error) {
    devLog('[updater] cache read failed', errorText(error));
    return null;
  }
}

async function writeCache(cache: UpdateCache): Promise<void> {
  try {
    await AsyncStorage.setItem(UPDATE_CACHE_KEY, JSON.stringify(cache));
  } catch (error) {
    devLog('[updater] cache write failed', errorText(error));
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
  published_at?: string | null;
  prerelease?: boolean;
  draft?: boolean;
  assets?: GitHubAsset[];
};

export function parseRelease(raw: GitHubRelease): UpdateRelease | null {
  if (!raw || raw.draft || raw.prerelease) return null;
  const tag = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : '';
  const parsed = parseSemver(tag);
  // Only stable vMAJOR.MINOR.PATCH releases are installable updates.
  if (!parsed || parsed.prerelease.length > 0) return null;
  const version = formatSemver(parsed);
  const assets = Array.isArray(raw.assets) ? raw.assets : [];
  const asset =
    assets.find(item => item.name === UPDATE_APK_NAME) ??
    assets.find(
      item => typeof item.name === 'string' && item.name.toLowerCase().endsWith('.apk'),
    );
  if (!asset?.browser_download_url) return null;
  return {
    tag,
    version,
    name: raw.name?.trim() || `Dera Ride ${tag}`,
    notes: raw.body?.trim() || '',
    publishedAt: typeof raw.published_at === 'string' ? raw.published_at : null,
    htmlUrl: raw.html_url || RELEASES_PAGE_URL,
    apkUrl: asset.browser_download_url,
    apkSize:
      typeof asset.size === 'number' && Number.isFinite(asset.size) ? asset.size : null,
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

/**
 * Fetches the GitHub releases list, drops drafts/prereleases/invalid tags and
 * returns the single release with the highest semver version.
 */
export async function fetchLatestRelease(): Promise<UpdateRelease | null> {
  const response = await fetchWithTimeout(RELEASES_API_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DeraRide-Updater',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  if (response.status === 404) {
    devLog('[updater] releases endpoint not found');
    return null;
  }
  if (!response.ok) {
    const remaining = response.headers.get('x-ratelimit-remaining');
    const hint =
      response.status === 403 && remaining === '0' ? ' (GitHub API rate limit)' : '';
    throw new Error(`GitHub releases request failed: HTTP ${response.status}${hint}`);
  }
  const data = (await response.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error('GitHub releases response was not a list.');
  }
  let highest: UpdateRelease | null = null;
  for (const raw of data as GitHubRelease[]) {
    const candidate = parseRelease(raw);
    if (!candidate) continue;
    if (!highest || compareVersions(candidate.version, highest.version) > 0) {
      highest = candidate;
    }
  }
  return highest;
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
 * Checks GitHub for the highest-semver release. Uses the 1-hour AsyncStorage
 * cache unless `force` is true (manual "Check for Updates").
 */
export async function checkForUpdate(options?: { force?: boolean }): Promise<UpdateCheckResult> {
  const currentVersion = getCurrentVersion();
  const now = Date.now();
  const cached = await readCache();

  if (!options?.force && cached && now - cached.fetchedAt < UPDATE_CACHE_TTL_MS) {
    devLog(
      `[updater] using cached release check (${cached.release?.tag ?? 'none'}) from ${new Date(cached.fetchedAt).toISOString()}`,
    );
    return buildCheckResult(currentVersion, cached.release, cached.fetchedAt, true, null);
  }

  try {
    const release = await fetchLatestRelease();
    await writeCache({ fetchedAt: now, release });
    const result = buildCheckResult(currentVersion, release, now, false, null);
    devLog(
      `[updater] checked GitHub: current=${currentVersion} latest=${release?.tag ?? 'none'} updateAvailable=${result.updateAvailable}`,
    );
    return result;
  } catch (error) {
    const message = errorText(error);
    devLog('[updater] check failed', message);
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
    .map(line =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^[-*]\s*/, '• ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n');
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength).trimEnd()}…`;
}

function getCacheDirectory(): string {
  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory) {
    throw new Error('App cache directory is unavailable on this device.');
  }
  return cacheDirectory;
}

function buildUpdateApkUri(cacheDirectory: string): string {
  const base = cacheDirectory.endsWith('/') ? cacheDirectory : `${cacheDirectory}/`;
  return `${base}${UPDATE_APK_FILENAME}`;
}

async function deleteApkQuietly(uri: string): Promise<void> {
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch (error) {
    devLog('[updater] could not delete cached APK', errorText(error));
  }
}

/**
 * Deletes every cached APK in the app cache directory except an optional file
 * currently being installed. Fixes stale temp APKs queuing extra installs.
 */
export async function cleanupCachedUpdateApks(keepUri?: string | null): Promise<void> {
  if (Platform.OS !== 'android') return;
  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory) return;
  const base = cacheDirectory.endsWith('/') ? cacheDirectory : `${cacheDirectory}/`;
  try {
    const entries = await FileSystem.readDirectoryAsync(base);
    await Promise.all(
      entries
        .filter(name => name.toLowerCase().endsWith('.apk'))
        .map(name => `${base}${name}`)
        .filter(uri => uri !== keepUri)
        .map(uri => deleteApkQuietly(uri)),
    );
  } catch (error) {
    devLog('[updater] could not scan update cache', errorText(error));
  }
  if (keepUri !== buildUpdateApkUri(base)) {
    await deleteApkQuietly(buildUpdateApkUri(base));
  }
}

async function verifyApkFile(apkUri: string): Promise<number> {
  const info = await FileSystem.getInfoAsync(apkUri);
  if (!info.exists || info.isDirectory) {
    await deleteApkQuietly(apkUri);
    throw new Error('Downloaded update file is missing.');
  }
  const size = typeof info.size === 'number' ? info.size : 0;
  if (size < MIN_APK_BYTES) {
    await deleteApkQuietly(apkUri);
    throw new Error('Downloaded update file is incomplete. Please try again.');
  }
  return size;
}

/** Download the release APK into the fixed cache file; returns its file:// URI. */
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
  const cacheDirectory = getCacheDirectory();
  const apkUri = buildUpdateApkUri(cacheDirectory);

  // Remove every old cached APK first so only one installer download exists.
  await cleanupCachedUpdateApks(null);
  await deleteApkQuietly(apkUri);

  devLog(`[updater] downloading ${release.tag} APK from ${release.apkUrl}`);
  try {
    const resumable = FileSystem.createDownloadResumable(
      release.apkUrl,
      apkUri,
      {
        headers: {
          Accept: 'application/octet-stream',
          'User-Agent': 'DeraRide-Updater',
          'Cache-Control': 'no-cache',
        },
      },
      data => {
        const total = data.totalBytesExpectedToWrite > 0 ? data.totalBytesExpectedToWrite : null;
        const percent = total
          ? Math.min(100, Math.round((data.totalBytesWritten / total) * 100))
          : null;
        onProgress?.({ bytesWritten: data.totalBytesWritten, totalBytes: total, percent });
      },
    );

    const result = await resumable.downloadAsync();
    if (!result?.uri) throw new Error('Download did not finish. Please try again.');
    const size = await verifyApkFile(apkUri);
    devLog(`[updater] downloaded APK (${size} bytes) to ${apkUri}`);
    return apkUri;
  } catch (error) {
    await deleteApkQuietly(apkUri);
    throw error;
  }
}

/**
 * Downloads the target release, then re-fetches the releases list immediately
 * before installation. If the highest semver release changed while downloading
 * (or its APK asset was replaced), the old temp APK is deleted and the newest
 * release is downloaded and verified again.
 */
export async function prepareLatestUpdate(
  targetRelease: UpdateRelease,
  options?: {
    resumeApk?: { version: string; uri: string } | null;
    onDownloadStart?: () => void;
    onProgress?: (progress: DownloadProgress) => void;
    onVerifying?: () => void;
    onReleaseChange?: (release: UpdateRelease) => void;
  },
): Promise<PreparedUpdate> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app updates are only supported on Android.');
  }
  let activeRelease = targetRelease;
  let apkUri: string | null = null;

  const resume = options?.resumeApk;
  if (resume && normalizeVersion(resume.version) === activeRelease.version) {
    try {
      const expectedUri = buildUpdateApkUri(getCacheDirectory());
      if (resume.uri === expectedUri) {
        const info = await FileSystem.getInfoAsync(resume.uri);
        if (
          info.exists &&
          !info.isDirectory &&
          typeof info.size === 'number' &&
          info.size >= MIN_APK_BYTES
        ) {
          apkUri = resume.uri;
        }
      }
    } catch (error) {
      devLog('[updater] could not reuse downloaded APK', errorText(error));
      apkUri = null;
    }
    if (!apkUri) await cleanupCachedUpdateApks(null);
  }

  for (let attempt = 0; attempt < MAX_RELEASE_SWITCHES; attempt += 1) {
    if (!apkUri) {
      options?.onDownloadStart?.();
      options?.onProgress?.({ bytesWritten: 0, totalBytes: null, percent: 0 });
      apkUri = await downloadUpdateApk(activeRelease, options?.onProgress);
    }

    options?.onVerifying?.();
    let latest: UpdateRelease | null;
    try {
      // Always hit GitHub directly here; never trust the 1-hour cache right
      // before handing an APK to the package installer.
      latest = await fetchLatestRelease();
    } catch (error) {
      throw new Error(
        `Could not verify the latest release before installing: ${errorText(error)}`,
      );
    }
    if (!latest) {
      await cleanupCachedUpdateApks(null);
      throw new Error('No published release was found on GitHub. Please try again.');
    }
    await writeCache({ fetchedAt: Date.now(), release: latest });

    const matchesHighest =
      compareVersions(latest.version, activeRelease.version) === 0 &&
      latest.apkUrl === activeRelease.apkUrl;
    if (matchesHighest) {
      try {
        await verifyApkFile(apkUri);
      } catch (error) {
        await cleanupCachedUpdateApks(null);
        throw error;
      }
      return { release: activeRelease, apkUri };
    }

    // The highest semver release changed (or its APK asset was replaced):
    // discard the stale temp APK before downloading the newest release.
    await cleanupCachedUpdateApks(null);
    apkUri = null;
    const currentVersion = getCurrentVersion();
    if (!isUpdateAvailable(currentVersion, latest.version)) {
      throw new Error(
        `The latest release changed to v${latest.version}, which is not newer than your installed v${currentVersion}. Please check for updates again.`,
      );
    }
    devLog(
      `[updater] latest release changed ${activeRelease.version} -> ${latest.version}; downloading newest APK`,
    );
    activeRelease = latest;
    options?.onReleaseChange?.(latest);
  }

  await cleanupCachedUpdateApks(null);
  throw new Error('GitHub Releases kept changing while downloading. Please try again.');
}

/**
 * Opens Android's package installer for the already-verified APK. Needs the
 * REQUEST_INSTALL_PACKAGES permission and "Install unknown apps" allowed for
 * Dera Ride on Android 8+. Cleans any other cached APK first so two installs
 * cannot queue up.
 */
export async function installUpdateApk(apkUri: string): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app updates are only supported on Android.');
  }
  const expectedUri = buildUpdateApkUri(getCacheDirectory());
  if (apkUri !== expectedUri) {
    throw new Error('Refusing to install an unexpected update file.');
  }
  await verifyApkFile(apkUri);
  await cleanupCachedUpdateApks(apkUri);
  const contentUri = await FileSystem.getContentUriAsync(apkUri);
  devLog('[updater] launching package installer');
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
    devLog('[updater] unknown-sources settings failed, opening app details', errorText(error));
    await IntentLauncher.startActivityAsync('android.settings.APPLICATION_DETAILS_SETTINGS', {
      data: `package:${pkg}`,
    });
  }
}

// ---- Prompt event bus (auto check + manual check can both open the modal) ----

type UpdatePromptListener = (release: UpdateRelease, options?: UpdatePromptOptions) => void;
const promptListeners = new Set<UpdatePromptListener>();

export function onUpdatePrompt(listener: UpdatePromptListener): () => void {
  promptListeners.add(listener);
  return () => {
    promptListeners.delete(listener);
  };
}

export function showUpdatePrompt(release: UpdateRelease, options?: UpdatePromptOptions): void {
  for (const listener of promptListeners) listener(release, options);
}
