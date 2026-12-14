import * as WebBrowser from 'expo-web-browser';
import { makeRedirectUri } from 'expo-auth-session';
import { Linking, Platform } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { supabase, supabaseConfigError } from './supabase';

WebBrowser.maybeCompleteAuthSession();

const appScheme = process.env.EXPO_PUBLIC_APP_SCHEME || 'deraride';
// Supabase must allow this exact URL under Authentication → URL Configuration.
// Override with EXPO_PUBLIC_AUTH_REDIRECT (for example deraride://auth-callback)
// after adding that URL to Supabase.
const redirectTo = process.env.EXPO_PUBLIC_AUTH_REDIRECT || makeRedirectUri({ scheme: appScheme });

const CALLBACK_TIMEOUT_MS = 120_000;
// On Android Expo returns "dismiss" as soon as the app is back in the foreground.
// The deep link can arrive a moment later, so never fail on the first result.
const DISMISS_GRACE_MS = 8_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

export type AuthProgress = (status: string) => void;

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return 'Unknown error';
  }
}

type Callback =
  | { kind: 'code'; code: string }
  | { kind: 'tokens'; access_token: string; refresh_token: string };

function parseCallback(rawUrl: string): Callback {
  const url = new URL(rawUrl);
  const code = url.searchParams.get('code');
  if (code) return { kind: 'code', code };

  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const access_token = fragment.get('access_token') || url.searchParams.get('access_token');
  const refresh_token = fragment.get('refresh_token') || url.searchParams.get('refresh_token');
  if (access_token && refresh_token) return { kind: 'tokens', access_token, refresh_token };

  const description = url.searchParams.get('error_description')
    || fragment.get('error_description')
    || url.searchParams.get('error')
    || fragment.get('error');
  if (description) throw new Error(`Google sign-in failed: ${description}`);
  throw new Error(`Google sign-in returned no session. Callback: ${rawUrl.slice(0, 160)}`);
}

function schemeOf(url: string) {
  return `${url.split('://')[0]}://`;
}

function isAuthCallback(url: string) {
  if (!url.startsWith(schemeOf(redirectTo))) return false;
  return url.includes('code=') || url.includes('access_token=') || url.includes('error');
}

function waitForCallback(startUrl: string, progress: AuthProgress): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let subscription: { remove: () => void } | null = null;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let grace: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      subscription?.remove();
      subscription = null;
      if (timeout) clearTimeout(timeout);
      if (grace) clearTimeout(grace);
      timeout = null;
      grace = null;
    };
    const succeed = (url: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      console.log('[auth] callback received', url.split('?')[0]);
      resolve(url);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      console.warn('[auth] failed:', message);
      reject(new Error(message));
    };

    // Deep-link fallback: works even when the in-app browser cannot report back.
    subscription = Linking.addEventListener('url', event => {
      console.log('[auth] Linking url event', event.url.split('?')[0]);
      if (isAuthCallback(event.url)) succeed(event.url);
    });
    timeout = setTimeout(() => fail(
      `Google sign-in timed out after ${CALLBACK_TIMEOUT_MS / 1000}s. The browser did not return to Dera Ride. ` +
      `Make sure ${redirectTo} is listed in Supabase → Authentication → URL Configuration.`
    ), CALLBACK_TIMEOUT_MS);

    void (async () => {
      try {
        const initial = await Linking.getInitialURL();
        if (initial) console.log('[auth] initial url', initial.split('?')[0]);
        if (initial && isAuthCallback(initial)) {
          succeed(initial);
          return;
        }
      } catch (error) {
        console.warn('[auth] getInitialURL failed', describeError(error));
      }

      try {
        progress(Platform.OS === 'android' ? 'Opening browser…' : 'Opening Google…');
        const result = await WebBrowser.openAuthSessionAsync(startUrl, redirectTo);
        console.log('[auth] browser result', result.type, result.type === 'success' ? result.url.split('?')[0] : '');
        if (result.type === 'success' && result.url) {
          succeed(result.url);
          return;
        }
        if (result.type === 'opened') {
          // The browser is open; keep waiting for the deep link / timeout.
          progress('Complete Google sign-in in the browser, then return to Dera Ride.');
          return;
        }
        grace = setTimeout(() => fail(
          `Google sign-in was cancelled or the browser closed before handing the session back (result: ${result.type}).`
        ), DISMISS_GRACE_MS);
      } catch (error) {
        // No Custom Tabs browser, or the intent could not start. Open the system
        // browser directly and rely on the Linking listener above.
        console.warn('[auth] openAuthSessionAsync failed, trying Linking.openURL:', describeError(error));
        progress('Opening your browser…');
        try {
          await Linking.openURL(startUrl);
        } catch (fallbackError) {
          fail(`Could not open a browser on this device: ${describeError(fallbackError)}`);
        }
      }
    })();
  });
}

// One sign-in flow at a time: a second tap reuses the pending promise instead of
// opening a second Google prompt. The promise is always cleared in finally.
let pending: Promise<Session> | null = null;

export function signInWithGoogle(progress: AuthProgress = () => {}): Promise<Session> {
  if (!pending) pending = runSignIn(progress).finally(() => { pending = null; });
  return pending;
}

async function runSignIn(progress: AuthProgress): Promise<Session> {
  if (supabaseConfigError) throw new Error(supabaseConfigError);

  progress('Checking saved session…');
  const { data: existing } = await withTimeout(
    supabase.auth.getSession(),
    15_000,
    'Timed out while reading the saved session. Check your internet connection and try again.',
  );
  if (existing.session) {
    console.log('[auth] existing session found, skipping browser');
    progress('Already signed in.');
    return existing.session;
  }

  progress('Requesting Google sign-in…');
  const { data, error } = await withTimeout(
    supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo, skipBrowserRedirect: true } }),
    30_000,
    'Supabase did not answer the sign-in request within 30s. Check the internet connection and that the Supabase URL and anon key are valid.',
  );
  if (error) throw new Error(`Supabase OAuth error: ${describeError(error)}`);
  if (!data.url) throw new Error('Supabase returned no Google sign-in URL.');

  const callbackUrl = await waitForCallback(data.url, progress);

  progress('Finishing sign-in…');
  const callback = parseCallback(callbackUrl);
  const { data: exchanged, error: exchangeError } = callback.kind === 'code'
    ? await withTimeout(supabase.auth.exchangeCodeForSession(callback.code), 20_000, 'Timed out while exchanging the Google code for a session.')
    : await withTimeout(supabase.auth.setSession({ access_token: callback.access_token, refresh_token: callback.refresh_token }), 20_000, 'Timed out while storing the Google session.');
  if (exchangeError) throw new Error(`Supabase session exchange failed: ${describeError(exchangeError)}`);

  const session = exchanged.session || (await supabase.auth.getSession()).data.session;
  if (!session) throw new Error('Google sign-in did not create a Supabase session.');
  progress('Signed in. Loading your profile…');
  return session;
}

export function getAuthRedirect() {
  return redirectTo;
}

export async function signOut() {
  await supabase.auth.signOut();
}
