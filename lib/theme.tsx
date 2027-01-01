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
import {
  DEFAULT_THEME_KEY,
  THEME_LIST,
  THEME_STORAGE_KEY,
  THEMES,
  isThemeKey,
  resolveStoredThemeKey,
  type ThemeColors,
  type ThemeDefinition,
  type ThemeKey,
} from './themeModel';

export {
  DEFAULT_THEME_KEY,
  THEME_LIST,
  THEME_STORAGE_KEY,
  THEMES,
  isThemeKey,
  resolveStoredThemeKey,
};
export type { ThemeColors, ThemeDefinition, ThemeKey };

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
  const [themeKey, setThemeKey] = useState<ThemeKey>(DEFAULT_THEME_KEY);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then(stored => {
        if (!mounted) return;
        const resolved = resolveStoredThemeKey(stored);
        setThemeKey(resolved);
        // Migrate retired (dark/premium) or invalid persisted keys to the new default.
        if (stored !== null && stored !== resolved) {
          void AsyncStorage.setItem(THEME_STORAGE_KEY, resolved).catch(() => {
            // Migration is best-effort; the in-memory selection still applies.
          });
        }
      })
      .catch(() => {
        // Keep Mint Green Mix when local storage is unavailable.
      })
      .finally(() => {
        if (mounted) setHydrated(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const setTheme = useCallback((key: ThemeKey) => {
    if (!isThemeKey(key)) return;
    setThemeKey(key);
    void AsyncStorage.setItem(THEME_STORAGE_KEY, key).catch(() => {
      // The selection still applies for this session if persistence fails.
    });
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const theme = THEMES[themeKey] ?? THEMES[DEFAULT_THEME_KEY];
    return {
      themeKey,
      theme,
      colors: theme.colors,
      isDark: false,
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
