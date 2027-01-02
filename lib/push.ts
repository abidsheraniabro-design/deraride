import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Href } from 'expo-router';
import { devLog } from './logger';
import { supabase } from './supabase';

export const PUSH_ENABLED_KEY_PREFIX = 'push_notifications_';
export const PUSH_TOKEN_KEY_PREFIX = 'push_token_';
export const PUSH_CHANNEL_ID = 'ride-updates';

export type PushSyncResult = {
  ok: boolean;
  status: 'registered' | 'disabled' | 'permission_denied' | 'unsupported' | 'unavailable' | 'error';
  message?: string;
};

async function ensureAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
    name: 'Ride updates',
    description: 'Driver accepted, arrived, ride started and completed alerts.',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 250, 200, 250],
    enableVibrate: true,
    showBadge: true,
  });
}

export async function loadPushEnabled(userId?: string | null): Promise<boolean> {
  if (!userId) return false;
  try {
    const raw = await AsyncStorage.getItem(`${PUSH_ENABLED_KEY_PREFIX}${userId}`);
    return raw !== '0';
  } catch {
    return true;
  }
}

export async function savePushEnabled(userId: string, enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(`${PUSH_ENABLED_KEY_PREFIX}${userId}`, enabled ? '1' : '0');
}

export async function registerPushToken(userId: string): Promise<PushSyncResult> {
  if (Platform.OS !== 'android') {
    return { ok: false, status: 'unsupported', message: 'Background push notifications are configured for Android FCM builds.' };
  }
  try {
    await ensureAndroidChannel();
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) {
      permission = await Notifications.requestPermissionsAsync();
    }
    if (!permission.granted) {
      return {
        ok: false,
        status: 'permission_denied',
        message: 'Notification permission is off. Allow notifications in Android settings to receive ride pushes.',
      };
    }

    const deviceToken = await Notifications.getDevicePushTokenAsync();
    const token = typeof deviceToken.data === 'string' ? deviceToken.data.trim() : '';
    if (!token) {
      return {
        ok: false,
        status: 'unavailable',
        message: 'Could not get an FCM token. Add Firebase google-services.json to the build.',
      };
    }

    const platform = deviceToken.type === 'ios' ? 'ios' : 'android';
    const previous = await AsyncStorage.getItem(`${PUSH_TOKEN_KEY_PREFIX}${userId}`);
    if (previous && previous !== token) {
      await supabase
        .from('device_tokens')
        .delete()
        .eq('user_id', userId)
        .eq('token', previous);
    }

    const { error } = await supabase.from('device_tokens').upsert(
      {
        user_id: userId,
        token,
        platform,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,token' },
    );
    if (error) {
      const missingTable = /device_tokens|schema cache|does not exist/i.test(
        `${error.code || ''} ${error.message || ''}`,
      );
      return {
        ok: false,
        status: 'error',
        message: missingTable
          ? 'Run supabase/migrations/0013_device_tokens.sql in Supabase to enable push tokens.'
          : error.message,
      };
    }

    await AsyncStorage.setItem(`${PUSH_TOKEN_KEY_PREFIX}${userId}`, token);
    return { ok: true, status: 'registered' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error ?? '');
    devLog('[push] registration unavailable', detail);
    const firebaseMissing = /google-services|Firebase|FCM|default FirebaseApp|SERVICE_NOT_AVAILABLE/i.test(
      detail,
    );
    return {
      ok: false,
      status: 'unavailable',
      message: firebaseMissing
        ? 'Firebase Cloud Messaging is not configured in this build (google-services.json missing).'
        : detail || 'Could not register for push notifications.',
    };
  }
}

export async function unregisterPushToken(
  userId: string,
  tokenOverride?: string | null,
): Promise<void> {
  if (!userId) return;
  try {
    const token = tokenOverride || (await AsyncStorage.getItem(`${PUSH_TOKEN_KEY_PREFIX}${userId}`));
    let query = supabase.from('device_tokens').delete().eq('user_id', userId);
    if (token) query = query.eq('token', token);
    await query;
    if (!tokenOverride) await AsyncStorage.removeItem(`${PUSH_TOKEN_KEY_PREFIX}${userId}`);
  } catch (error) {
    devLog('[push] unregister failed', error);
  }
}

/** Respect the per-user toggle, then register or remove this device's token. */
export async function syncPushRegistration(userId: string): Promise<PushSyncResult> {
  const enabled = await loadPushEnabled(userId);
  if (!enabled) {
    await unregisterPushToken(userId);
    return { ok: true, status: 'disabled' };
  }
  return registerPushToken(userId);
}

export async function setPushEnabledAndSync(
  userId: string,
  enabled: boolean,
): Promise<PushSyncResult> {
  await savePushEnabled(userId, enabled);
  if (!enabled) {
    await unregisterPushToken(userId);
    return { ok: true, status: 'disabled' };
  }
  return registerPushToken(userId);
}

/** Build the in-app route for a tapped push notification. */
export function routeFromPushData(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  const role = record.role === 'driver' ? 'driver' : record.role === 'customer' ? 'customer' : '';
  if (!role) return null;
  const offerId = typeof record.offerId === 'string' ? record.offerId.trim() : '';
  if (offerId) {
    return role === 'driver' ? `/(driver)/offer/${offerId}` : `/(customer)/offer/${offerId}`;
  }
  if (role === 'driver' && record.target === 'requests') {
    return '/(driver)/dashboard';
  }
  const rideId = typeof record.rideId === 'string' ? record.rideId.trim() : '';
  if (!rideId) return null;
  const chat = record.target === 'chat';
  if (role === 'driver') {
    return chat ? `/(driver)/ride/${rideId}/chat` : `/(driver)/ride/${rideId}`;
  }
  return chat ? `/(customer)/ride/${rideId}/chat` : `/(customer)/ride/${rideId}`;
}

export function pushRouteHref(route: string): Href {
  return route as Href;
}
