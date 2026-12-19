import { useLocalSearchParams } from 'expo-router';
import { RideChat } from '@/components/RideChat';

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RideChat rideId={String(id ?? '')} title="Chat with your driver" role="customer" />;
}
