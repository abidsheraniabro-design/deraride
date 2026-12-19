import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';

export const DEFAULT_EMERGENCY_NUMBER = '15';
export const EMERGENCY_CONTACT_KEY_PREFIX = 'emergency_contact_';

/** Keep digits and an optional leading +; empty input resets to 15. */
export function normalizeEmergencyContact(value: string): string {
  const raw = value.trim();
  if (!raw) return DEFAULT_EMERGENCY_NUMBER;
  const compact = raw.replace(/[\s\-()]/g, '');
  if (!/^\+?\d{2,15}$/.test(compact)) return '';
  return compact;
}

export async function loadEmergencyContact(userId?: string | null): Promise<string> {
  if (!userId) return DEFAULT_EMERGENCY_NUMBER;
  try {
    const raw = await AsyncStorage.getItem(`${EMERGENCY_CONTACT_KEY_PREFIX}${userId}`);
    const normalized = raw ? normalizeEmergencyContact(raw) : '';
    return normalized || DEFAULT_EMERGENCY_NUMBER;
  } catch {
    return DEFAULT_EMERGENCY_NUMBER;
  }
}

export async function saveEmergencyContact(userId: string, value: string): Promise<string> {
  const normalized = normalizeEmergencyContact(value);
  if (!normalized) throw new Error('Enter a valid emergency number (digits only, e.g. 15).');
  await AsyncStorage.setItem(`${EMERGENCY_CONTACT_KEY_PREFIX}${userId}`, normalized);
  return normalized;
}

/** Opens the system dialer with the number prefilled; the user presses call. */
export async function openEmergencyDialer(contact: string): Promise<void> {
  const number = normalizeEmergencyContact(contact) || DEFAULT_EMERGENCY_NUMBER;
  await Linking.openURL(`tel:${number}`);
}

/** Opens the system SMS composer with ride details prefilled; never auto-sends. */
export async function openEmergencySms(contact: string, body: string): Promise<void> {
  const number = normalizeEmergencyContact(contact) || DEFAULT_EMERGENCY_NUMBER;
  const separator = Platform.OS === 'ios' ? '&' : '?';
  await Linking.openURL(`sms:${number}${separator}body=${encodeURIComponent(body)}`);
}
