import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { startRideWithOtp } from '@/lib/rideOtp';
import { useTheme } from '@/lib/theme';
import type { Ride } from '@/store/rideStore';

type Props = {
  visible: boolean;
  rideId: string;
  customerName?: string | null;
  onClose: () => void;
  onStarted: (ride: Ride) => void;
};

/** Driver confirmation dialog that verifies the customer's 4-digit start OTP. */
function RideStartOtpModalBase({
  visible,
  rideId,
  customerName,
  onClose,
  onStarted,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const inputRef = useRef<TextInput>(null);
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setOtp('');
    setError('');
    setSubmitting(false);
    const timer = setTimeout(() => inputRef.current?.focus(), 220);
    return () => clearTimeout(timer);
  }, [visible]);

  async function submit() {
    if (!rideId || submitting) return;
    const clean = otp.replace(/\D/g, '').slice(0, 4);
    if (clean.length !== 4) {
      setError('Enter the 4-digit start OTP shown on the customer\'s ride screen.');
      return;
    }
    setSubmitting(true);
    setError('');
    const result = await startRideWithOtp(rideId, clean);
    setSubmitting(false);
    if (result.error || !result.ride) {
      setError(result.error || 'Incorrect start OTP. Ask the customer for the 4-digit code.');
      setOtp('');
      inputRef.current?.focus();
      return;
    }
    onStarted(result.ride);
  }

  const handleClose = () => {
    if (!submitting) onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Close start OTP dialog"
        />
        <View
          style={[
            styles.card,
            { marginBottom: Math.max(insets.bottom, 16), marginTop: Math.max(insets.top, 16) },
          ]}
          accessibilityViewIsModal
        >
          <View style={styles.headerRow}>
            <View style={styles.iconWrap}>
              <Ionicons name="key-outline" size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.title}>Start Ride OTP</Text>
              <Text style={styles.subtitle}>
                {customerName?.trim()
                  ? `Ask ${customerName.trim()} for the 4-digit start OTP shown on their ride screen.`
                  : 'Ask the customer for the 4-digit start OTP shown on their ride screen.'}
              </Text>
            </View>
            <Pressable
              disabled={submitting}
              onPress={handleClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close start OTP dialog"
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={19} color={colors.textMuted} />
            </Pressable>
          </View>

          <TextInput
            ref={inputRef}
            value={otp}
            onChangeText={text => {
              setOtp(text.replace(/\D/g, '').slice(0, 4));
              if (error) setError('');
            }}
            onSubmitEditing={() => void submit()}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={4}
            placeholder="••••"
            placeholderTextColor={colors.textMuted}
            style={[styles.input, error ? styles.inputError : null]}
            accessibilityLabel="4-digit ride start OTP"
            returnKeyType="done"
          />
          <Text style={styles.hint}>
            The OTP is verified on the server. The ride starts only with the customer&apos;s
            matching code.
          </Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}

          <View style={styles.actions}>
            <Pressable
              disabled={submitting}
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel="Cancel start ride"
              style={[styles.cancelBtn, submitting && styles.disabled]}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={submitting || otp.length !== 4}
              onPress={() => void submit()}
              accessibilityRole="button"
              accessibilityLabel="Verify OTP and start ride"
              style={[
                styles.submitBtn,
                (submitting || otp.length !== 4) && styles.disabled,
              ]}
            >
              {submitting ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <>
                  <Ionicons name="play" size={15} color={colors.onPrimary} />
                  <Text style={styles.submitText}>Verify &amp; Start Ride</Text>
                </>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export const RideStartOtpModal = memo(RideStartOtpModalBase);

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: c.overlay,
      paddingHorizontal: 18,
    },
    card: {
      backgroundColor: c.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: c.border,
      padding: 16,
      gap: 10,
      shadowColor: c.shadow,
      shadowOpacity: 0.14,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    title: {
      color: c.text,
      fontSize: 18,
      fontWeight: '900',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 2,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
    },
    input: {
      borderWidth: 1.5,
      borderColor: c.border,
      borderRadius: 16,
      backgroundColor: c.inputBg,
      color: c.text,
      fontSize: 30,
      fontWeight: '900',
      letterSpacing: 12,
      textAlign: 'center',
      paddingVertical: 12,
      paddingHorizontal: 12,
    },
    inputError: {
      borderColor: c.danger,
    },
    hint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
      textAlign: 'center',
    },
    error: {
      color: c.danger,
      fontSize: 12.5,
      fontWeight: '700',
      textAlign: 'center',
    },
    actions: {
      flexDirection: 'row',
      gap: 9,
      marginTop: 2,
    },
    cancelBtn: {
      flex: 0.8,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 13,
      paddingHorizontal: 12,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface,
    },
    cancelText: {
      color: c.text,
      fontSize: 13.5,
      fontWeight: '800',
    },
    submitBtn: {
      flex: 1.6,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 13,
      paddingHorizontal: 10,
      borderRadius: 13,
      backgroundColor: c.primary,
    },
    submitText: {
      color: c.onPrimary,
      fontSize: 13,
      fontWeight: '800',
      flexShrink: 1,
    },
    disabled: {
      opacity: 0.55,
    },
  });
