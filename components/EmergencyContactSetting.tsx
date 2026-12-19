import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  DEFAULT_EMERGENCY_NUMBER,
  loadEmergencyContact,
  normalizeEmergencyContact,
  saveEmergencyContact,
} from '@/lib/sos';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

/** Profile setting for the phone number opened by the ride SOS button. */
export function EmergencyContactSetting() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const userId = useAuthStore(s => s.session?.user?.id);
  const [value, setValue] = useState(DEFAULT_EMERGENCY_NUMBER);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void loadEmergencyContact(userId).then(contact => {
      if (!active) return;
      setValue(contact);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  async function save() {
    if (!userId || saving) return;
    const normalized = normalizeEmergencyContact(value);
    if (!normalized) {
      setError('Enter a valid number using digits only (for example 15 or 03001234567).');
      setNote('');
      return;
    }
    setSaving(true);
    setError('');
    setNote('');
    try {
      const saved = await saveEmergencyContact(userId, normalized);
      setValue(saved);
      setNote(`Saved. SOS will call ${saved}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the emergency contact.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.iconWrap}>
          <Ionicons name="medkit-outline" size={18} color={colors.danger} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title}>Emergency contact (SOS)</Text>
          <Text style={styles.hint}>
            Number opened by the red SOS button on active rides. Default is {DEFAULT_EMERGENCY_NUMBER}
            {' '}(Pakistan emergency). SOS only opens the dialer/SMS composer — it never auto-calls.
          </Text>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <>
          <View style={styles.inputRow}>
            <TextInput
              value={value}
              onChangeText={text => {
                setValue(text);
                if (error) setError('');
                if (note) setNote('');
              }}
              placeholder={DEFAULT_EMERGENCY_NUMBER}
              placeholderTextColor={colors.textMuted}
              keyboardType="phone-pad"
              maxLength={18}
              style={styles.input}
              accessibilityLabel="Emergency contact number"
            />
            <Pressable
              disabled={saving}
              onPress={() => void save()}
              accessibilityRole="button"
              accessibilityLabel="Save emergency contact"
              style={[styles.saveBtn, saving && styles.disabled]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={styles.saveText}>Save</Text>
              )}
            </Pressable>
          </View>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {note ? <Text style={styles.note}>{note}</Text> : null}
        </>
      )}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    card: {
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      padding: 14,
      gap: 10,
      shadowColor: c.shadow,
      shadowOpacity: 0.05,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    iconWrap: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.dangerSoft,
    },
    title: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    hint: {
      color: c.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
      marginTop: 2,
    },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    input: {
      flex: 1,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: c.inputBg,
      color: c.text,
      fontSize: 14,
    },
    saveBtn: {
      minWidth: 72,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: c.primary,
    },
    saveText: {
      color: c.onPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    disabled: {
      opacity: 0.6,
    },
    error: {
      color: c.danger,
      fontSize: 12,
      fontWeight: '600',
    },
    note: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '700',
    },
  });
