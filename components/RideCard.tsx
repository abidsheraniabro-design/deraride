import { Text, View } from 'react-native';
import { placeText } from '@/lib/contact';
import type { Ride } from '@/store/rideStore';
export function RideCard({ ride }: { ride: Ride }) {
  const agreedFare =
    ride.agreed_fare !== null && ride.agreed_fare !== undefined
      ? Number(ride.agreed_fare)
      : null;
  const negotiable =
    agreedFare === null &&
    (Boolean(ride.fare_negotiable) ||
      ride.fare === null ||
      ride.drop_lat === null ||
      ride.drop_lng === null);
  return (
    <View style={{ padding: 14, backgroundColor: 'white', borderRadius: 14, marginBottom: 10 }}>
      <Text style={{ fontWeight: '700' }}>
        {ride.status.toUpperCase()} · {agreedFare !== null ? `PKR ${agreedFare.toFixed(0)} agreed` : negotiable ? 'Fare negotiable' : `PKR ${Number(ride.fare || 0).toFixed(0)}`}
      </Text>
      <Text>
        {placeText(ride.pickup_city, ride.pickup_address) || 'Pickup'} → {placeText(ride.drop_city, ride.drop_address) || 'Drop-off'}
      </Text>
    </View>
  );
}
