import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME_KEY,
  THEME_LIST,
  THEME_STORAGE_KEY,
  THEMES,
  isThemeKey,
  resolveStoredThemeKey,
} from '../lib/themeModel.ts';

test('only the four light themes exist with Mint Green Mix as default', () => {
  assert.equal(THEME_STORAGE_KEY, 'app_theme');
  assert.equal(DEFAULT_THEME_KEY, 'mint');
  assert.deepEqual(
    THEME_LIST.map(theme => theme.key),
    ['mint', 'peach', 'rose', 'orange'],
  );
  assert.deepEqual(
    THEME_LIST.map(theme => theme.name),
    ['Mint Green Mix', 'Peach Mix', 'Apple Rose Mix', 'Orange Mix'],
  );
  assert.deepEqual(Object.keys(THEMES).sort(), ['mint', 'orange', 'peach', 'rose']);
});

test('every theme has white cards, dark text and no dark mode', () => {
  for (const theme of THEME_LIST) {
    assert.equal(theme.mode, 'light');
    assert.equal(theme.colors.mapDark, false);
    assert.equal(theme.colors.card, '#FFFFFF');
    assert.equal(theme.colors.text, '#111827');
    assert.equal(theme.colors.onDark, '#FFFFFF');
  }
});

test('theme tokens match the specified light palette values', () => {
  const expected = {
    mint: {
      background: '#F4FBF7',
      accent: '#0D9488',
      secondary: '#10B981',
      bottomBarBg: '#0F3D36',
      bottomBarInactive: '#ECFDF5',
      neonGlow: '#34D399',
    },
    peach: {
      background: '#FFF7F4',
      accent: '#FF7A66',
      bottomBarBg: '#4E2721',
      bottomBarInactive: '#FFF1EC',
      neonGlow: '#FF9E8A',
    },
    rose: {
      background: '#FFF5F6',
      accent: '#E5484D',
      bottomBarBg: '#4A151B',
      bottomBarInactive: '#FFF1F2',
      neonGlow: '#FB7185',
    },
    orange: {
      background: '#FFF8F1',
      accent: '#F97316',
      bottomBarBg: '#4A2508',
      bottomBarInactive: '#FFF7ED',
      neonGlow: '#FDBA74',
    },
  } as const;

  for (const [key, tokens] of Object.entries(expected)) {
    const theme = THEMES[key as keyof typeof THEMES];
    for (const [token, value] of Object.entries(tokens)) {
      assert.equal(
        theme.colors[token as keyof typeof theme.colors],
        value,
        `${key}.${token}`,
      );
    }
  }
});

test('retired dark/premium theme keys safely fall back to Mint Green Mix', () => {
  for (const legacy of ['frost', 'midnight', 'emerald', 'royal', 'unknown', '', null, undefined]) {
    assert.equal(resolveStoredThemeKey(legacy), 'mint');
  }
  for (const key of ['mint', 'peach', 'rose', 'orange'] as const) {
    assert.equal(isThemeKey(key), true);
    assert.equal(resolveStoredThemeKey(key), key);
  }
  assert.equal(isThemeKey('midnight'), false);
});
