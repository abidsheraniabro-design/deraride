export type ThemeKey = 'mint' | 'peach' | 'rose' | 'orange';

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
  /** Brand primary accent. */
  primary: string;
  /** Main accent token (matches the selected theme accent). */
  accent: string;
  /** Secondary accent used in gradients and soft highlights. */
  secondary: string;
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
  /** Floating bottom dock deep shade. */
  bottomBarBg: string;
  /** Inactive icons/labels rendered on the floating bottom dock. */
  bottomBarInactive: string;
  /** Neon ring glow around the active bottom-tab bubble. */
  neonGlow: string;
  /** Primary text/icons rendered on deep surfaces (dock, scenic hero). */
  onDark: string;
  /** Secondary text rendered on deep surfaces (dock labels). */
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
  mode: 'light';
  colors: ThemeColors;
};

export const THEME_STORAGE_KEY = 'app_theme';
export const DEFAULT_THEME_KEY: ThemeKey = 'mint';

const mint: ThemeDefinition = {
  key: 'mint',
  name: 'Mint Green Mix',
  tagline: 'Fresh white with mint-teal accents and a deep green dock',
  mode: 'light',
  colors: {
    background: '#F4FBF7',
    surface: '#F9FEFB',
    card: '#FFFFFF',
    text: '#111827',
    textMuted: '#4B5563',
    primary: '#0D9488',
    accent: '#0D9488',
    secondary: '#10B981',
    border: 'rgba(13, 148, 136, 0.18)',
    bubbleOwn: '#0D9488',
    bubbleOther: '#FFFFFF',
    overlay: 'rgba(17, 24, 39, 0.55)',
    inputBg: '#FFFFFF',
    bottomBarBg: '#0F3D36',
    bottomBarInactive: '#ECFDF5',
    neonGlow: '#34D399',
    onDark: '#FFFFFF',
    onDarkMuted: '#ECFDF5',
    mapPickup: '#0D9488',
    danger: '#DC2626',
    success: '#16A34A',
    onPrimary: '#FFFFFF',
    onAccent: '#FFFFFF',
    onWarning: '#FFFFFF',
    primarySoft: '#DDF5EF',
    accentSoft: '#D1FAE5',
    dangerSoft: '#FEE2E2',
    warning: '#B45309',
    warningSoft: '#FEF3C7',
    shadow: '#0F3D36',
    buttonGradient: ['#10B981', '#0D9488', '#0F766E'],
    heroGradient: ['rgba(15, 61, 54, 0.38)', 'rgba(15, 61, 54, 0.72)', 'rgba(15, 61, 54, 0.92)'],
    cardGradient: ['#FFFFFF', '#E6F7EF'],
    mapBackground: '#E7EFEA',
    mapDark: false,
  },
};

const peach: ThemeDefinition = {
  key: 'peach',
  name: 'Peach Mix',
  tagline: 'Soft white with warm peach accents and a cocoa dock',
  mode: 'light',
  colors: {
    background: '#FFF7F4',
    surface: '#FFFCFA',
    card: '#FFFFFF',
    text: '#111827',
    textMuted: '#4B5563',
    primary: '#FF7A66',
    accent: '#FF7A66',
    secondary: '#FF9E8A',
    border: 'rgba(255, 122, 102, 0.22)',
    bubbleOwn: '#FF7A66',
    bubbleOther: '#FFFFFF',
    overlay: 'rgba(17, 24, 39, 0.55)',
    inputBg: '#FFFFFF',
    bottomBarBg: '#4E2721',
    bottomBarInactive: '#FFF1EC',
    neonGlow: '#FF9E8A',
    onDark: '#FFFFFF',
    onDarkMuted: '#FFF1EC',
    mapPickup: '#FF7A66',
    danger: '#DC2626',
    success: '#16A34A',
    onPrimary: '#FFFFFF',
    onAccent: '#FFFFFF',
    onWarning: '#FFFFFF',
    primarySoft: '#FFE7E1',
    accentSoft: '#FFE5DD',
    dangerSoft: '#FEE2E2',
    warning: '#B45309',
    warningSoft: '#FEF3C7',
    shadow: '#4E2721',
    buttonGradient: ['#FF9E8A', '#FF7A66', '#E05A47'],
    heroGradient: ['rgba(78, 39, 33, 0.38)', 'rgba(78, 39, 33, 0.72)', 'rgba(78, 39, 33, 0.92)'],
    cardGradient: ['#FFFFFF', '#FFF0EB'],
    mapBackground: '#F4ECE8',
    mapDark: false,
  },
};

