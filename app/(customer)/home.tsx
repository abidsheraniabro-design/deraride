import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { MapView } from '@/components/MapView';
import { getCurrentLocation, type Coordinates } from '@/lib/location';
import { reverseGeocode, searchPlaces } from '@/lib/geocoding';
import { routeBetween } from '@/lib/routing';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

export default function Home() {
  const user = useAuthStore(s => s.session?.user);
  const [pickup, setPickup] = useState<Coordinates | null>(null);
  const [pickupAddress, setPickupAddress] = useState('Finding your pickup…');
  const [locationError, setLocationError] = useState('');
  const [drop, setDrop] = useState<Coordinates | null>(null);
  const [dropAddress, setDropAddress] = useState('');
  const [suggestions, setSuggestions] = useState<Array<{ display_name: string; lat: string; lon: string }>>([]);
  const [route, setRoute] = useState<Coordinates[]>([]);
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [fare, setFare] = useState<number | null>(null);
  const [routing, setRouting] = useState(false);
  const [booking, setBooking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [searching, setSearching] = useState(false);
  const mounted = useRef(true);
  const BOOK_COOLDOWN_SECONDS = 12;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const loadLocation = useCallback(async () => {
    setLocationError('');
    try {
      const current = await getCurrentLocation();
      if (!mounted.current) return;
      setPickup(current);
      try {
        const address = await reverseGeocode(current);
        if (mounted.current) setPickupAddress(address);
      } catch {
        if (mounted.current) setPickupAddress('Pickup from your current location');
      }
    } catch (error) {
      if (!mounted.current) return;
      setLocationError(error instanceof Error ? error.message : 'Location unavailable');
      setPickupAddress('Choose a pickup by allowing location access.');
    }
  }, []);

  useEffect(() => { void loadLocation(); }, [loadLocation]);

  async function calculateRoute(destination: Coordinates) {
    if (!pickup) return;
    setRouting(true);
    try {
      const result = await routeBetween(pickup, destination);
      if (!mounted.current) return;
      setRoute(result.coordinates);
      setDistanceKm(result.distanceKm);
      setFare(180 + result.distanceKm * 55);
    } catch (error) {
      if (!mounted.current) return;
      setFare(null);
      Alert.alert('Route unavailable', error instanceof Error ? error.message : 'Please try another destination.');
    } finally {
      if (mounted.current) setRouting(false);
    }
  }

  async function chooseDrop(item: { display_name: string; lat: string; lon: string }) {
    const destination = { latitude: Number(item.lat), longitude: Number(item.lon) };
    setDrop(destination);
    setDropAddress(item.display_name);
    setSuggestions([]);
    await calculateRoute(destination);
  }

  async function chooseMapPin(location: Coordinates) {
    setDrop(location);
    setFare(null);
    setDistanceKm(null);
    try {
      const address = await reverseGeocode(location);
      if (mounted.current) setDropAddress(address);
    } catch {
      if (mounted.current) setDropAddress('Map pin');
    }
    await calculateRoute(location);
  }

  async function updateSearch(query: string) {
    setDropAddress(query);
    setDrop(null);
    setFare(null);
    setDistanceKm(null);
    setRoute([]);
    if (query.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    setSearching(true);
    try {
      const found = await searchPlaces(query);
      if (mounted.current) setSuggestions(found);
    } catch {
      if (mounted.current) setSuggestions([]);
    } finally {
      if (mounted.current) setSearching(false);
    }
  }

  async function book() {
    if (!pickup || !drop || !user || fare === null || distanceKm === null || booking || routing || cooldown > 0) return;
    setBooking(true);
    try {
      // book_ride enforces one pending ride per customer atomically and
      // returns the created ride (as an object or a single-row array).
      const { data, error } = await supabase.rpc('book_ride', {
        p_pickup_lat: pickup.latitude,
        p_pickup_lng: pickup.longitude,
        p_pickup_address: pickupAddress,
        p_drop_lat: drop.latitude,
        p_drop_lng: drop.longitude,
        p_drop_address: dropAddress,
        p_distance_km: distanceKm,
        p_fare: fare,
      });
      if (!mounted.current) return;
      if (error) {
        const duplicate = /one_pending_ride_per_customer|duplicate key|already have a pending ride/i.test(error.message);
        Alert.alert(
          'Booking failed',
          duplicate
            ? 'You already have a pending ride. Wait for a driver or cancel it before booking again.'
            : error.message,
        );
        return;
      }
      const ride = Array.isArray(data) ? data[0] : data;
      const rideId = ride && typeof ride === 'object' ? (ride as { id?: string }).id : undefined;
      if (!rideId) {
        Alert.alert('Booking failed', 'No ride was returned. Please try again.');
        return;
      }
      router.push(`/(customer)/ride/${rideId}`);
    } catch (error) {
      if (mounted.current) {
        Alert.alert('Booking failed', error instanceof Error ? error.message : 'Please try again.');
      }
    } finally {
      if (mounted.current) {
        setBooking(false);
        setCooldown(BOOK_COOLDOWN_SECONDS);
      }
    }
  }

  return <View style={{ flex: 1 }}>
    <View style={{ height: '52%' }}>
      {pickup
        ? <MapView center={pickup} drop={drop || undefined} route={route} onPress={chooseMapPin} />
        : <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <Text>{locationError || 'Waiting for location…'}</Text>
          <Pressable onPress={() => void loadLocation()} style={{ marginTop: 12, padding: 12, backgroundColor: '#1f8a70', borderRadius: 9 }}>
            <Text style={{ color: 'white' }}>Try location again</Text>
          </Pressable>
        </View>}
    </View>
    <View style={{ flex: 1, padding: 16, gap: 8, backgroundColor: '#f8fafc' }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontWeight: '700' }}>Pickup</Text>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Pressable onPress={() => router.push('/(customer)/history')}><Text>History</Text></Pressable>
          <Pressable onPress={() => router.push('/(customer)/profile')}><Text>Profile</Text></Pressable>
        </View>
      </View>
      <Text>{pickupAddress}</Text>
      <TextInput
        value={dropAddress}
        onChangeText={updateSearch}
        placeholder="Where to? Search an address"
        style={{ backgroundColor: 'white', borderWidth: 1, borderColor: '#cbd5e1', padding: 13, borderRadius: 10 }}
      />
      {searching && <Text>Searching addresses…</Text>}
      {suggestions.map(place => <Pressable key={`${place.lat}:${place.lon}`} onPress={() => void chooseDrop(place)}>
        <Text style={{ padding: 8 }}>{place.display_name}</Text>
      </Pressable>)}
      {fare !== null && <Text style={{ fontSize: 18, fontWeight: '700' }}>Estimated fare: PKR {fare.toFixed(0)} · {distanceKm?.toFixed(1)} km</Text>}
      <Pressable
        disabled={!pickup || !drop || fare === null || booking || routing || cooldown > 0}
        onPress={() => void book()}
        style={{ backgroundColor: '#1f8a70', padding: 15, borderRadius: 10, opacity: !pickup || !drop || fare === null || booking || routing || cooldown > 0 ? .5 : 1 }}
      >
        <Text style={{ textAlign: 'center', color: 'white', fontWeight: '700' }}>
          {booking ? 'Booking…' : routing ? 'Calculating route…' : cooldown > 0 ? `Please wait ${cooldown}s` : 'Book Ride'}
        </Text>
      </Pressable>
    </View>
  </View>;
}
