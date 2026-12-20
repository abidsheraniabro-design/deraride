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
  EMERGENCY_CONTACTS_KEY_PREFIX,
  loadEmergencyContacts,
  MAX_EMERGENCY_CONTACTS,
  saveEmergencyContacts,
  type EmergencyContact,
} from '@/lib/sos';
import { useTheme } from '@/lib/theme';
import { useAuthStore } from '@/store/authStore';

const EMPTY_ROWS: EmergencyContact[] = [
  { name: '', phone: '' },
  { name: '', phone: '' },
];

function padRows(contacts: EmergencyContact[]): EmergencyContact[] {
  return Array.from({ length: MAX_EMERGENCY_CONTACTS }, (_, index) => ({
    name: contacts[index]?.name ?? '',
    phone: contacts[index]?.phone ?? '',
  }));
}

function contactLabel(index: number): string {
  return index === 0 ? 'Contact 1' : 'Contact 2';
}

/** Profile setting: up to two emergency contacts used by the ride SOS sheet. */
export function EmergencyContactSetting() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const userId = useAuthStore(s => s.session?.user?.id);
  const [rows, setRows] = useState<EmergencyContact[]>(EMPTY_ROWS);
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
    void loadEmergencyContacts(userId).then(contacts => {
      if (!active) return;
      setRows(padRows(contacts));
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  function updateRow(index: number, field: keyof EmergencyContact, value: string) {
    setRows(current =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { ...row, [field]: value } : row,
      ),
    );
    if (error) setError('');
    if (note) setNote('');
  }

  async function save() {
    if (!userId || saving) return;
    setSaving(true);
    setError('');
    setNote('');
    try {
      const saved = await saveEmergencyContacts(userId, rows);
      setRows(padRows(saved));
      setNote(
        saved.length
          ? `Saved ${saved.length} emergency ${saved.length === 1 ? 'contact' : 'contacts'}. SOS will offer Call ${DEFAULT_EMERGENCY_NUMBER} plus your saved contacts.`
          : `No emergency contacts saved. SOS will still offer Call ${DEFAULT_EMERGENCY_NUMBER}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save emergency contacts.');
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
          <Text style={styles.title}>Emergency contacts (SOS)</Text>
          <Text style={styles.hint}>
            Add up to {MAX_EMERGENCY_CONTACTS} people for the red SOS button on active rides.
            {' '}Call {DEFAULT_EMERGENCY_NUMBER} (Pakistan emergency) is always available. SOS only
            opens the dialer/SMS composer after you confirm — it never auto-calls or auto-sends.
          </Text>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <>
          {rows.map((row, index) => (
            <View key={index} style={styles.contactBlock}>
              <Text style={styles.contactLabel}>{contactLabel(index)}</Text>
              <View style={styles.contactRow}>
                <TextInput
                  value={row.name}
                  onChangeText={text => updateRow(index, 'name', text)}
                  placeholder="Name"
                  placeholderTextColor={colors.textMuted}
                  maxLength={60}
                  autoCapitalize="words"
                  style={[styles.input, styles.nameInput]}
                  accessibilityLabel={`Emergency contact ${index + 1} name`}
                />
                <TextInput
                  value={row.phone}
                  onChangeText={text => updateRow(index, 'phone', text)}
                  placeholder="Phone (e.g. 03001234567)"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="phone-pad"
                  maxLength={18}
                  style={[styles.input, styles.phoneInput]}
                  accessibilityLabel={`Emergency contact ${index + 1} phone number`}
                />
              </View>
            </View>
          ))}

          <View style={styles.footerRow}>
            <Text style={styles.storageHint}>
              Saved privately on this device ({EMERGENCY_CONTACTS_KEY_PREFIX}&lt;user_id&gt;).
            </Text>
            <Pressable
              disabled={saving}
              onPress={() => void save()}
              accessibilityRole="button"
              accessibilityLabel="Save emergency contacts"
              style={[styles.saveBtn, saving && styles.disabled]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={styles.saveText}>Save contacts</Text>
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
    contactBlock: {
      gap: 5,
    },
    contactLabel: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    contactRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 10,
      backgroundColor: c.inputBg,
      color: c.text,
      fontSize: 13.5,
    },
    nameInput: {
      flex: 1,
      minWidth: 0,
    },
    phoneInput: {
      flex: 1.25,
      minWidth: 0,
    },
    footerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    storageHint: {
      flex: 1,
      color: c.textMuted,
      fontSize: 10.5,
      lineHeight: 14,
    },
    saveBtn: {
      minWidth: 104,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: c.primary,
    },
    saveText: {
      color: c.onPrimary,
      fontSize: 12.5,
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