const rose: ThemeDefinition = {
  key: 'rose',
  name: 'Apple Rose Mix',
  tagline: 'Clean white with rose-red accents and a deep berry dock',
  mode: 'light',
  colors: {
    background: '#FFF5F6',
    surface: '#FFFBFB',
    card: '#FFFFFF',
    text: '#111827',
    textMuted: '#4B5563',
    primary: '#E5484D',
    accent: '#E5484D',
    secondary: '#FB7185',
    border: 'rgba(229, 72, 77, 0.20)',
    bubbleOwn: '#E5484D',
    bubbleOther: '#FFFFFF',
    overlay: 'rgba(17, 24, 39, 0.55)',
    inputBg: '#FFFFFF',
    bottomBarBg: '#4A151B',
    bottomBarInactive: '#FFF1F2',
    neonGlow: '#FB7185',
    onDark: '#FFFFFF',
    onDarkMuted: '#FFF1F2',
    mapPickup: '#E5484D',
    danger: '#DC2626',
    success: '#16A34A',
    onPrimary: '#FFFFFF',
    onAccent: '#FFFFFF',
    onWarning: '#FFFFFF',
    primarySoft: '#FFE4E6',
    accentSoft: '#FFE4E6',
    dangerSoft: '#FEE2E2',
    warning: '#B45309',
    warningSoft: '#FEF3C7',
    shadow: '#4A151B',
    buttonGradient: ['#FB7185', '#E5484D', '#BE123C'],
    heroGradient: ['rgba(74, 21, 27, 0.38)', 'rgba(74, 21, 27, 0.72)', 'rgba(74, 21, 27, 0.92)'],
    cardGradient: ['#FFFFFF', '#FFE9EC'],
    mapBackground: '#F3E9EA',
    mapDark: false,
  },
};

const orange: ThemeDefinition = {
  key: 'orange',
  name: 'Orange Mix',
  tagline: 'Airy white with orange accents and a warm brown dock',
  mode: 'light',
  colors: {
    background: '#FFF8F1',
    surface: '#FFFCF8',
    card: '#FFFFFF',
    text: '#111827',
    textMuted: '#4B5563',
    primary: '#F97316',
    accent: '#F97316',
    secondary: '#FDBA74',
    border: 'rgba(249, 115, 22, 0.22)',
    bubbleOwn: '#F97316',
    bubbleOther: '#FFFFFF',
    overlay: 'rgba(17, 24, 39, 0.55)',
    inputBg: '#FFFFFF',
    bottomBarBg: '#4A2508',
    bottomBarInactive: '#FFF7ED',
    neonGlow: '#FDBA74',
    onDark: '#FFFFFF',
    onDarkMuted: '#FFF7ED',
    mapPickup: '#F97316',
    danger: '#DC2626',
    success: '#16A34A',
    onPrimary: '#FFFFFF',
    onAccent: '#FFFFFF',
    onWarning: '#FFFFFF',
    primarySoft: '#FFEDD5',
    accentSoft: '#FFEDD5',
    dangerSoft: '#FEE2E2',
    warning: '#B45309',
    warningSoft: '#FEF3C7',
    shadow: '#4A2508',
    buttonGradient: ['#FDBA74', '#F97316', '#C2410C'],
    heroGradient: ['rgba(74, 37, 8, 0.38)', 'rgba(74, 37, 8, 0.72)', 'rgba(74, 37, 8, 0.92)'],
    cardGradient: ['#FFFFFF', '#FFF0DF'],
    mapBackground: '#F4ECE4',
    mapDark: false,
  },
};

export const THEMES: Record<ThemeKey, ThemeDefinition> = {
  mint,
  peach,
  rose,
  orange,
};

export const THEME_LIST: ThemeDefinition[] = [mint, peach, rose, orange];

export function isThemeKey(value: string | null | undefined): value is ThemeKey {
  return value === 'mint' || value === 'peach' || value === 'rose' || value === 'orange';
}

/**
 * Resolves a persisted theme key. Legacy dark/premium keys are retired and
 * fall back to the default Mint Green Mix theme.
 */
export function resolveStoredThemeKey(value: string | null | undefined): ThemeKey {
  return isThemeKey(value) ? value : DEFAULT_THEME_KEY;
}
