import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatTime } from './ChatBubble';
import { supabase } from '@/lib/supabase';

type Review = { stars: number; comment: string | null; created_at: string };

type Props = {
  driverId: string | null | undefined;
  showReviews?: boolean;
};

/**
 * Circular driver scoreboard: average rating + completed rides, and optionally
 * the latest written reviews. The average is maintained by the database
 * trigger on public.ratings.
 */
export function DriverScoreBadge({ driverId, showReviews = false }: Props) {
  const [average, setAverage] = useState<number | null>(null);
  const [rides, setRides] = useState(0);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!driverId) {
      setLoading(false);
      return;
    }
    let mounted = true;
    setLoading(true);
    void (async () => {
      const [profileResult, ridesResult, reviewsResult] = await Promise.all([
        supabase.from('driver_profiles').select('avg_rating').eq('user_id', driverId).maybeSingle(),
        supabase
          .from('rides')
          .select('id', { count: 'exact', head: true })
          .eq('driver_id', driverId)
          .eq('status', 'completed'),
        showReviews
          ? supabase
              .from('ratings')
              .select('stars,comment,created_at')
              .eq('ratee_id', driverId)
              .order('created_at', { ascending: false })
              .limit(10)
          : Promise.resolve({ data: [] as Review[], error: null }),
      ]);
      if (!mounted) return;
      const rating = Number(profileResult.data?.avg_rating);
      setAverage(Number.isFinite(rating) ? rating : null);
      setRides(ridesResult.count ?? 0);
      setReviews((reviewsResult.data || []) as Review[]);
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [driverId, showReviews]);

  if (!driverId) return null;

  const shownAverage = average ?? 5;
  const hasRatings = reviews.length > 0 || shownAverage !== 5;

  return (
    <View style={styles.wrap}>
      <View style={styles.ring}>
        <Ionicons name="star" size={13} color="#f4a261" />
        {loading ? (
          <ActivityIndicator size="small" color="#1f8a70" />
        ) : (
          <Text style={styles.score}>{shownAverage.toFixed(1)}</Text>
        )}
        <Text style={styles.scoreLabel}>{hasRatings ? 'RATING' : 'NEW'}</Text>
      </View>
      <View style={styles.meta}>
        <Text style={styles.ridesText}>
          {rides} completed ride{rides === 1 ? '' : 's'}
        </Text>
        <Text style={styles.hint}>
          {hasRatings ? 'Driver score from customer reviews' : 'No customer reviews yet'}
        </Text>
      </View>

      {showReviews ? (
        <View style={styles.reviewsBox}>
          <Text style={styles.reviewsTitle}>Recent reviews</Text>
          {reviews.length === 0 ? (
            <Text style={styles.empty}>No written reviews yet.</Text>
          ) : (
            reviews.map((review, index) => (
              <View key={`${review.created_at}:${index}`} style={styles.reviewRow}>
                <View style={styles.reviewTop}>
                  <Text style={styles.reviewStars}>
                    {'★'.repeat(Math.max(1, Math.min(5, review.stars)))}
                  </Text>
                  <Text style={styles.reviewTime}>{formatTime(review.created_at)}</Text>
                </View>
                {review.comment ? (
                  <Text style={styles.reviewText}>{review.comment}</Text>
                ) : (
                  <Text style={[styles.reviewText, styles.empty]}>No comment</Text>
                )}
              </View>
            ))
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
  },
  ring: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: '#1f8a70',
    backgroundColor: '#eef7f4',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  score: {
    color: '#0f172a',
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 21,
  },
  scoreLabel: {
    color: '#1f8a70',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  meta: {
    flex: 1,
    minWidth: 130,
    gap: 2,
  },
  ridesText: {
    color: '#0f172a',
    fontSize: 14,
    fontWeight: '700',
  },
  hint: {
    color: '#64748b',
    fontSize: 11.5,
  },
  reviewsBox: {
    width: '100%',
    marginTop: 4,
    gap: 8,
  },
  reviewsTitle: {
    color: '#0f172a',
    fontSize: 14,
    fontWeight: '800',
  },
  empty: {
    color: '#94a3b8',
    fontSize: 12.5,
  },
  reviewRow: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#e2e8f0',
    padding: 10,
    gap: 3,
  },
  reviewTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  reviewStars: {
    color: '#f4a261',
    fontSize: 13,
    letterSpacing: 1,
  },
  reviewTime: {
    color: '#94a3b8',
    fontSize: 10.5,
  },
  reviewText: {
    color: '#334155',
    fontSize: 12.5,
    lineHeight: 17,
  },
});
