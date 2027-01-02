import { useLocalSearchParams } from 'expo-router';
import { OfferChat } from '@/components/OfferChat';

export default function CustomerOfferChat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <OfferChat offerId={String(id ?? '')} role="customer" />;
}
