import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CITY_PRESETS, type CityPreset } from '@/lib/cities';
import { cityFromAddress, searchPlaces } from '@/lib/geocoding';
import type { Coordinates } from '@/lib/location';
import type { SavedPlace } from '@/lib/savedPlaces';
import { useTheme } from '@/lib/theme';

export type PlaceSource = 'gps' | 'preset' | 'search' | 'map' | 'typed' | 'saved' | 'repeat';

export type PlaceValue = {
  address: string;
  city: string;
  coords: Coordinates | null;
  source: PlaceSource;
};

export const EMPTY_PLACE: PlaceValue = {
  address: '',
  city: '',
  coords: null,
  source: 'typed',
};

type Suggestion = { display_name: string; lat: string; lon: string; city: string };

type Props = {
  label: string;
  value: PlaceValue;
  onChange: (next: PlaceValue) => void;
  onUseGps?: () => void;
  gpsBusy?: boolean;
  onPickOnMap: () => void;
  mapActive: boolean;
  placeholder: string;
  /** Hint shown when the address is typed but has no coordinates yet. */
  noCoordsHint: string;
  /** Lets a parent ScrollView scroll the focused input just above the keyboard. */
  onInputFocus?: (input: TextInput | null) => void;
  /** Per-user Home/Work/custom shortcuts. Tapping one fills this field with address + pin. */
  savedPlaces?: SavedPlace[];
  /** Shows a "Save place" action when this field has a pinned place. */
  onSavePlace?: (place: PlaceValue) => void;
};

/**
 * Pickup/Drop field selectable three ways: typed text with Nominatim
 * suggestions, a preset city chip, or "Pick on map" (the home map's tap target
 * switches to this field).
 */
