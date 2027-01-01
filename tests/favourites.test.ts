import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFavouriteDropLocation,
  createFavouriteCustomer,
  createFavouriteDriver,
  deleteFavouriteCustomer,
  deleteFavouriteDriver,
  favouriteDriverFromRide,
  MAX_FAVOURITE_DROP_LOCATIONS,
  normalizePersonInput,
  updateFavouriteCustomer,
  updateFavouriteDriver,
  type FavouriteCustomer,
  type FavouriteDriver,
  type FavouriteDropLocation,
} from '../lib/favouritesModel.ts';
import { resolveOnlineTransition } from '../lib/onlineTransition.ts';

test('favourite driver validation requires name and valid phone', () => {
  assert.throws(() => normalizePersonInput({ name: ' ', phone: '03001234567' }), /Name is required/);
  assert.throws(() => normalizePersonInput({ name: 'Ali', phone: '123' }), /valid phone/i);
  const clean = normalizePersonInput({
    name: '  Ali Raza ',
    phone: '0300-123 4567',
    carModel: ' Honda City ',
    plate: ' lea-123 ',
    notes: ' good driver ',
  });
  assert.deepEqual(clean, {
    name: 'Ali Raza',
    phone: '03001234567',
    carModel: 'Honda City',
    plate: 'LEA-123',
    notes: 'good driver',
  });
});

test('favourite drivers CRUD supports edits and deletes', () => {
  const first = createFavouriteDriver(
    { name: 'Ali', phone: '03001234567', carModel: 'Civic', plate: 'ABC-1', notes: '' },
    [],
    1000,
  );
  assert.equal(first.next.length, 1);
  assert.equal(first.item.id.startsWith('fav-driver-'), true);

  const updated = updateFavouriteDriver(
    first.next,
    first.item.id,
    { name: 'Ali Khan', phone: '+923001234567', carModel: 'Civic', plate: 'ABC-2', notes: 'VIP' },
  );
  assert.equal(updated[0].name, 'Ali Khan');
  assert.equal(updated[0].notes, 'VIP');
  assert.equal(updated[0].id, first.item.id);

  const deleted = deleteFavouriteDriver(updated, first.item.id);
  assert.equal(deleted.length, 0);
});

test('favourite customers CRUD stores notes', () => {
  const created = createFavouriteCustomer(
    { name: 'Sara', phone: '03211234567', notes: 'Office pickup' },
    [],
    2000,
  );
  const list: FavouriteCustomer[] = created.next;
  assert.equal(list[0].notes, 'Office pickup');
  const updated = updateFavouriteCustomer(list, list[0].id, {
    name: 'Sara B',
    phone: '03211234567',
    notes: 'Home',
  });
  assert.equal(updated[0].name, 'Sara B');
  assert.equal(updated[0].notes, 'Home');
  assert.equal(deleteFavouriteCustomer(updated, list[0].id).length, 0);
});

test('favourite drop locations are capped at 5 and duplicates update in place', () => {
  let list: FavouriteDropLocation[] = [];
  for (let index = 0; index < MAX_FAVOURITE_DROP_LOCATIONS; index += 1) {
    list = addFavouriteDropLocation(
      list,
      { label: `Place ${index}`, address: `Street ${index}`, city: 'Lahore' },
      1000 + index,
    );
  }
  assert.equal(list.length, 5);
  assert.throws(
    () => addFavouriteDropLocation(list, { label: 'Sixth', address: 'Elsewhere' }, 9999),
    /up to 5/i,
  );
  const replaced = addFavouriteDropLocation(
    list,
    { label: 'place 0', address: 'New Street', city: 'Karachi' },
    10000,
  );
  assert.equal(replaced.length, 5);
  assert.equal(replaced.find(item => item.label.toLowerCase() === 'place 0')?.address, 'New Street');
});

test('favourite driver from ride keeps car details', () => {
  const draft = favouriteDriverFromRide(
    { driver: { id: 'd1', full_name: 'Bilal' } },
    { car_model: 'Alto', car_color: 'White', number_plate: 'LEB-7' },
  );
  assert.deepEqual(draft, {
    name: 'Bilal',
    phone: '',
    carModel: 'Alto · White',
    plate: 'LEB-7',
    notes: '',
  });
  assert.equal(favouriteDriverFromRide({ driver: null }, null), null);
});

test('engine start only plays on successful offline -> online', () => {
  assert.deepEqual(resolveOnlineTransition(false, true, true), {
    online: true,
    playEngineStart: true,
    reverted: false,
  });
  assert.deepEqual(resolveOnlineTransition(true, false, true), {
    online: false,
    playEngineStart: false,
    reverted: false,
  });
  assert.deepEqual(resolveOnlineTransition(true, true, true), {
    online: true,
    playEngineStart: false,
    reverted: false,
  });
  assert.deepEqual(resolveOnlineTransition(false, true, false), {
    online: false,
    playEngineStart: false,
    reverted: false,
  });
  assert.deepEqual(resolveOnlineTransition(true, false, false), {
    online: true,
    playEngineStart: false,
    reverted: true,
  });
});
