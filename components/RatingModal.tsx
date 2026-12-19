import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StarRating } from './StarRating';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

type Props = {
  visible: boolean;
  rideId: string | null;
  driverId: string | null;
  driverName?: string | null;
  onClose: () => void;
  onSubmitted?: () => void;
};

/** 1–5 star + optional review. Inserts into public.ratings; the DB trigger
 * refreshes driver_profiles.avg_rating. */
export function RatingModal({
  visible,
  rideId,
  driverId,
  driverName,
  onClose,
  onSubmitted,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const insets = useSafeAreaInsets();
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [name, setName] = useState(driverName?.trim() || '');
  const [checking, setChecking] = useState(false);
  const [alreadyRated, setAlreadyRated] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setStars(0);
    setComment('');
    setError('');
    setDone(false);
    setAlreadyRated(false);
    setName(driverName?.trim() || '');
  }, [visible, rideId, driverName]);

  useEffect(() => {
    if (!visible || !rideId || !user) return;
    let mounted = true;
    setChecking(true);
    void (async () => {
      const { data } = await supabase
        .from('ratings')
        .select('id')
        .eq('ride_id', rideId)
        .eq('rater_id', user.id)
        .maybeSingle();
      if (mounted) {
        setAlreadyRated(Boolean(data));
        setChecking(false);
      }
      if (!name && driverId) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('full_name')
          .eq('id', driverId)
          .maybeSingle();
        if (mounted && profile?.full_name) setName(profile.full_name);
      }
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, rideId, user, driverId]);

  async function submit() {
    if (!user || !rideId || !driverId || submitting) return;
    if (!stars) {
      setError('Choose 1 to 5 stars first.');
      return;
    }
    setSubmitting(true);
    setError('');
    const { error: insertError } = await supabase.from('ratings').insert({
      ride_id: rideId,
      rater_id: user.id,
      ratee_id: driverId,
      stars,
      comment: comment.trim() || null,
    });
    setSubmitting(false);
    if (insertError) {
      setError(insertError.message);
      return;
    }
    setDone(true);
    onSubmitted?.();
  }

  const titleName = name || 'your driver';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.card, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
            <View style={styles.headerRow}>
              <View style={styles.starCircle}>
                <Ionicons name="star" size={22} color={colors.warning} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>
                  {done ? 'Thanks for your review!' : 'Rate your ride'}
                </Text>
                <Text style={styles.subtitle}>
                  {done
                    ? 'Your rating helps other customers choose a good driver.'
                    : `How was your ride with ${titleName}?`}
                </Text>
              </View>
              <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close rating">
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            {checking ? (
              <View style={styles.centerRow}>
                <ActivityIndicator color={colors.primary} />
                <Text style={styles.muted}>Checking your rating…</Text>
              </View>
            ) : alreadyRated && !done ? (
              <View style={styles.doneBox}>
                <Ionicons name="checkmark-circle" size={24} color={colors.success} />
                <Text style={styles.doneText}>You already rated this ride. Thank you!</Text>
              </View>
            ) : done ? (
              <View style={styles.doneBox}>
                <Ionicons name="checkmark-circle" size={24} color={colors.success} />
                <Text style={styles.doneText}>Your {stars}-star review was saved.</Text>
              </View>
            ) : (
              <>
                <View style={styles.starsRow}>
                  <StarRating value={stars} onChange={setStars} />
                </View>
                <Text style={styles.starsLabel}>
                  {stars ? `${stars} star${stars === 1 ? '' : 's'}` : 'Tap a star'}
                </Text>

                <TextInput
                  value={comment}
                  onChangeText={setComment}
                  placeholder="Optional review — clean car, friendly driver…"
                  placeholderTextColor={colors.textMuted}
                  multiline
                  maxLength={500}
                  style={styles.input}
                />
                {Boolean(error) && <Text style={styles.error}>{error}</Text>}
                <Pressable
                  disabled={submitting}
                  onPress={() => void submit()}
                  accessibilityRole="button"
                  accessibilityLabel="Submit rating"
                  style={[styles.submitBtn, submitting && styles.disabled]}
                >
                  {submitting ? (
                    <ActivityIndicator color={colors.onPrimary} />
                  ) : (
                    <Text style={styles.submitText}>Submit review</Text>
                  )}
                </Pressable>
              </>
            )}

            {(done || alreadyRated) && (
              <Pressable onPress={onClose} style={styles.closeButton}>
                <Text style={styles.closeButtonText}>Done</Text>
              </Pressable>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'center',
      padding: 20,
      backgroundColor: c.overlay,
    },
    card: {
      backgroundColor: c.card,
      borderRadius: 20,
      padding: 18,
      maxHeight: '88%',
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    starCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.warningSoft,
    },
    title: {
      color: c.text,
      fontSize: 20,
      fontWeight: '800',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: 2,
    },
    centerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 18,
    },
    muted: {
      color: c.textMuted,
      fontSize: 13,
    },
    starsRow: {
      marginTop: 16,
      alignItems: 'center',
    },
    starsLabel: {
      textAlign: 'center',
      color: c.warning,
      fontSize: 12,
      fontWeight: '700',
      marginTop: 2,
    },
    input: {
      marginTop: 14,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      padding: 12,
      minHeight: 80,
      color: c.text,
      backgroundColor: c.inputBg,
      textAlignVertical: 'top',
    },
    error: {
      color: c.danger,
      fontSize: 12.5,
      marginTop: 8,
    },
    submitBtn: {
      marginTop: 14,
      backgroundColor: c.primary,
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: 'center',
    },
    disabled: {
      opacity: 0.65,
    },
    submitText: {
      color: c.onPrimary,
      fontSize: 15,
      fontWeight: '800',
    },
    doneBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.primarySoft,
      borderRadius: 12,
      padding: 12,
      marginTop: 16,
    },
    doneText: {
      flex: 1,
      color: c.text,
      fontSize: 13.5,
      fontWeight: '600',
    },
    closeButton: {
      marginTop: 14,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: c.background,
      alignItems: 'center',
    },
    closeButtonText: {
      color: c.text,
      fontSize: 14,
      fontWeight: '700',
    },
  });
