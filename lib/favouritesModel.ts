/** Pure, unit-testable favourite contacts / drop locations logic. */

export type FavouriteDriver = {
  id: string;
  name: string;
  phone: string;
  carModel: string;
  plate: string;
  notes: string;
  createdAt: string;
};

export type FavouriteCustomer = {
  id: string;
  name: string;
  phone: string;
  notes: string;
  createdAt: string;
};

export type FavouriteDropLocation = {
  id: string;
  label: string;
  address: string;
  city: string;
  coords: { latitude: number; longitude: number } | null;
  createdAt: string;
};

export type PersonInput = {
  name: string;
  phone: string;
  carModel?: string;
  plate?: string;
  notes?: string;
};

export type DropLocationInput = {
  label: string;
  address: string;
  city?: string;
  coords?: { latitude: number; longitude: number } | null;
};

export const MAX_FAVOURITE_DROP_LOCATIONS = 5;

export function cleanPhone(value: string): string {
  return value.trim().replace(/[\s\-()]/g, '');
}

export function isValidFavouritePhone(value: string): boolean {
  const compact = cleanPhone(value);
  return /^\+?\d{7,15}$/.test(compact);
}

function makeId(prefix: string, now: number, salt = 0): string {
  return `${prefix}-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}${salt ? `-${salt}` : ''}`;
}

export function normalizePersonInput(
  input: PersonInput,
  labels: { name: string; phone: string } = { name: 'Name', phone: 'Phone number' },
): { name: string; phone: string; carModel: string; plate: string; notes: string } {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error(`${labels.name} is required.`);
  const phone = cleanPhone(input.phone);
  if (!isValidFavouritePhone(phone)) {
    throw new Error(`Enter a valid ${labels.phone.toLowerCase()} (e.g. 03001234567).`);
  }
  return {
    name,
    phone,
    carModel: (input.carModel || '').trim().slice(0, 60),
    plate: (input.plate || '').trim().toUpperCase().slice(0, 24),
    notes: (input.notes || '').trim().slice(0, 240),
  };
}

export function createFavouriteDriver(
  input: PersonInput,
  existing: FavouriteDriver[],
  now: number = Date.now(),
): { next: FavouriteDriver[]; item: FavouriteDriver } {
  const normalized = normalizePersonInput(input);
  const item: FavouriteDriver = {
    id: makeId('fav-driver', now),
    ...normalized,
    createdAt: new Date(now).toISOString(),
  };
  return { next: [item, ...existing], item };
}

export function updateFavouriteDriver(
  existing: FavouriteDriver[],
  id: string,
  input: PersonInput,
): FavouriteDriver[] {
  const normalized = normalizePersonInput(input);
  return existing.map(item => (item.id === id ? { ...item, ...normalized } : item));
}

export function deleteFavouriteDriver(existing: FavouriteDriver[], id: string): FavouriteDriver[] {
  return existing.filter(item => item.id !== id);
}

export function createFavouriteCustomer(
  input: PersonInput,
  existing: FavouriteCustomer[],
  now: number = Date.now(),
): { next: FavouriteCustomer[]; item: FavouriteCustomer } {
  const normalized = normalizePersonInput(input, { name: 'Customer name', phone: 'Phone number' });
  const item: FavouriteCustomer = {
    id: makeId('fav-customer', now),
    name: normalized.name,
    phone: normalized.phone,
    notes: normalized.notes,
    createdAt: new Date(now).toISOString(),
  };
  return { next: [item, ...existing], item };
}

export function updateFavouriteCustomer(
  existing: FavouriteCustomer[],
  id: string,
  input: { name: string; phone: string; notes?: string },
): FavouriteCustomer[] {
  const normalized = normalizePersonInput(input, { name: 'Customer name', phone: 'Phone number' });
  return existing.map(item =>
    item.id === id
      ? { ...item, name: normalized.name, phone: normalized.phone, notes: normalized.notes }
      : item,
  );
}

export function deleteFavouriteCustomer(existing: FavouriteCustomer[], id: string): FavouriteCustomer[] {
  return existing.filter(item => item.id !== id);
}

export function normalizeDropLocationInput(input: DropLocationInput): {
  label: string;
  address: string;
  city: string;
  coords: { latitude: number; longitude: number } | null;
} {
  const label = input.label.trim().slice(0, 32);
  if (!label) throw new Error('Enter a short label for this drop location (e.g. Home, Office).');
  const address = input.address.trim().slice(0, 240);
  if (!address) throw new Error('This drop location needs an address.');
  const coords =
    input.coords &&
    Number.isFinite(input.coords.latitude) &&
    Number.isFinite(input.coords.longitude)
      ? { latitude: input.coords.latitude, longitude: input.coords.longitude }
      : null;
  return { label, address, city: (input.city || '').trim().slice(0, 80), coords };
}

export function addFavouriteDropLocation(
  existing: FavouriteDropLocation[],
  input: DropLocationInput,
  now: number = Date.now(),
): FavouriteDropLocation[] {
  const normalized = normalizeDropLocationInput(input);
  const duplicate = existing.find(
    item =>
      item.label.toLowerCase() === normalized.label.toLowerCase() ||
      (item.address.toLowerCase() === normalized.address.toLowerCase() &&
        item.city.toLowerCase() === normalized.city.toLowerCase()),
  );
  if (duplicate) {
    return existing.map(item =>
      item.id === duplicate.id ? { ...item, ...normalized } : item,
    );
  }
  if (existing.length >= MAX_FAVOURITE_DROP_LOCATIONS) {
    throw new Error(
      `You can save up to ${MAX_FAVOURITE_DROP_LOCATIONS} favourite drop locations. Delete one first.`,
    );
  }
  const item: FavouriteDropLocation = {
    id: makeId('fav-drop', now),
    ...normalized,
    createdAt: new Date(now).toISOString(),
  };
  return [item, ...existing];
}

export function updateFavouriteDropLocation(
  existing: FavouriteDropLocation[],
  id: string,
  input: DropLocationInput,
): FavouriteDropLocation[] {
  const normalized = normalizeDropLocationInput(input);
  return existing.map(item => (item.id === id ? { ...item, ...normalized } : item));
}

export function deleteFavouriteDropLocation(
  existing: FavouriteDropLocation[],
  id: string,
): FavouriteDropLocation[] {
  return existing.filter(item => item.id !== id);
}

export function favouriteDriverFromRide(
  ride: { driver?: { id: string; full_name?: string | null } | null },
  driverProfile: { car_model?: string | null; car_color?: string | null; number_plate?: string | null } | null,
): PersonInput | null {
  const name = ride.driver?.full_name?.trim();
  if (!name) return null;
  const carModel = [driverProfile?.car_model, driverProfile?.car_color]
    .map(part => (part || '').trim())
    .filter(Boolean)
    .join(' · ');
  return {
    name,
    phone: '',
    carModel,
    plate: driverProfile?.number_plate || '',
    notes: '',
  };
}
