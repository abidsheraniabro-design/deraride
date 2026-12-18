import { devLog } from './logger';
import { Linking } from 'react-native';

/** Phone number helpers shared by ride chat, driver request popup and profiles. */

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '';
  return `${first}${last}`.toUpperCase() || '?';
}

export function normalizePhoneInput(raw: string | null | undefined) {
  return (raw || '').replace(/[\s-]/g, '').trim();
}

/**
 * Pakistani mobile numbers only: 03XXXXXXXXX (11 digits), +923XXXXXXXXX,
 * 923XXXXXXXXX or 00923XXXXXXXXX.
 */
export function isValidPakistaniMobile(raw: string | null | undefined) {
  const value = normalizePhoneInput(raw);
  return /^(?:\+92|0092|92|0)3\d{9}$/.test(value);
}

export function dialNumber(phone: string) {
  return phone.replace(/[^\d+]/g, '');
}

/** wa.me needs the international number: 03XXXXXXXXX -> 923XXXXXXXXX. */
export function whatsappNumber(phone: string) {
  let digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0092')) digits = digits.slice(2);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = `92${digits.slice(1)}`;
  else if (digits.startsWith('3') && digits.length === 10) digits = `92${digits}`;
  return digits;
}

export function telUrl(phone: string) {
  return `tel:${dialNumber(phone)}`;
}

export function whatsappUrl(phone: string) {
  return `https://wa.me/${whatsappNumber(phone)}`;
}

export async function openExternalUrl(url: string, label: string) {
  try {
    await Linking.openURL(url);
  } catch (error) {
    devLog(`[contact] ${label} failed`, error);
  }
}

/** Join a city and a street/area address without repeating the city name. */
export function placeText(city?: string | null, address?: string | null) {
  const c = (city || '').trim();
  const a = (address || '').trim();
  if (c && a) return a.toLowerCase().includes(c.toLowerCase()) ? a : `${c}, ${a}`;
  return a || c;
}