export function LocationPicker({
  label,
  value,
  onChange,
  onUseGps,
  gpsBusy,
  onPickOnMap,
  mapActive,
  placeholder,
  noCoordsHint,
  onInputFocus,
  savedPlaces,
  onSavePlace,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [query, setQuery] = useState(value.address);
  const [focused, setFocused] = useState(false);
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const inputRef = useRef<TextInput>(null);
  const seq = useRef(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setQuery(value.address);
  }, [value.address]);

  useEffect(
    () => () => {
      seq.current += 1;
      if (searchTimer.current) clearTimeout(searchTimer.current);
      if (blurTimer.current) clearTimeout(blurTimer.current);
    },
    [],
  );

  function stopSearch() {
    seq.current += 1;
    if (searchTimer.current) {
      clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }
    setSearching(false);
    setSuggestions([]);
  }

  function runSearch(text: string) {
    seq.current += 1;
    const mine = seq.current;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(() => {
      void searchPlaces(trimmed)
        .then(list => {
          if (seq.current === mine) setSuggestions(list);
        })
        .catch(() => {
          if (seq.current === mine) setSuggestions([]);
        })
        .finally(() => {
          if (seq.current === mine) setSearching(false);
        });
    }, 450);
  }

  function handleChangeText(next: string) {
    setQuery(next);
    // Editing the text invalidates any previously chosen pin.
    onChange({ address: next, city: '', coords: null, source: 'typed' });
    setFocused(true);
    runSearch(next);
  }

  function chooseSuggestion(item: Suggestion) {
    const coords = { latitude: Number(item.lat), longitude: Number(item.lon) };
    const city = item.city || cityFromAddress(item.display_name);
    stopSearch();
    setFocused(false);
    setQuery(item.display_name);
    Keyboard.dismiss();
    onChange({ address: item.display_name, city, coords, source: 'search' });
  }

  function choosePreset(preset: CityPreset) {
    stopSearch();
    setFocused(false);
    Keyboard.dismiss();
    setQuery(preset.name);
    onChange({
      address: preset.name,
      city: preset.name,
      coords: { latitude: preset.latitude, longitude: preset.longitude },
      source: 'preset',
    });
  }

  function chooseSaved(saved: SavedPlace) {
    stopSearch();
    setFocused(false);
    Keyboard.dismiss();
    setQuery(saved.address);
    onChange({
      address: saved.address,
      city: saved.city,
      coords: { latitude: saved.coords.latitude, longitude: saved.coords.longitude },
      source: 'saved',
    });
  }

  function chooseOther() {
    stopSearch();
    setQuery('');
    onChange({ address: '', city: '', coords: null, source: 'typed' });
    setFocused(true);
    inputRef.current?.focus();
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>{label}</Text>
        {value.source === 'gps' ? (
          <View style={styles.badge}>
            <Ionicons name="navigate" size={10} color={colors.primary} />
            <Text style={styles.badgeText}>GPS</Text>
          </View>
        ) : null}
        {mapActive ? (
          <View style={[styles.badge, styles.badgeActive]}>
            <Ionicons name="map" size={10} color={colors.onPrimary} />
            <Text style={[styles.badgeText, styles.badgeTextActive]}>Tap map to set</Text>
          </View>
        ) : null}
      </View>

      <TextInput
        ref={inputRef}
        value={query}
        onChangeText={handleChangeText}
        onFocus={() => {
          if (blurTimer.current) clearTimeout(blurTimer.current);
          setFocused(true);
          if (value.source === 'typed' && query.trim().length >= 3) runSearch(query);
          onInputFocus?.(inputRef.current);
        }}
        onBlur={() => {
          if (blurTimer.current) clearTimeout(blurTimer.current);
          blurTimer.current = setTimeout(() => setFocused(false), 200);
        }}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        autoCorrect={false}
        returnKeyType="search"
        blurOnSubmit={false}
        style={styles.input}
      />

      <View style={styles.actionsRow}>
        {onUseGps ? (
          <Pressable
            onPress={onUseGps}
            disabled={gpsBusy}
            accessibilityRole="button"
            accessibilityLabel={`Use current location as ${label}`}
            style={[styles.actionBtn, gpsBusy && styles.disabled]}
          >
            <Ionicons name="locate-outline" size={14} color={colors.primary} />
            <Text style={styles.actionText}>{gpsBusy ? 'Locating…' : 'Use my location'}</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={onPickOnMap}
          accessibilityRole="button"
          accessibilityLabel={`Pick ${label} on map`}
          style={[styles.actionBtn, mapActive && styles.actionBtnActive]}
        >
          <Ionicons
            name="map-outline"
            size={14}
            color={mapActive ? colors.onPrimary : colors.primary}
          />
          <Text style={[styles.actionText, mapActive && styles.actionTextActive]}>
            {mapActive ? 'Tap map now' : 'Pick on map'}
          </Text>
        </Pressable>
        {onSavePlace && value.address.trim() && value.coords ? (
          <Pressable
            onPress={() => onSavePlace(value)}
            accessibilityRole="button"
            accessibilityLabel={`Save ${label.toLowerCase()} as a saved place`}
            style={styles.actionBtn}
          >
            <Ionicons name="bookmark-outline" size={14} color={colors.primary} />
            <Text style={styles.actionText}>Save place</Text>
          </Pressable>
        ) : null}
      </View>

      {savedPlaces && savedPlaces.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chipsRow}
        >
          {savedPlaces.map(saved => (
            <Pressable
              key={saved.id}
              onPress={() => chooseSaved(saved)}
              accessibilityRole="button"
              accessibilityLabel={`${label}: saved place ${saved.label}`}
              style={[styles.chip, styles.savedChip]}
            >
              <Ionicons name="bookmark-outline" size={12} color={colors.primary} />
              <Text style={styles.chipText}>{saved.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.chipsRow}
      >
        {CITY_PRESETS.map(city => {
          const selected = value.source === 'preset' && value.city === city.name;
          return (
            <Pressable
              key={city.name}
              onPress={() => choosePreset(city)}
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${city.name}`}
              accessibilityState={{ selected }}
              style={[styles.chip, selected && styles.chipActive]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                {city.name}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          onPress={chooseOther}
          accessibilityRole="button"
          accessibilityLabel={`${label}: Other custom place`}
          style={[styles.chip, value.source === 'typed' && styles.chipActive]}
        >
          <Text style={[styles.chipText, value.source === 'typed' && styles.chipTextActive]}>
            Other (custom)
          </Text>
        </Pressable>
      </ScrollView>

      {searching ? <Text style={styles.hint}>Searching places…</Text> : null}

      {focused && suggestions.length > 0 ? (
        <ScrollView
          style={styles.suggestions}
          contentContainerStyle={styles.suggestionsContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          {suggestions.map(item => (
            <Pressable
              key={`${item.lat}:${item.lon}`}
              onPress={() => chooseSuggestion(item)}
              style={styles.suggestionRow}
            >
              <Ionicons name="location-outline" size={15} color={colors.primary} />
              <View style={styles.suggestionBody}>
                <Text numberOfLines={2} style={styles.suggestionTitle}>
                  {item.display_name}
                </Text>
                {item.city ? <Text style={styles.suggestionCity}>{item.city}</Text> : null}
              </View>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {value.coords ? (
        <Text style={styles.coords}>
          {label} pin: {value.coords.latitude.toFixed(5)}, {value.coords.longitude.toFixed(5)}
        </Text>
      ) : value.address.trim() ? (
        <Text style={styles.warn}>{noCoordsHint}</Text>
      ) : null}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    wrap: {
      gap: 5,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    label: {
      color: c.text,
      fontSize: 14,
      fontWeight: '800',
    },
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 8,
      backgroundColor: c.primarySoft,
    },
    badgeActive: {
      backgroundColor: c.primary,
    },
    badgeText: {
      color: c.primary,
      fontSize: 10,
      fontWeight: '700',
    },
    badgeTextActive: {
      color: c.onPrimary,
    },
    input: {
      backgroundColor: c.inputBg,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: c.text,
      fontSize: 14,
    },
    actionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    actionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: c.primarySoft,
    },
    actionBtnActive: {
      backgroundColor: c.primary,
    },
    actionText: {
      color: c.primary,
      fontSize: 12,
      fontWeight: '700',
    },
    actionTextActive: {
      color: c.onPrimary,
    },
    disabled: {
      opacity: 0.6,
    },
    chipsRow: {
      gap: 6,
      paddingVertical: 2,
    },
    chip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 12,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    savedChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: c.primarySoft,
      borderColor: c.border,
    },
    chipActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipText: {
      color: c.text,
      fontSize: 12,
      fontWeight: '600',
    },
    chipTextActive: {
      color: c.onPrimary,
    },
    hint: {
      color: c.textMuted,
      fontSize: 12,
    },
    suggestions: {
      maxHeight: 190,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
    },
    suggestionsContent: {
      overflow: 'hidden',
    },
    suggestionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    suggestionBody: {
      flex: 1,
    },
    suggestionTitle: {
      color: c.text,
      fontSize: 13,
      fontWeight: '600',
    },
    suggestionCity: {
      color: c.textMuted,
      fontSize: 11,
    },
    coords: {
      color: c.textMuted,
      fontSize: 11,
    },
    warn: {
      color: c.warning,
      fontSize: 11,
    },
  });
