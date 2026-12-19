import { Text, View } from 'react-native';
import { placeText } from '@/lib/contact';
import { useTheme } from '@/lib/theme';
import type { Ride } from '@/store/rideStore';
export function RideCard({ ride }: { ride: Ride }) {
  const { colors } = useTheme();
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
    <View style={{ padding: 14, backgroundColor: colors.card, borderRadius: 14, marginBottom: 10 }}>
      <Text style={{ fontWeight: '700', color: colors.text }}>
        {ride.status.toUpperCase()} · {agreedFare !== null ? `PKR ${agreedFare.toFixed(0)} agreed` : negotiable ? 'Fare negotiable' : `PKR ${Number(ride.fare || 0).toFixed(0)}`}
      </Text>
      <Text style={{ color: colors.textMuted }}>
        {placeText(ride.pickup_city, ride.pickup_address) || 'Pickup'} → {placeText(ride.drop_city, ride.drop_address) || 'Drop-off'}
      </Text>
    </View>
  );
}
