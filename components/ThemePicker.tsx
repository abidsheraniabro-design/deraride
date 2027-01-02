import { Ionicons } from '@expo/vector-icons';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { THEME_LIST, useTheme, type ThemeDefinition } from '@/lib/theme';

function MiniPreview({ theme }: { theme: ThemeDefinition }) {
  const c = theme.colors;
  const styles = useMemo(() => createStyles(c), [c]);
  return (
    <View style={[styles.preview, { backgroundColor: c.background, borderColor: c.border }]}>
      <View style={[styles.previewHeader, { backgroundColor: c.primary }]}>
        <View style={[styles.previewHeaderDot, { backgroundColor: c.accent }]} />
        <View style={styles.previewHeaderLines}>
          <View style={[styles.previewLine, { backgroundColor: c.onPrimary, opacity: 0.9 }]} />
          <View style={[styles.previewLineShort, { backgroundColor: c.onPrimary, opacity: 0.55 }]} />
        </View>
      </View>
      <View style={styles.previewBody}>
        <View style={[styles.previewCard, { backgroundColor: c.card, borderColor: c.border }]}>
          <View style={[styles.previewCardDot, { backgroundColor: c.accent }]} />
          <View style={{ flex: 1, gap: 3 }}>
            <View style={[styles.previewCardLine, { backgroundColor: c.text, opacity: 0.82 }]} />
            <View style={[styles.previewCardLineShort, { backgroundColor: c.textMuted, opacity: 0.75 }]} />
          </View>
        </View>
        <View style={[styles.previewBubbleRow, { justifyContent: 'flex-end' }]}>
          <View style={[styles.previewBubble, { backgroundColor: c.bubbleOwn }]} />
        </View>
        <View style={[styles.previewBubbleRow]}>
          <View style={[styles.previewBubble, { backgroundColor: c.bubbleOther, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth }]} />
        </View>
      </View>
      <View style={[styles.previewDock, { backgroundColor: c.bottomBarBg }]}>
        <View style={[styles.previewDockDot, { backgroundColor: c.neonGlow }]} />
        <View style={[styles.previewDockDot, { backgroundColor: c.bottomBarInactive, opacity: 0.86 }]} />
        <View style={[styles.previewDockDot, { backgroundColor: c.bottomBarInactive, opacity: 0.86 }]} />
      </View>
    </View>
  );
}

export function ThemePicker() {
  const { colors, themeKey, setTheme } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={[styles.sectionIcon, { backgroundColor: colors.primarySoft }]}>
          <Ionicons name="color-palette-outline" size={18} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.sectionTitle}>Appearance · Theme</Text>
          <Text style={styles.sectionHint}>Tap a theme to apply it instantly across the app.</Text>
        </View>
      </View>

      <View style={styles.grid}>
        {THEME_LIST.map(theme => {
          const selected = theme.key === themeKey;
          return (
            <Pressable
              key={theme.key}
              onPress={() => {
                if (!selected) setTheme(theme.key);
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`${theme.name} theme. ${theme.tagline}`}
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: colors.card,
                  borderColor: selected ? colors.primary : colors.border,
                },
                selected && styles.cardActive,
                pressed && !selected && styles.cardPressed,
              ]}
            >
              <MiniPreview theme={theme} />
              <View style={styles.cardBody}>
                <View style={styles.cardTitleRow}>
                  <Text numberOfLines={1} style={[styles.cardTitle, { color: colors.text }]}>
                    {theme.name}
                  </Text>
                  <View
                    style={[
                      styles.check,
                      {
                        backgroundColor: selected ? colors.primary : 'transparent',
                        borderColor: selected ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    {selected ? (
                      <Ionicons name="checkmark" size={14} color={colors.onPrimary} />
                    ) : null}
                  </View>
                </View>
                <Text numberOfLines={2} style={[styles.cardTagline, { color: colors.textMuted }]}>
                  {theme.tagline}
                </Text>
                <View style={styles.swatches}>
                  {[
                    theme.colors.background,
                    theme.colors.card,
                    theme.colors.accent,
                    theme.colors.neonGlow,
                    theme.colors.bottomBarBg,
                  ].map((swatch, index) => (
                    <View
                      key={`${theme.key}-${index}`}
                      style={[
                        styles.swatch,
                        { backgroundColor: swatch, borderColor: colors.border },
                      ]}
                    />
                  ))}
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    section: {
      gap: 10,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    sectionIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sectionTitle: {
      color: c.text,
      fontSize: 17,
      fontWeight: '800',
    },
    sectionHint: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 1,
    },
    grid: {
      gap: 10,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 11,
      borderRadius: 18,
      borderWidth: 1,
    },
    cardActive: {
      shadowColor: c.primary,
      shadowOpacity: 0.24,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 4,
    },
    cardPressed: {
      opacity: 0.86,
    },
    cardBody: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    cardTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    cardTitle: {
      flex: 1,
      fontSize: 14.5,
      fontWeight: '800',
    },
    check: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardTagline: {
      fontSize: 11.5,
      lineHeight: 16,
    },
    swatches: {
      flexDirection: 'row',
      gap: 5,
      marginTop: 2,
    },
    swatch: {
      width: 18,
      height: 18,
      borderRadius: 6,
      borderWidth: StyleSheet.hairlineWidth,
    },
    preview: {
      width: 104,
      height: 82,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: 'hidden',
    },
    previewHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    previewHeaderDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
    },
    previewHeaderLines: {
      flex: 1,
      gap: 3,
    },
    previewLine: {
      height: 4,
      borderRadius: 2,
      width: '78%',
    },
    previewLineShort: {
      height: 3,
      borderRadius: 2,
      width: '48%',
    },
    previewBody: {
      flex: 1,
      paddingHorizontal: 7,
      paddingTop: 6,
      gap: 4,
    },
    previewCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      padding: 5,
      borderRadius: 7,
      borderWidth: StyleSheet.hairlineWidth,
    },
    previewCardDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
    },
    previewCardLine: {
      height: 3.5,
      borderRadius: 2,
      width: '78%',
    },
    previewCardLineShort: {
      height: 3,
      borderRadius: 2,
      width: '52%',
    },
    previewBubbleRow: {
      flexDirection: 'row',
      paddingHorizontal: 3,
    },
    previewBubble: {
      width: 30,
      height: 8,
      borderRadius: 5,
    },
    previewDock: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-around',
      paddingHorizontal: 12,
      paddingVertical: 4,
    },
    previewDockDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
  });
