import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SkeletonBlock } from '@/components/Skeleton';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import {
  computeEarningsSummary,
  EMPTY_EARNINGS_SUMMARY,
  fetchRecentEarnings,
  type EarningsSummary,
} from '@/lib/earnings';
import { useTheme } from '@/lib/theme';

type Props = {
  driverId: string;
  refreshKey?: number;
};

/** Compact today/this-week completed-ride earnings card for the Driver Dashboard. */
export function DriverEarningsSummary({ driverId, refreshKey = 0 }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [summary, setSummary] = useState<EarningsSummary>(EMPTY_EARNINGS_SUMMARY);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!driverId) {
      setSummary(EMPTY_EARNINGS_SUMMARY);
      setLoading(false);
      return;
    }
    const rides = await fetchRecentEarnings(driverId);
    setSummary(computeEarningsSummary(rides));
    setLoading(false);
  }, [driverId]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void load();
      return () => {
        active = false;
      };
    }, [load]),
  );

  const lastRefreshRef = useRef(refreshKey);

  useEffect(() => {
    if (lastRefreshRef.current === refreshKey) return;
    lastRefreshRef.current = refreshKey;
    void load();
  }, [refreshKey, load]);

  return (
    <View style={styles.card}>
      <View style={styles.iconWrap}>
        <Ionicons name="cash-outline" size={19} color={colors.primary} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title}>
          Today: {summary.todayCount} {summary.todayCount === 1 ? 'ride' : 'rides'} · PKR{' '}
          {summary.todayTotal.toFixed(0)}
        </Text>
        <Text style={styles.subtitle}>
          This week: {summary.weekCount} {summary.weekCount === 1 ? 'ride' : 'rides'} · PKR{' '}
          {summary.weekTotal.toFixed(0)}
        </Text>
        <Text style={styles.hint}>Completed rides · agreed fare or booked fare</Text>
      </View>
      {loading ? (
        <SkeletonBlock width={62} height={26} radius={12} />
      ) : (
        <Pressable
          onPress={() => router.push('/(driver)/earnings')}
          accessibilityRole="button"
          accessibilityLabel="Open earnings"
          hitSlop={8}
          style={styles.linkBtn}
        >
          <Text style={styles.linkText}>Details</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.primary} />
        </Pressable>
      )}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 11,
      shadowColor: c.shadow,
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    iconWrap: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    title: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '800',
      lineHeight: 18,
    },
    subtitle: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '700',
      marginTop: 2,
    },
    hint: {
      color: c.textMuted,
      fontSize: 10.5,
      marginTop: 2,
    },
    linkBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 1,
      paddingHorizontal: 4,
      paddingVertical: 6,
    },
    linkText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '800',
    },
  });
