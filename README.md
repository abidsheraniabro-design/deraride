<p align="center">
  <img src="assets/images/icon.png" width="140" alt="Dera Ride neon D with map pin and car" />
</p>

<h1 align="center">Dera Ride</h1>

<p align="center">Neon "D" brand mark: launcher icon, adaptive icon, monochrome themed icon, notification icon and splash all generated from <code>assets/brand/dera-ride-mark.png</code> into <code>assets/images/</code>.</p>

Free-tier ride-hailing MVP with one Expo Router app and customer/driver role-based UI. Supabase is the only backend. Maps are a Leaflet + OpenStreetMap page inside `react-native-webview` (no Google Maps SDK, no API key), with Nominatim geocoding and the public OSRM demo with a Haversine fallback.

## Setup

1. Create a free Supabase project and enable Google under Authentication → Providers.
2. Register `deraride://` as a redirect URL in Supabase Authentication → URL Configuration and configure the Google OAuth client with the platform redirect details required by Supabase.
3. Copy `.env.example` to `.env` and fill the Supabase URL and anon key.
4. In the Supabase SQL editor, run `supabase/migrations/0001_init.sql`, `supabase/migrations/0002_chat_voice.sql`, `supabase/migrations/0003_storage_and_voice_fix.sql`, `supabase/migrations/0004_book_ride.sql`, and `supabase/migrations/0005_ride_chat_contact.sql` in order. (`0005` is idempotent and only re-asserts the existing permissive SELECT policies + Realtime publication for the ride chat contact header, so projects that already ran `0001` need no behaviour change.) Deploy the two functions with `supabase functions deploy accept-ride` and `supabase functions deploy complete-ride` if using them from another client.
   - Also add the GitHub repository secret `SUPABASE_SERVICE_ROLE_KEY` (Supabase Dashboard → Project Settings → API → `service_role` key). The daily cleanup workflow needs it plus the existing `EXPO_PUBLIC_SUPABASE_URL` secret; never put this key in `.env`, the app bundle, or `EXPO_PUBLIC_*` variables.
5. Run `npm install`, then `npx expo start`. Test on a development build or Expo Go where the installed Expo SDK supports the native modules.

The app never creates demo users or rides. A real Google account creates a real Supabase session; every ride, photo, message, live-location row, and rating is written to Supabase.

## Free-tier notes

No Google Maps SDK, Firebase, paid API, card-required service, SMS provider, or paid CI is used. GitHub Actions builds installable debug and unsigned release APK artifacts. The debug APK can be installed for testing; production distribution requires signing the release APK with your own keystore. GitHub-hosted Actions minutes are subject to GitHub's free allowance.

OpenStreetMap tiles require visible attribution, which Leaflet renders: © OpenStreetMap contributors. The map page loads Leaflet from unpkg and tiles from tile.openstreetmap.org, so the map needs a connection; markers, booking, and routing continue to work from cached state when tiles fail. Nominatim and the OSRM public demo are community services with usage policies and rate limits; the app caches reverse-geocode results in memory and should be deployed with respectful request volume and a proper User-Agent.

## Environment

`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_OSRM_URL`, `EXPO_PUBLIC_NOMINATIM_URL`, and `EXPO_PUBLIC_APP_SCHEME` are documented in `.env.example`. Never commit `.env` or service-role keys.

CI reads the Supabase values from repository secrets of the same name and inlines them into the JS bundle. The build fails on purpose when either secret is missing, and a step afterwards greps the bundle inside the APK to prove the URL made it in.

## Install the APK

