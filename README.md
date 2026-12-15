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
4. In the Supabase SQL editor, run `supabase/migrations/0001_init.sql`. Deploy the two functions with `supabase functions deploy accept-ride` and `supabase functions deploy complete-ride` if using them from another client.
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
- Voice messages: tap the mic to record, the check button uploads to the `chat-voice` bucket and inserts a `messages` row with `message_type='voice'`, `audio_url` and `audio_duration` (seconds); bubbles show a play/pause button with progress. Apply `supabase/migrations/0002_chat_voice.sql` to a project that does not have the columns/bucket yet.
- Branding: the blue neon "D" mark is unchanged and now sits on a light monochrome mountain landscape (`icon.png`, 1024x1024). The adaptive icon keeps the same foreground on a light grey background, the splash and login use a charcoal/white/dark-green palette, and "Developed by Abid Sherani" plus the version appear on the open screen, splash image and login footer.

### Sign-in does nothing, or the redirect fails

The login screen shows the exact failure and the redirect URL it used, so the fix is visible on the device:

- **Timed out / cancelled** — the browser never handed control back. Confirm the redirect URL shown on the login screen (default `deraride://`) is listed under Supabase → Authentication → URL Configuration. To use `deraride://auth-callback` instead, add that URL to Supabase and set `EXPO_PUBLIC_AUTH_REDIRECT=deraride://auth-callback` before building.
- **`redirect_to` not allowed** — Supabase rejected the URL before Google opened; add it to the allow list or switch `EXPO_PUBLIC_AUTH_REDIRECT` back to `deraride://`.
- **Could not open a browser** — the device has no browser able to handle the link. Install Chrome or any default browser.
- Sign-in state is intentionally visible: the button shows "Opening Google…" plus the current step, and every exception is printed on screen and to logcat with an `[auth]` prefix (`adb logcat | grep '\[auth\]'`).
