import * as WebBrowser from 'expo-web-browser';
import { makeRedirectUri } from 'expo-auth-session';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

WebBrowser.maybeCompleteAuthSession();

const appScheme = process.env.EXPO_PUBLIC_APP_SCHEME || 'deraride';

type Callback =
  | { kind: 'code'; code: string }
  | { kind: 'tokens'; access_token: string; refresh_token: string };

function parseCallback(rawUrl: string): Callback {
  const url = new URL(rawUrl);
  const code = url.searchParams.get('code');
  if (code) return { kind: 'code', code };
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const access_token = fragment.get('access_token');
  const refresh_token = fragment.get('refresh_token');
  if (access_token && refresh_token) return { kind: 'tokens', access_token, refresh_token };
  const description = url.searchParams.get('error_description') || fragment.get('error_description');
  if (description) throw new Error(description);
  throw new Error('Google sign-in returned no session. Check the Supabase redirect URL allow list.');
}

// One sign-in flow at a time: a second tap while the browser is open reuses the pending
// promise instead of opening a second Google prompt.
let pending: Promise<Session> | null = null;

export function signInWithGoogle(): Promise<Session> {
  if (!pending) {
    pending = runSignIn().finally(() => { pending = null; });
  }
  return pending;
}

async function runSignIn(): Promise<Session> {
  const { data: existing } = await supabase.auth.getSession();
  if (existing.session) return existing.session;

  const redirectTo = makeRedirectUri({ scheme: appScheme });
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error) throw error;
  if (!data.url) throw new Error('Google sign-in URL was not returned.');

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success' || !result.url) throw new Error('Google sign-in was cancelled.');

  // Parse the redirect exactly once, then hand the seed to Supabase exactly once.
  const callback = parseCallback(result.url);
  const { data: exchanged, error: exchangeError } = callback.kind === 'code'
    ? await supabase.auth.exchangeCodeForSession(callback.code)
    : await supabase.auth.setSession({ access_token: callback.access_token, refresh_token: callback.refresh_token });
  if (exchangeError) throw exchangeError;

  const session = exchanged.session || (await supabase.auth.getSession()).data.session;
  if (!session) throw new Error('Google sign-in did not create a Supabase session.');
  return session;
}

export async function signOut() {
  await supabase.auth.signOut();
}
