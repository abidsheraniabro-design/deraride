import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';

export const DEFAULT_EMERGENCY_NUMBER = '15';
/** Legacy single-contact key kept for one-time migration. */
export const EMERGENCY_CONTACT_KEY_PREFIX = 'emergency_contact_';
export const EMERGENCY_CONTACTS_KEY_PREFIX = 'emergency_contacts_';
export const MAX_EMERGENCY_CONTACTS = 2;

export type EmergencyContact = {
  name: string;
  phone: string;
};

/** Keep digits and an optional leading +; empty input resets to 15. */
export function normalizeEmergencyContact(value: string): string {
  const raw = value.trim();
  if (!raw) return DEFAULT_EMERGENCY_NUMBER;
  const compact = raw.replace(/[\s\-()]/g, '');
  if (!/^\+?\d{2,15}$/.test(compact)) return '';
  return compact;
}

function cleanPhone(value: unknown): string {
  const compact = String(value ?? '').trim().replace(/[\s\-()]/g, '');
  return /^\+?\d{2,15}$/.test(compact) ? compact : '';
}

function cleanContact(input: unknown): EmergencyContact | null {
  if (!input || typeof input !== 'object') return null;
  const row = input as { name?: unknown; phone?: unknown };
  const name = String(row.name ?? '').trim().slice(0, 60);
  const phone = cleanPhone(row.phone);
  if (!name || !phone) return null;
  return { name, phone };
}

/** Validate up to two contacts. Completely empty rows are dropped. */
export function normalizeEmergencyContacts(input: EmergencyContact[]): EmergencyContact[] {
  const result: EmergencyContact[] = [];
  const rows = input.slice(0, MAX_EMERGENCY_CONTACTS);
  for (let index = 0; index < rows.length; index += 1) {
    const name = String(rows[index]?.name ?? '').trim();
    const rawPhone = String(rows[index]?.phone ?? '').trim();
    if (!name && !rawPhone) continue;
    if (!name) {
      throw new Error(`Enter a name for emergency contact ${index + 1}.`);
    }
    const phone = cleanPhone(rawPhone);
    if (!phone) {
      throw new Error(
        `Enter a valid phone number for ${name} (digits only, e.g. 03001234567 or +923001234567).`,
      );
    }
    result.push({ name: name.slice(0, 60), phone });
  }
  return result;
}

export async function loadEmergencyContacts(
  userId?: string | null,
): Promise<EmergencyContact[]> {
  if (!userId) return [];
  try {
    const raw = await AsyncStorage.getItem(`${EMERGENCY_CONTACTS_KEY_PREFIX}${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map(cleanContact)
        .filter((contact): contact is EmergencyContact => contact !== null)
        .slice(0, MAX_EMERGENCY_CONTACTS);
    }
    // Migrate the single v1.0.22 SOS contact into the contacts list.
    const legacy = await AsyncStorage.getItem(`${EMERGENCY_CONTACT_KEY_PREFIX}${userId}`);
    const legacyPhone = legacy ? cleanPhone(legacy) : '';
    if (!legacyPhone) return [];
    const migrated: EmergencyContact[] = [{ name: 'Emergency contact', phone: legacyPhone }];
    await AsyncStorage.setItem(
      `${EMERGENCY_CONTACTS_KEY_PREFIX}${userId}`,
      JSON.stringify(migrated),
    );
    await AsyncStorage.removeItem(`${EMERGENCY_CONTACT_KEY_PREFIX}${userId}`);
    return migrated;
  } catch {
    return [];
  }
}

export async function saveEmergencyContacts(
  userId: string,
  input: EmergencyContact[],
): Promise<EmergencyContact[]> {
  const contacts = normalizeEmergencyContacts(input);
  await AsyncStorage.setItem(
    `${EMERGENCY_CONTACTS_KEY_PREFIX}${userId}`,
    JSON.stringify(contacts),
  );
  await AsyncStorage.removeItem(`${EMERGENCY_CONTACT_KEY_PREFIX}${userId}`);
  return contacts;
}

/** Backwards-compatible helper: first saved contact phone, else 15. */
export async function loadEmergencyContact(userId?: string | null): Promise<string> {
  const contacts = await loadEmergencyContacts(userId);
  return contacts[0]?.phone || DEFAULT_EMERGENCY_NUMBER;
}

/** Backwards-compatible helper: update the first contact phone. */
export async function saveEmergencyContact(userId: string, value: string): Promise<string> {
  const normalized = normalizeEmergencyContact(value);
  if (!normalized) throw new Error('Enter a valid emergency number (digits only, e.g. 15).');
  const contacts = await loadEmergencyContacts(userId);
  const next = contacts.length
    ? [{ ...contacts[0], phone: normalized }, ...contacts.slice(1)]
    : [{ name: 'Emergency contact', phone: normalized }];
  await saveEmergencyContacts(userId, next);
  return normalized;
}

/** Opens the system dialer with the number prefilled; the user presses call. */
export async function openEmergencyDialer(contact: string): Promise<void> {
  const number = normalizeEmergencyContact(contact) || DEFAULT_EMERGENCY_NUMBER;
  await Linking.openURL(`tel:${number}`);
}

/**
 * Opens the system SMS composer with the message prefilled; never auto-sends.
 * Pass an empty contact to let the user choose the recipient in the SMS app.
 */
export async function openEmergencySms(contact: string, body: string): Promise<void> {
  const trimmed = contact.trim();
  const number = trimmed ? normalizeEmergencyContact(trimmed) || DEFAULT_EMERGENCY_NUMBER : '';
  const separator = Platform.OS === 'ios' ? '&' : '?';
  await Linking.openURL(`sms:${number}${separator}body=${encodeURIComponent(body)}`);
}
