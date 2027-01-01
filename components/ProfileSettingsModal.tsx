import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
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
import { isValidPakistaniMobile, normalizePhoneInput } from '@/lib/contact';
import { withRetry } from '@/lib/network';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

/**
 * Dedicated Profile Settings sub-screen/modal. Phone editing + Save live here
 * (not in the main Profile & Settings flow) and keep the Pakistani mobile
 * validation: 03XXXXXXXXX or +92XXXXXXXXXX.
 */
export function ProfileSettingsModal({
  visible,
  onClose,
  roleLabel,
}: {
  visible: boolean;
  onClose: () => void;
  roleLabel: string;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const profile = useAuthStore(s => s.profile);
  const [phone, setPhone] = useState(profile?.phone || '');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (!visible) return;
    setPhone(profile?.phone || '');
    setTouched(false);
    setSaving(false);
    setError('');
  }, [profile?.phone, visible]);

  const valid = isValidPakistaniMobile(phone);

  async function save() {
    if (!profile || saving) return;
    setTouched(true);
    if (!valid) {
      setError('Enter a valid Pakistani mobile number (03XXXXXXXXX or +92XXXXXXXXXX).');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const cleanPhone = normalizePhoneInput(phone);
      await withRetry('Profile save', async () => {
        const { error: updateError } = await supabase
          .from('profiles')
          .update({ phone: cleanPhone })
          .eq('id', profile.id);
        if (updateError) throw updateError;
        return true;
      });
      setPhone(cleanPhone);
      await useAuthStore.getState().refresh();
      Alert.alert('Saved', 'Your profile settings were updated.');
      onClose();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setError(`Profile save failed: ${detail}`);
      Alert.alert('Profile save failed', detail);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.overlay}>
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.handle} />
            <View style={styles.headerRow}>
              <View style={styles.iconWrap}>
                <Ionicons name="settings-outline" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.title}>Profile Settings</Text>
                <Text style={styles.subtitle}>{roleLabel} · phone number</Text>
              </View>
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close profile settings"
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={18} color={colors.text} />
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.body}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.identityRow}>
                <View style={styles.identityIcon}>
                  <Ionicons name="person-outline" size={17} color={colors.primary} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.identityName} numberOfLines={1}>
                    {profile?.full_name?.trim() || roleLabel}
                  </Text>
                  <Text style={styles.identityHint}>
                    Photo can be changed from the profile card. This updates your phone number.
                  </Text>
                </View>
              </View>

              <Text style={styles.label}>Phone number *</Text>
              <TextInput
                ref={inputRef}
                value={phone}
                onChangeText={value => {
                  setPhone(value);
                  if (!touched && value.length > 0) setTouched(true);
                  if (error) setError('');
                }}
                onBlur={() => setTouched(true)}
                placeholder="03XXXXXXXXX or +92XXXXXXXXXX"
                placeholderTextColor={colors.textMuted}
                keyboardType="phone-pad"
                autoComplete="tel"
                style={[styles.input, touched && !valid && styles.inputInvalid]}
                accessibilityLabel="Phone number"
              />
              <Text style={[styles.helper, touched && !valid && { color: colors.danger }]}>
                {touched && !valid
                  ? 'Enter a valid Pakistani mobile number (03XXXXXXXXX or +92XXXXXXXXXX).'
                  : 'Pakistani mobile format: 03XXXXXXXXX or +92XXXXXXXXXX.'}
              </Text>

              {error ? (
                <View style={styles.errorBox}>
                  <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
                  <Text selectable style={styles.errorText}>
                    {error}
                  </Text>
                </View>
              ) : null}

              <Pressable
                onPress={() => void save()}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="Save profile settings"
                style={[styles.saveBtn, saving && styles.disabled]}
              >
                {saving ? (
                  <Text style={styles.saveText}>Saving…</Text>
                ) : (
                  <>
                    <Ionicons name="checkmark-circle-outline" size={18} color={colors.onPrimary} />
                    <Text style={styles.saveText}>Save profile</Text>
                  </>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    flex: { flex: 1 },
    overlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: c.overlay,
    },
    sheet: {
      maxHeight: '86%',
      backgroundColor: c.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 18,
      paddingTop: 10,
      gap: 12,
    },
    handle: {
      alignSelf: 'center',
      width: 42,
      height: 4,
      borderRadius: 3,
      backgroundColor: c.border,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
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
      marginTop: 2,
    },
    closeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    body: {
      gap: 10,
      paddingBottom: 6,
    },
    identityRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.border,
      padding: 10,
    },
    identityIcon: {
      width: 34,
      height: 34,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
    },
    identityName: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    identityHint: {
      color: c.textMuted,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 1,
    },
    label: {
      color: c.text,
      fontSize: 13,
      fontWeight: '800',
      marginTop: 2,
    },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
      borderRadius: 12,
      backgroundColor: c.inputBg,
      color: c.text,
      fontSize: 15,
    },
    inputInvalid: {
      borderColor: c.danger,
    },
    helper: {
      color: c.textMuted,
      fontSize: 12,
      marginTop: -4,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 7,
      backgroundColor: c.dangerSoft,
      borderWidth: 1,
      borderColor: c.danger,
      borderRadius: 12,
      padding: 10,
    },
    errorText: {
      flex: 1,
      color: c.danger,
      fontSize: 12,
      lineHeight: 17,
      fontWeight: '600',
    },
    saveBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      padding: 14,
      backgroundColor: c.primary,
      borderRadius: 14,
      marginTop: 2,
    },
    saveText: {
      color: c.onPrimary,
      fontWeight: '800',
      fontSize: 14.5,
    },
    disabled: {
      opacity: 0.65,
    },
  });
