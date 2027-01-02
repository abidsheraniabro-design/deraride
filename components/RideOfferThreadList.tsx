import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { initials } from '@/lib/contact';
import { devLog } from '@/lib/logger';
import { notifyLocal } from '@/lib/notify';
import { offerStatusLabel, type RideOffer } from '@/lib/rideBidding';
import { fetchRideOffersForRide } from '@/lib/rideOffers';
import { ensureRealtimeAuth, logRealtimePayload, observeChannel } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

type DriverProfile = {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
};

const POLL_MS = 4000;

/**
 * Customer's separate pre-accept thread list for one live ride request. Each
 * responding driver gets their own row and dedicated deal/chat screen.
 */
export function RideOfferThreadList({ rideId }: { rideId: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [offers, setOffers] = useState<RideOffer[]>([]);
  const [drivers, setDrivers] = useState<Record<string, DriverProfile>>({});
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const seenProposalKeys = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);

  const reload = useCallback(async () => {
    try {
      const rows = await fetchRideOffersForRide(rideId);
      const visible = rows.filter(
        offer => offer.status !== 'cancelled' && offer.status !== 'superseded',
      );
      setOffers(visible);

      const proposalKeys = visible
        .filter(offer => offer.status === 'proposed')
        .map(offer => `${offer.id}:${offer.proposal_expires_at || ''}`);
      if (!initializedRef.current) {
        initializedRef.current = true;
        for (const key of proposalKeys) seenProposalKeys.current.add(key);
      } else {
        const fresh = proposalKeys.filter(key => !seenProposalKeys.current.has(key));
        if (fresh.length > 0) {
          void notifyLocal('New fare offer', 'A driver sent a fare offer. Tap to respond.');
        }
        for (const key of proposalKeys) seenProposalKeys.current.add(key);
      }

      const driverIds = Array.from(new Set(visible.map(offer => offer.driver_id)));
      if (driverIds.length > 0) {
        const { data } = await supabase
          .from('profiles')
          .select('id,full_name,avatar_url')
          .in('id', driverIds);
        const map: Record<string, DriverProfile> = {};
        for (const profile of (data || []) as DriverProfile[]) map[profile.id] = profile;
        setDrivers(map);
      }
    } catch (error) {
      devLog('[offer-threads] load failed', error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [rideId]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let channel: RealtimeChannel | null = null;
      const label = `ride-offers:${rideId}`;
      void reload();

      const poll = setInterval(() => {
        if (active) void reload();
      }, POLL_MS);

      void (async () => {
        const authed = await ensureRealtimeAuth(label);
        if (!active || !authed) return;
        const next = supabase
          .channel(`ride-offers-${rideId}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'ride_offers', filter: `ride_id=eq.${rideId}` },
            payload => {
              if (!active) return;
              logRealtimePayload(label, payload);
              void reload();
            },
          );
        if (!active) {
          void supabase.removeChannel(next);
          return;
        }
        channel = next;
        observeChannel(next, label);
      })();

      return () => {
        active = false;
        clearInterval(poll);
        if (channel) void supabase.removeChannel(channel);
      };
    }, [reload, rideId]),
  );

  useEffect(() => {
    if (!offers.some(offer => offer.status === 'proposed')) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [offers]);

  return (
    <View style={styles.wrap}>
      <View style={styles.titleRow}>
        <Ionicons name="chatbubbles-outline" size={16} color={colors.primary} />
        <Text style={styles.title}>Driver chats & deals</Text>
        <View style={styles.countChip}>
          <Text style={styles.countText}>{offers.length}</Text>
        </View>
      </View>
      <Text style={styles.hint}>
        Each driver has a separate chat and fare deal. Fares are only locked after you accept.
      </Text>

      {loading && offers.length === 0 ? (
        <Text style={styles.empty}>Loading driver chats…</Text>
      ) : offers.length === 0 ? (
        <Text style={styles.empty}>
          No driver chats yet. Online drivers within 30 km are being notified of your request.
        </Text>
      ) : (
        offers.map(offer => {
          const driver = drivers[offer.driver_id];
          const name = driver?.full_name?.trim() || 'Driver';
          const avatarUrl = driver?.avatar_url?.trim() || '';
          const avatarOk = Boolean(avatarUrl) && !brokenAvatars[offer.id];
          const accepted = offer.status === 'accepted';
          const statusText = offerStatusLabel(offer, nowMs);
          return (
            <Pressable
              key={offer.id}
              onPress={() => router.push(`/(customer)/offer/${offer.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`Open chat with ${name}. ${statusText}`}
              style={({ pressed }) => [
                styles.card,
                accepted && styles.cardAccepted,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.avatarWrap}>
                {avatarOk ? (
                  <Image
                    source={{ uri: avatarUrl }}
                    style={styles.avatar}
                    onError={() =>
                      setBrokenAvatars(previous => ({ ...previous, [offer.id]: true }))
                    }
                  />
                ) : (
                  <Text style={styles.avatarInitials}>{initials(name)}</Text>
                )}
              </View>
              <View style={styles.info}>
                <Text numberOfLines={1} style={styles.name}>
                  {name}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.status, accepted && styles.statusAccepted]}
                >
                  {statusText}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          );
        })
      )}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    wrap: {
      gap: 8,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    title: {
      flex: 1,
      color: c.text,
      fontSize: 15,
      fontWeight: '800',
    },
    countChip: {
      minWidth: 22,
      height: 22,
      paddingHorizontal: 6,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    countText: {
      color: c.primary,
      fontSize: 11,
      fontWeight: '800',
    },
    hint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
    },
    empty: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
      paddingVertical: 8,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 11,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
    },
    cardAccepted: {
      borderColor: c.success,
      backgroundColor: c.primarySoft,
    },
    pressed: {
      opacity: 0.85,
    },
    avatarWrap: {
      width: 42,
      height: 42,
      borderRadius: 21,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      borderWidth: 1,
      borderColor: c.border,
    },
    avatar: {
      width: 42,
      height: 42,
    },
    avatarInitials: {
      color: c.primary,
      fontSize: 14,
      fontWeight: '800',
    },
    info: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    name: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    status: {
      color: c.textMuted,
      fontSize: 11.5,
      fontWeight: '600',
    },
    statusAccepted: {
      color: c.success,
      fontWeight: '800',
    },
  });
