import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';

/**
 * True while the enclosing navigation screen is focused. Use it to gate
 * subscription-heavy hooks (e.g. live location) so they pause on blur.
 */
export function useFocusedState(): boolean {
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  return focused;
}
