import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ThemeKey = 'frost' | 'midnight' | 'emerald' | 'royal';

export type ThemeColors = {
  /** Screen background. */
  background: string;
  /** Slightly raised background (sheets, map chrome). */
  surface: string;
  /** Card / panel background. */
  card: string;
  /** Primary readable text. */
  text: string;
  /** Secondary readable text. */
  textMuted: string;
  /** Brand primary. */
  primary: string;
  /** Neon / secondary accent. */
  accent: string;
  /** Hairline borders and separators. */
  border: string;
  /** Chat bubble for the signed-in user. */
  bubbleOwn: string;
  /** Chat bubble for the other participant. */
  bubbleOther: string;
  /** Modal / scrim overlay. */
  overlay: string;
  /** Text input background. */
  inputBg: string;
  /** Floating bottom dock. */
  bottomBarBg: string;
  /** Primary text/icons rendered on always-dark surfaces (dock, map legend, photo badges). */
  onDark: string;
  /** Secondary text rendered on always-dark surfaces (dock labels). */
  onDarkMuted: string;
  /** Pickup marker/legend colour matching the Leaflet map in the active theme. */
  mapPickup: string;
  danger: string;
  success: string;
  /** Text/icons rendered on top of `primary`. */
  onPrimary: string;
  /** Text/icons rendered on top of `accent`. */
  onAccent: string;
  /** Text/icons rendered on top of `warning`. */
  onWarning: string;
  /** Soft tint of the primary colour. */
  primarySoft: string;
  /** Soft tint of the accent colour. */
  accentSoft: string;
  /** Soft danger background. */
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  /** Shadow colour for elevated cards. */
  shadow: string;
  /** Gradient used by primary action buttons. */
  buttonGradient: readonly [string, string, string];
  /** Gradient used over scenic photos. */
  heroGradient: readonly [string, string, string];
  /** Card gradient used by the floating ride card. */
  cardGradient: readonly [string, string];
  /** Map chrome background while tiles load. */
  mapBackground: string;
  /** Whether the map should use the dark tile treatment. */
  mapDark: boolean;
};

export type ThemeDefinition = {
  key: ThemeKey;
  name: string;
  tagline: string;
  mode: 'light' | 'dark';
  colors: ThemeColors;
};

export const THEME_STORAGE_KEY = 'app_theme';

const frost: ThemeDefinition = {
  key: 'frost',
  name: 'Frost Mountain',
  tagline: 'Clean frosted glass with teal-green accents',
  mode: 'light',
  colors: {
    background: '#F1F7F5',
    surface: '#F8FBFA',
    card: '#FFFFFF',
    text: '#0F172A',
    textMuted: '#64748B',
    primary: '#1F8A70',
    accent: '#2DD4BF',
    border: 'rgba(31, 138, 112, 0.16)',
    bubbleOwn: '#1A7F68',
    bubbleOther: '#FFFFFF',
    overlay: 'rgba(15, 23, 42, 0.55)',
    inputBg: '#FFFFFF',
    bottomBarBg: '#0B1220',
    onDark: '#FFFFFF',
    onDarkMuted: '#A9B7B5',
    mapPickup: '#0F766E',
    danger: '#DC2626',
    success: '#16A34A',
    onPrimary: '#FFFFFF',
    onAccent: '#042F2E',
    onWarning: '#FFFFFF',
    primarySoft: '#E6F6F1',
    accentSoft: '#CCFBF1',
    dangerSoft: '#FEE2E2',
    warning: '#B45309',
    warningSoft: '#FEF3C7',
    shadow: '#0F172A',
    buttonGradient: ['#2DD4BF', '#1F8A70', '#0F766E'],
    heroGradient: ['rgba(4,28,24,0.38)', 'rgba(4,34,29,0.72)', 'rgba(4,28,24,0.90)'],
    cardGradient: ['#FFFFFF', '#E9FBF5'],
    mapBackground: '#E8EEF3',
    mapDark: false,
  },
};

const midnight: ThemeDefinition = {
  key: 'midnight',
  name: 'Midnight Drive',
  tagline: 'Deep charcoal with a neon teal glow',
  mode: 'dark',
  colors: {
    background: '#0F1115',
    surface: '#141820',
    card: '#1C1F26',
    text: '#F8FAFC',
    textMuted: '#94A3B8',
    primary: '#14B8A6',
    accent: '#5EEAD4',
    border: 'rgba(45, 212, 191, 0.22)',
    bubbleOwn: '#0F766E',
    bubbleOther: '#1C1F26',
    overlay: 'rgba(0, 0, 0, 0.68)',
    inputBg: '#12161C',
    bottomBarBg: '#080A0E',
    onDark: '#F8FAFC',
    onDarkMuted: '#94A3B8',
    mapPickup: '#2DD4BF',
    danger: '#F87171',
    success: '#34D399',
    onPrimary: '#042F2E',
    onAccent: '#042F2E',
    onWarning: '#0F1115',
    primarySoft: 'rgba(20, 184, 166, 0.14)',
    accentSoft: 'rgba(94, 234, 212, 0.16)',
    dangerSoft: 'rgba(248, 113, 113, 0.14)',
    warning: '#FBBF24',
    warningSoft: 'rgba(251, 191, 36, 0.14)',
    shadow: '#000000',
    buttonGradient: ['#2DD4BF', '#14B8A6', '#0F766E'],
    heroGradient: ['rgba(3,7,18,0.55)', 'rgba(3,7,18,0.78)', 'rgba(3,7,18,0.95)'],
    cardGradient: ['#1C1F26', '#12201F'],
    mapBackground: '#10141A',
    mapDark: true,
  },
};

