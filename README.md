# Dera Ride

Free-tier ride-hailing MVP with one Expo Router app and customer/driver role-based UI. Supabase is the only backend. Maps use `react-native-maps` with OpenStreetMap tiles, Nominatim geocoding, and the public OSRM demo with a Haversine fallback.

## Setup

1. Create a free Supabase project and enable Google under Authentication → Providers.
2. Register `deraride://` as a redirect URL in Supabase Authentication → URL Configuration and configure the Google OAuth client with the platform redirect details required by Supabase.
3. Copy `.env.example` to `.env` and fill the Supabase URL and anon key.
4. In the Supabase SQL editor, run `supabase/migrations/0001_init.sql`. Deploy the two functions with `supabase functions deploy accept-ride` and `supabase functions deploy complete-ride` if using them from another client.
5. Run `npm install`, then `npx expo start`. Test on a development build or Expo Go where the installed Expo SDK supports the native modules.

The app never creates demo users or rides. A real Google account creates a real Supabase session; every ride, photo, message, live-location row, and rating is written to Supabase.

## Free-tier notes

No Google Maps SDK, Firebase, paid API, card-required service, SMS provider, or paid CI is used. GitHub Actions builds installable debug and unsigned release APK artifacts. The debug APK can be installed for testing; production distribution requires signing the release APK with your own keystore. GitHub-hosted Actions minutes are subject to GitHub's free allowance.

OpenStreetMap tiles require visible attribution: © OpenStreetMap contributors. Nominatim and the OSRM public demo are community services with usage policies and rate limits; the app caches reverse-geocode results in memory and should be deployed with respectful request volume and a proper User-Agent.

## Environment

`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_OSRM_URL`, `EXPO_PUBLIC_NOMINATIM_URL`, and `EXPO_PUBLIC_APP_SCHEME` are documented in `.env.example`. Never commit `.env` or service-role keys.

## Scope and verification

The repository contains the real end-to-end paths for OAuth, role selection, profile/car uploads, booking, realtime pending-ride delivery, driver status transitions, live location broadcast, chat, history, earnings, and rating database support. Device verification still requires a configured Supabase project, Google provider, and a physical Android/iOS run; this repository cannot honestly mark those external checks complete without those credentials and a device.
