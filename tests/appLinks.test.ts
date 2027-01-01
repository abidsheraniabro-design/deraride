import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APK_FILENAME,
  buildInviteMessage,
  getLatestApkUrl,
  invitePlatformNote,
  isPermanentApkUrl,
} from '../lib/appLinks.ts';
import {
  clampPercent,
  defaultPhotoFileName,
  uploadProgressPercent,
} from '../lib/uploadProgress.ts';

test('latest APK URL is the permanent latest-release asset link', () => {
  const url = getLatestApkUrl();
  assert.equal(
    url,
    'https://github.com/abidsheraniabro-design/deraride/releases/latest/download/app-release.apk',
  );
  assert.equal(APK_FILENAME, 'app-release.apk');
  assert.equal(isPermanentApkUrl(url), true);
});

test('signed release-assets URLs are rejected', () => {
  assert.equal(
    isPermanentApkUrl(
      'https://release-assets.githubusercontent.com/github-production-release-asset/123/app-release.apk?sig=abc',
    ),
    false,
  );
  assert.equal(
    isPermanentApkUrl(
      'https://github.com/abidsheraniabro-design/deraride/releases/download/v1.0.25/app-release.apk',
    ),
    false,
  );
});

test('invite message contains permanent link and iOS note is graceful', () => {
  const message = buildInviteMessage();
  assert.equal(message, `Dera Ride latest version download karo: ${getLatestApkUrl()}`);
  assert.match(invitePlatformNote('ios'), /Android APK/i);
  assert.match(invitePlatformNote('android'), /permanent latest-version link/i);
});

test('upload progress helper clamps and never moves backwards', () => {
  assert.equal(clampPercent(140), 100);
  assert.equal(clampPercent(-5), 0);
  assert.equal(uploadProgressPercent(50, 200), 25);
  assert.equal(uploadProgressPercent(10, 200, 30), 30);
  assert.equal(uploadProgressPercent(50, 0, 12), 12);
});

test('default photo filename uses asset name or timestamp fallback', () => {
  assert.equal(defaultPhotoFileName('IMG_1234.jpg', 1000), 'IMG_1234.jpg');
  assert.equal(defaultPhotoFileName('folder/IMG_1234.jpg', 1000), 'IMG_1234.jpg');
  assert.equal(defaultPhotoFileName('', 1000), 'photo-1000.jpg');
  assert.equal(defaultPhotoFileName(null, 1700000000000), 'photo-1700000000000.jpg');
});
