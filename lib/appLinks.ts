/**
 * Central app download / invite links.
 *
 * Always point friends at the permanent GitHub "latest release" asset URL.
 * Temporary signed release-assets.githubusercontent.com URLs expire and must
 * never be shared or persisted.
 */

export const APK_FILENAME = 'app-release.apk';
export const REPO_OWNER = 'abidsheraniabro-design';
export const REPO_NAME = 'deraride';
export const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
export const LATEST_RELEASE_PAGE_URL = `${REPO_URL}/releases/latest`;

export function getLatestApkUrl(): string {
  return `${REPO_URL}/releases/latest/download/${APK_FILENAME}`;
}

/** True only for the permanent latest-release APK URL (never signed temp URLs). */
export function isPermanentApkUrl(url: string): boolean {
  return url.trim() === getLatestApkUrl();
}

export function buildInviteMessage(): string {
  return `Dera Ride latest version download karo: ${getLatestApkUrl()}`;
}

/** Friendly note shown on iOS where the Android APK cannot be installed. */
export function invitePlatformNote(platform: string): string {
  if (platform === 'ios') {
    return 'The download link is the Android APK. Share it with Android friends — iPhone users can install when the iOS build is available.';
  }
  return 'Share the permanent latest-version link with friends. It always downloads the newest Android APK.';
}
