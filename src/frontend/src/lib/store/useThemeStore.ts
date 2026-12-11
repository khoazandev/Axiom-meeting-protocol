import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ThemePresetId } from '@/lib/themePresets';

export type Theme = 'dark' | 'light' | 'system';

interface ThemeState {
  theme: Theme;
  preset: ThemePresetId;
  setTheme: (theme: Theme) => void;
  setPreset: (preset: ThemePresetId) => void;
}

export function applyThemeToDOM(theme: Theme) {
  if (typeof window === 'undefined') return;
  const root = document.documentElement;
  const isDark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  if (isDark) {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export function applyPresetToDOM(preset: ThemePresetId) {
  if (typeof window === 'undefined') return;
  const root = document.documentElement;
  if (!preset || preset === 'default') {
    root.removeAttribute('data-theme-preset');
  } else {
    root.setAttribute('data-theme-preset', preset);
  }
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: 'dark',
      preset: 'default',
      setTheme: (theme: Theme) => {
        applyThemeToDOM(theme);
        set({ theme });
      },
      setPreset: (preset: ThemePresetId) => {
        applyPresetToDOM(preset);
        set({ preset });
      },
    }),
    {
      name: 'axiom_theme',
      onRehydrateStorage: () => (state) => {
        if (state) {
          applyThemeToDOM(state.theme);
          applyPresetToDOM(state.preset || 'default');
        }
      },
    }
  )
);