Download and install the newest build from the [releases page](https://github.com/abidsheraniabro-design/deraride/releases). Allow "Install unknown apps" for the browser or file manager when Android asks.

CI signs each build with a freshly generated testing key (`signingConfigs.debug`), so a new APK does not upgrade over an earlier install: uninstall the old copy first. Account data lives in Supabase, so signing in again restores it.

## If the release APK closes right after launch

1. Connect the phone with USB debugging enabled, then run `adb logcat -c && adb logcat | grep -iE "deraride|AndroidRuntime|FATAL|ReactNative"` and launch the app.
2. A JavaScript error shows up as `ReactNativeJS` with a message like `Missing Supabase environment variables`; native failures show as `AndroidRuntime: FATAL EXCEPTION` above the first `com.deraride.app` frame.
3. `adb shell pm list packages | grep deraride` confirms the package, `adb shell dumpsys package com.deraride.app | grep -E "versionName|versionCode"` confirms the installed version.

## Scope and verification

The repository contains the real end-to-end paths for OAuth, role selection, profile/car uploads, booking, realtime pending-ride delivery, driver status transitions, live location broadcast, chat, history, earnings, and rating database support. Device verification still requires a configured Supabase project, Google provider, and a physical Android/iOS run; this repository cannot honestly mark those external checks complete without those credentials and a device.

## Notes for release builds

- The app runs on the legacy React Native architecture (`newArchEnabled: false` in `app.json`) because the release build was unstable with the New Architecture on RN 0.81.
- The map is HTML/Leaflet inside a WebView, so a missing Google Maps key cannot crash the app.
- Google sign-in runs one browser session at a time: a pending flow is reused instead of opening a second consent screen, and the redirect URL is parsed once before the session is stored.
- Ride chat (customer and driver) uses one shared screen: message bubbles with HH:mm timestamps, realtime inserts, auto-scroll, and a resizing keyboard via `softwareKeyboardLayoutMode: "resize"` plus `KeyboardAvoidingView` and safe-area bottom padding.
- Storage-saving uploads (v1.0.8): profile avatars and driver/car photos are resized in-app with `expo-image-manipulator` so the longest edge is at most 1024px (aspect ratio kept), re-encoded as JPEG at quality 0.65 (EXIF metadata stripped), and uploaded as raw bytes (no `FormData`) to fixed keys `avatars/{user_id}/avatar.jpg` and `car-photos/{user_id}/car.jpg` with `upsert: true`, so re-uploading overwrites the old file instead of leaving duplicates.
- Voice messages: tap the mic to record, capped at 20 seconds and recorded as low-bitrate mono AAC/M4A (48 kbps, about 120 KB max); the check button uploads to `chat-voice/{ride_id}/{uuid}.m4a` and inserts a `messages` row with `message_type='voice'`, `audio_url` and `audio_duration` (seconds); bubbles show a play/pause button with progress. Apply `supabase/migrations/0002_chat_voice.sql` and `0003_storage_and_voice_fix.sql` on an existing project (0003 also creates the `avatars`/`car-photos` buckets and allows voice rows in the message content check).
- Chats clean themselves up: the ride chat screen shows "Chats are automatically deleted 7 days after the ride ends." The scheduled GitHub Actions workflow `.github/workflows/cleanup-chat.yml` runs `scripts/cleanup-chat.mjs` daily (and on manual dispatch) with `SUPABASE_SERVICE_ROLE_KEY` from GitHub Secrets. It selects rides whose `completed_at` or `cancelled_at` is older than 7 days, removes the `chat-voice` audio and chat image files referenced by their messages' `audio_url`/`image_url`, deletes those message rows, removes orphaned `chat-voice` objects older than 7 days that are no longer referenced in the database, and deletes `drivers_live` rows for offline drivers or rows not updated in 15+ minutes. Set `DRY_RUN=1` locally to preview counts without deleting. Required secret: `SUPABASE_SERVICE_ROLE_KEY` (alongside `EXPO_PUBLIC_SUPABASE_URL`).
- Camera + gallery photos (v1.0.9): tapping "Add Car Photo", "Add Profile Photo" or "Change Profile Photo" offers "Take Photo (Camera)" and "Choose from Gallery". Camera asks for runtime permission via `ImagePicker.requestCameraPermissionsAsync()` (CAMERA permission + expo-image-picker permission strings are configured in `app.json`); denied/blocked permission shows a clear on-screen "Picking photo failed: ..." error. Pickers use `quality: 0.5, base64: true`, then `expo-image-manipulator` resizes the longest edge to 800px (fallback 640px if still large), re-encodes JPEG at quality 0.55 (fallback 0.5) with EXIF stripped, reads base64 from the compressed file with `expo-file-system`, and uploads an `ArrayBuffer` to `car-photos/{user_id}/car.jpg` / `avatars/{user_id}/avatar.jpg` with `upsert: true`. Each step reports its exact error on screen (`Picking photo failed`, `Compressing photo failed`, `Reading base64 failed`, `Photo upload failed`, `Profile save failed`) and logs the full error object.
- Android release networking (v1.0.9): photo and voice uploads send an `ArrayBuffer` (decoded with `base64-arraybuffer` for images, `File.arrayBuffer()` for voice) instead of `FormData`/`Blob`; storage uploads and driver profile saves use a 30-second timeout with one retry; driver onboarding shows each step's exact error on screen and logs the full error object; `android/app/proguard-rules.pro` keeps OkHttp/Okio and React Native network classes; the main `AndroidManifest.xml` declares `android.permission.INTERNET` (also listed in `app.json` permissions) and CI verifies it in the built APK.
- Ride chat contact header (v1.0.10): while a ride is active (`accepted` / `arrived` / `in_progress`), the shared `RideChat` screen shows a compact white card above the messages for both roles, fetched from the ride participants: the other party's `profiles.full_name`, `avatar_url`, `phone` (tap to call via `tel:`, WhatsApp button, and a "Not provided" fallback), and an approximate city from Nominatim reverse geocoding (`addressdetails=1`, city/town/village/county, fallback to the first segment of `pickup_address` as "Pickup area: …"). The city is cached for 24 hours in AsyncStorage per ride+user (`@deraride/city/...`) and is only re-geocoded when the location moves more than 3 km; driver coordinates come from `drivers_live` (realtime + fallback to pickup when absent/stale/offline), customer coordinates come from the ride pickup point. When the other party is the driver, the card also shows `driver_profiles` car model/colour/year, number plate and a car photo thumbnail. Tapping the avatar or car thumbnail opens a full-screen preview modal with pinch/double-tap zoom and a close button (`components/ImagePreviewModal.tsx`); broken image URLs fall back to initials / a car icon. Existing chat bubbles, voice notes, auto-scroll, branding and the keyboard resize fix are unchanged.
- Booking: the customer Book Ride button calls the `book_ride` RPC (`supabase/migrations/0004_book_ride.sql`, backed by the unique partial index `one_pending_ride_per_customer`), is disabled while submitting, and then stays in a 12-second cooldown. The driver dashboard listens for pending ride INSERTs, UPDATEs (including cancellations that immediately dismiss the shown popup), and DELETEs, shows only the latest pending ride popup per customer, and polls pending rides every 4 seconds as a fallback because RLS can hide cancelled-ride UPDATE events.
- Branding: the blue neon "D" mark is unchanged and now sits on a light monochrome mountain landscape (`icon.png`, 1024x1024). The adaptive icon keeps the same foreground on a light grey background, the splash and login use a charcoal/white/dark-green palette, and "Developed by Abid Sherani" plus the version appear on the open screen, splash image and login footer.

### Sign-in does nothing, or the redirect fails

The login screen shows the exact failure and the redirect URL it used, so the fix is visible on the device:

- **Timed out / cancelled** — the browser never handed control back. Confirm the redirect URL shown on the login screen (default `deraride://`) is listed under Supabase → Authentication → URL Configuration. To use `deraride://auth-callback` instead, add that URL to Supabase and set `EXPO_PUBLIC_AUTH_REDIRECT=deraride://auth-callback` before building.
- **`redirect_to` not allowed** — Supabase rejected the URL before Google opened; add it to the allow list or switch `EXPO_PUBLIC_AUTH_REDIRECT` back to `deraride://`.
- **Could not open a browser** — the device has no browser able to handle the link. Install Chrome or any default browser.
- Sign-in state is intentionally visible: the button shows "Opening Google…" plus the current step, and every exception is printed on screen and to logcat with an `[auth]` prefix (`adb logcat | grep '\[auth\]'`).