const emerald: ThemeDefinition = {
  key: 'emerald',
  name: 'Emerald Valley',
  tagline: 'Forest green, soft mint and warm cream',
  mode: 'light',
  colors: {
    background: '#F1F6EE',
    surface: '#FAFCF7',
    card: '#FFFDF6',
    text: '#102A1E',
    textMuted: '#4B6357',
    primary: '#0B6B4F',
    accent: '#34D399',
    border: 'rgba(11, 107, 79, 0.18)',
    bubbleOwn: '#0B6B4F',
    bubbleOther: '#FFFDF6',
    overlay: 'rgba(6, 30, 20, 0.58)',
    inputBg: '#FFFDF6',
    bottomBarBg: '#06251A',
    onDark: '#F8FAFC',
    onDarkMuted: '#A7C4B5',
    mapPickup: '#0F766E',
    danger: '#B91C1C',
    success: '#15803D',
    onPrimary: '#FFFFFF',
    onAccent: '#052E1B',
    onWarning: '#FFFFFF',
    primarySoft: '#DDF3E6',
    accentSoft: '#D1FAE5',
    dangerSoft: '#FEE2E2',
    warning: '#B45309',
    warningSoft: '#FEF3C7',
    shadow: '#052E1B',
    buttonGradient: ['#34D399', '#0B6B4F', '#064E3B'],
    heroGradient: ['rgba(3,32,23,0.42)', 'rgba(4,45,32,0.74)', 'rgba(3,26,19,0.92)'],
    cardGradient: ['#FFFDF6', '#E7F6EC'],
    mapBackground: '#E7EFE7',
    mapDark: false,
  },
};

const royal: ThemeDefinition = {
  key: 'royal',
  name: 'Royal Dusk',
  tagline: 'Slate indigo with warm amber gold',
  mode: 'dark',
  colors: {
    background: '#141426',
    surface: '#1A1930',
    card: '#232244',
    text: '#F8F5FF',
    textMuted: '#B9B4D0',
    primary: '#D97706',
    accent: '#F59E0B',
    border: 'rgba(245, 158, 11, 0.24)',
    bubbleOwn: '#B45309',
    bubbleOther: '#2A2850',
    overlay: 'rgba(10, 8, 24, 0.70)',
    inputBg: '#1B1A33',
    bottomBarBg: '#0C0B1A',
    onDark: '#F8F5FF',
    onDarkMuted: '#B9B4D0',
    mapPickup: '#2DD4BF',
    danger: '#FB7185',
    success: '#34D399',
    onPrimary: '#1C1206',
    onAccent: '#1C1206',
    onWarning: '#1C1206',
    primarySoft: 'rgba(217, 119, 6, 0.16)',
    accentSoft: 'rgba(245, 158, 11, 0.18)',
    dangerSoft: 'rgba(251, 113, 133, 0.15)',
    warning: '#FBBF24',
    warningSoft: 'rgba(251, 191, 36, 0.14)',
    shadow: '#05040E',
    buttonGradient: ['#F59E0B', '#D97706', '#B45309'],
    heroGradient: ['rgba(14,12,38,0.50)', 'rgba(18,15,48,0.78)', 'rgba(10,8,24,0.95)'],
    cardGradient: ['#232244', '#2A2140'],
    mapBackground: '#161529',
    mapDark: true,
  },
};

export const THEMES: Record<ThemeKey, ThemeDefinition> = {
  frost,
  midnight,
  emerald,
  royal,
};

export const THEME_LIST: ThemeDefinition[] = [frost, midnight, emerald, royal];

export function isThemeKey(value: string | null | undefined): value is ThemeKey {
  return value === 'frost' || value === 'midnight' || value === 'emerald' || value === 'royal';
}

type ThemeContextValue = {
  themeKey: ThemeKey;
  theme: ThemeDefinition;
  colors: ThemeColors;
  isDark: boolean;
  hydrated: boolean;
  setTheme: (key: ThemeKey) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeKey, setThemeKey] = useState<ThemeKey>('frost');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then(stored => {
        if (mounted && isThemeKey(stored)) setThemeKey(stored);
      })
      .catch(() => {
        // Keep Frost Mountain when local storage is unavailable.
      })
      .finally(() => {
        if (mounted) setHydrated(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const setTheme = useCallback((key: ThemeKey) => {
    setThemeKey(key);
    void AsyncStorage.setItem(THEME_STORAGE_KEY, key).catch(() => {
      // The selection still applies for this session if persistence fails.
    });
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const theme = THEMES[themeKey];
    return {
      themeKey,
      theme,
      colors: theme.colors,
      isDark: theme.mode === 'dark',
      hydrated,
      setTheme,
    };
  }, [hydrated, setTheme, themeKey]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return value;
}

/** Convenience hook for screens that only need the semantic palette. */
export function useThemeColors(): ThemeColors {
  return useTheme().colors;
}
