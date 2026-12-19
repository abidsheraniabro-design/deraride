import { useEffect, useMemo, useState } from 'react';
import {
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
import type { PlaceValue } from './LocationPicker';
import { useTheme } from '@/lib/theme';

type Props = {
  visible: boolean;
  targetLabel: 'Pickup' | 'Drop';
  place: PlaceValue | null;
  existingLabels: string[];
  onSave: (label: string) => void;
  onClose: () => void;
};

export function SavePlaceModal({
  visible,
  targetLabel,
  place,
  existingLabels,
  onSave,
  onClose,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      setLabel('');
      setError('');
    }
  }, [visible]);

  const clean = label.trim();
  const isUpdate = clean.length > 0 && existingLabels.some(v => v.toLowerCase() === clean.toLowerCase());

  function submit() {
    const value = label.trim();
    if (!value) {
      setError('Enter a label such as Home or Work.');
      return;
    }
    if (value.length > 24) {
      setError('Keep the label to 24 characters or fewer.');
      return;
    }
    setError('');
    onSave(value);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.iconWrap}>
              <Ionicons name="bookmark-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.title}>Save {targetLabel.toLowerCase()} place</Text>
              <Text style={styles.subtitle}>
                Shortcut chips fill the {targetLabel.toLowerCase()} field in one tap.
              </Text>
            </View>
          </View>

          {place ? (
            <View style={styles.placeBox}>
              <Text numberOfLines={2} style={styles.placeText}>
                {place.address.trim() || 'No address'}
              </Text>
              {place.coords ? (
                <Text style={styles.coords}>
                  Pin: {place.coords.latitude.toFixed(5)}, {place.coords.longitude.toFixed(5)}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.quickRow}>
            {['Home', 'Work'].map(preset => {
              const active = clean.toLowerCase() === preset.toLowerCase();
              return (
                <Pressable
                  key={preset}
                  onPress={() => {
                    setLabel(preset);
                    setError('');
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Use label ${preset}`}
                  style={[styles.quickChip, active && styles.quickChipActive]}
                >
                  <Ionicons
                    name={preset === 'Home' ? 'home-outline' : 'briefcase-outline'}
                    size={13}
                    color={active ? colors.onPrimary : colors.primary}
                  />
                  <Text style={[styles.quickChipText, active && styles.quickChipTextActive]}>
                    {preset}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Custom label</Text>
          <TextInput
            value={label}
            onChangeText={value => {
              setLabel(value);
              if (error) setError('');
            }}
            placeholder="e.g. Hostel, Clinic, University"
            placeholderTextColor={colors.textMuted}
            maxLength={24}
            autoCorrect={false}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={submit}
            style={styles.input}
            accessibilityLabel="Saved place label"
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}

          <View style={styles.buttonRow}>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Cancel saving place"
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={submit}
              disabled={!clean}
              accessibilityRole="button"
              accessibilityLabel={isUpdate ? `Update saved place ${clean}` : `Save place ${clean}`}
              style={[styles.saveBtn, !clean && styles.disabled]}
            >
              <Text style={styles.saveText}>{isUpdate ? 'Update place' : 'Save place'}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: 'center',
      padding: 20,
      backgroundColor: c.overlay,
    },
    card: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      padding: 16,
      gap: 10,
      shadowColor: c.shadow,
      shadowOpacity: 0.2,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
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
      fontSize: 17,
      fontWeight: '800',
    },
    subtitle: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 16,
      marginTop: 2,
    },
    placeBox: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 11,
      paddingVertical: 8,
      gap: 2,
    },
    placeText: {
      color: c.text,
      fontSize: 13,
      fontWeight: '600',
      lineHeight: 18,
    },
    coords: {
      color: c.textMuted,
      fontSize: 11,
    },
    quickRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    quickChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 14,
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    quickChipActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    quickChipText: {
      color: c.primary,
      fontSize: 12.5,
      fontWeight: '800',
    },
    quickChipTextActive: {
      color: c.onPrimary,
    },
    label: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginTop: 2,
    },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 11,
      backgroundColor: c.inputBg,
      color: c.text,
      fontSize: 14,
    },
    error: {
      color: c.danger,
      fontSize: 12,
      fontWeight: '600',
    },
    buttonRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 2,
    },
    cancelBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    cancelText: {
      color: c.textMuted,
      fontSize: 13.5,
      fontWeight: '800',
    },
    saveBtn: {
      flex: 1.3,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: c.primary,
    },
    saveText: {
      color: c.onPrimary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    disabled: {
      opacity: 0.55,
    },
  });
