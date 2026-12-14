import { Text, View } from 'react-native';
import type { Ride } from '@/store/rideStore';
export function RideCard({ ride }: { ride: Ride }) { return <View style={{ padding: 14, backgroundColor: 'white', borderRadius: 14, marginBottom: 10 }}><Text style={{ fontWeight: '700' }}>{ride.status.toUpperCase()} · {ride.fare ? `PKR ${ride.fare.toFixed(0)}` : 'Fare pending'}</Text><Text>{ride.pickup_address || 'Pickup'} → {ride.drop_address || 'Drop-off'}</Text></View>; }
