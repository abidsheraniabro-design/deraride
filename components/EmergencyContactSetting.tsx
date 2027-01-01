import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SkeletonBlock, SkeletonCard } from '@/components/Skeleton';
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

function savedFromRows(rows: EmergencyContact[]): EmergencyContact[] {
  return rows
    .map(row => ({ name: row.name.trim(), phone: row.phone.trim() }))
    .filter(row => row.name.length > 0 && row.phone.length > 0);
}

/** Profile setting: up to two emergency contacts used by the ride SOS sheet. */
export function EmergencyContactSetting() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const userId = useAuthStore(s => s.session?.user?.id);
  const [rows, setRows] = useState<EmergencyContact[]>(EMPTY_ROWS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      setCollapsed(false);
      return;
    }
    let active = true;
    setLoading(true);
    void loadEmergencyContacts(userId).then(contacts => {
      if (!active) return;
      setRows(padRows(contacts));
      setCollapsed(contacts.length > 0);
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

  function deleteRow(index: number) {
    setRows(current =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { name: '', phone: '' } : row,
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
      setCollapsed(saved.length > 0);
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

  const savedContacts = savedFromRows(rows);
  const savedNames = savedContacts.map(contact => contact.name).join(', ');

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
        <SkeletonCard height={196} style={styles.loadingCard}>
          <View style={styles.loadingHeader}>
            <SkeletonBlock width={38} height={38} radius={13} />
            <View style={styles.loadingLines}>
              <SkeletonBlock width="55%" height={14} />
              <SkeletonBlock width="90%" height={10} />
            </View>
          </View>
          <SkeletonBlock height={42} radius={12} />
          <SkeletonBlock width="42%" height={42} radius={12} />
        </SkeletonCard>
      ) : collapsed ? (
        <>
          <Pressable
            onPress={() => setCollapsed(false)}
            accessibilityRole="button"
            accessibilityLabel={`SOS contacts, ${savedContacts.length} saved: ${savedNames}. Tap to edit.`}
            style={styles.pill}
          >
            <View style={styles.pillIcon}>
              <Ionicons name="people" size={16} color={colors.onPrimary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.pillTitle}>
                SOS Contacts ({savedContacts.length}) • {savedNames}
              </Text>
              <Text style={styles.pillHint}>Tap to change, delete or add contacts</Text>
            </View>
            <Ionicons name="chevron-down" size={18} color={colors.primary} />
          </Pressable>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {note ? <Text style={styles.note}>{note}</Text> : null}
        </>
      ) : (
        <>
          {rows.map((row, index) => (
            <View key={index} style={styles.contactBlock}>
              <View style={styles.contactTopRow}>
                <Text style={styles.contactLabel}>{contactLabel(index)}</Text>
                {row.name.trim() || row.phone.trim() ? (
                  <Pressable
                    onPress={() => deleteRow(index)}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete emergency contact ${index + 1}`}
                    style={styles.deleteBtn}
                  >
                    <Ionicons name="trash-outline" size={13} color={colors.danger} />
                    <Text style={styles.deleteText}>Delete</Text>
                  </Pressable>
                ) : null}
              </View>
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
                <Text style={styles.saveText}>Saving…</Text>
              ) : (
                <Text style={styles.saveText}>Save contacts</Text>
              )}
            </Pressable>
          </View>
          {savedContacts.length > 0 ? (
            <Pressable
              onPress={() => setCollapsed(true)}
              accessibilityRole="button"
              accessibilityLabel="Collapse emergency contacts"
              style={styles.collapseLink}
            >
              <Ionicons name="chevron-up" size={14} color={colors.textMuted} />
              <Text style={styles.collapseLinkText}>Collapse saved contacts</Text>
            </Pressable>
          ) : null}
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
    loadingCard: {
      height: 196,
      gap: 12,
      justifyContent: 'center',
      padding: 0,
      borderWidth: 0,
      backgroundColor: 'transparent',
    },
    loadingHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    loadingLines: {
      flex: 1,
      gap: 7,
    },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.primarySoft,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.primary,
      paddingHorizontal: 12,
      paddingVertical: 11,
    },
    pillIcon: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
    },
    pillTitle: {
      color: c.text,
      fontSize: 13,
      fontWeight: '800',
    },
    pillHint: {
      color: c.textMuted,
      fontSize: 10.5,
      marginTop: 2,
    },
    contactBlock: {
      gap: 5,
    },
    contactTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 20,
    },
    contactLabel: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    deleteBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 9,
      backgroundColor: c.dangerSoft,
    },
    deleteText: {
      color: c.danger,
      fontSize: 10.5,
      fontWeight: '800',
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
    collapseLink: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 4,
      paddingVertical: 2,
    },
    collapseLinkText: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: '700',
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
