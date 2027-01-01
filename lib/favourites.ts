import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addFavouriteDropLocation,
  createFavouriteCustomer,
  createFavouriteDriver,
  deleteFavouriteCustomer,
  deleteFavouriteDriver,
  deleteFavouriteDropLocation,
  updateFavouriteCustomer,
  updateFavouriteDriver,
  updateFavouriteDropLocation,
  type DropLocationInput,
  type FavouriteCustomer,
  type FavouriteDriver,
  type FavouriteDropLocation,
  type PersonInput,
} from './favouritesModel';

export * from './favouritesModel';

const PREFIX = '@deraride/favourites/';
const PENDING_DROP_PREFIX = '@deraride/pending-fav-drop/';

const driversKey = (userId: string) => `${PREFIX}drivers/${userId}`;
const customersKey = (userId: string) => `${PREFIX}customers/${userId}`;
const dropsKey = (userId: string) => `${PREFIX}drop-locations/${userId}`;

async function readList<T>(key: string): Promise<T[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

async function writeList<T>(key: string, list: T[]): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(list));
}

export async function loadFavouriteDrivers(userId?: string | null): Promise<FavouriteDriver[]> {
  if (!userId) return [];
  const list = await readList<FavouriteDriver>(driversKey(userId));
  return list.filter(
    item => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.phone === 'string',
  );
}

export async function addFavouriteDriver(
  userId: string,
  input: PersonInput,
): Promise<FavouriteDriver[]> {
  const current = await loadFavouriteDrivers(userId);
  const { next } = createFavouriteDriver(input, current);
  await writeList(driversKey(userId), next);
  return next;
}

export async function updateFavouriteDriverEntry(
  userId: string,
  id: string,
  input: PersonInput,
): Promise<FavouriteDriver[]> {
  const current = await loadFavouriteDrivers(userId);
  const next = updateFavouriteDriver(current, id, input);
  await writeList(driversKey(userId), next);
  return next;
}

export async function removeFavouriteDriver(userId: string, id: string): Promise<FavouriteDriver[]> {
  const current = await loadFavouriteDrivers(userId);
  const next = deleteFavouriteDriver(current, id);
  await writeList(driversKey(userId), next);
  return next;
}

export async function loadFavouriteCustomers(userId?: string | null): Promise<FavouriteCustomer[]> {
  if (!userId) return [];
  const list = await readList<FavouriteCustomer>(customersKey(userId));
  return list.filter(
    item => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.phone === 'string',
  );
}

export async function addFavouriteCustomer(
  userId: string,
  input: { name: string; phone: string; notes?: string },
): Promise<FavouriteCustomer[]> {
  const current = await loadFavouriteCustomers(userId);
  const { next } = createFavouriteCustomer(input, current);
  await writeList(customersKey(userId), next);
  return next;
}

export async function updateFavouriteCustomerEntry(
  userId: string,
  id: string,
  input: { name: string; phone: string; notes?: string },
): Promise<FavouriteCustomer[]> {
  const current = await loadFavouriteCustomers(userId);
  const next = updateFavouriteCustomer(current, id, input);
  await writeList(customersKey(userId), next);
  return next;
}

export async function removeFavouriteCustomer(
  userId: string,
  id: string,
): Promise<FavouriteCustomer[]> {
  const current = await loadFavouriteCustomers(userId);
  const next = deleteFavouriteCustomer(current, id);
  await writeList(customersKey(userId), next);
  return next;
}

export async function loadFavouriteDropLocations(
  userId?: string | null,
): Promise<FavouriteDropLocation[]> {
  if (!userId) return [];
  const list = await readList<FavouriteDropLocation>(dropsKey(userId));
  return list.filter(
    item =>
      item &&
      typeof item.id === 'string' &&
      typeof item.label === 'string' &&
      typeof item.address === 'string',
  );
}

export async function addFavouriteDropLocationEntry(
  userId: string,
  input: DropLocationInput,
): Promise<FavouriteDropLocation[]> {
  const current = await loadFavouriteDropLocations(userId);
  const next = addFavouriteDropLocation(current, input);
  await writeList(dropsKey(userId), next);
  return next;
}

export async function updateFavouriteDropLocationEntry(
  userId: string,
  id: string,
  input: DropLocationInput,
): Promise<FavouriteDropLocation[]> {
  const current = await loadFavouriteDropLocations(userId);
  const next = updateFavouriteDropLocation(current, id, input);
  await writeList(dropsKey(userId), next);
  return next;
}

export async function removeFavouriteDropLocation(
  userId: string,
  id: string,
): Promise<FavouriteDropLocation[]> {
  const current = await loadFavouriteDropLocations(userId);
  const next = deleteFavouriteDropLocation(current, id);
  await writeList(dropsKey(userId), next);
  return next;
}

/** Bridge a favourite drop picked on another screen back to the booking form. */
export async function storePendingFavouriteDrop(
  userId: string,
  place: FavouriteDropLocation,
): Promise<void> {
  try {
    await AsyncStorage.setItem(`${PENDING_DROP_PREFIX}${userId}`, JSON.stringify(place));
  } catch {
    // Best-effort navigation bridge.
  }
}

export async function consumePendingFavouriteDrop(
  userId?: string | null,
): Promise<FavouriteDropLocation | null> {
  if (!userId) return null;
  const key = `${PENDING_DROP_PREFIX}${userId}`;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    await AsyncStorage.removeItem(key);
    const parsed = JSON.parse(raw) as FavouriteDropLocation;
    if (!parsed || typeof parsed.address !== 'string' || typeof parsed.label !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}
