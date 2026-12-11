'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Palette, Sun, Moon, Check, RotateCcw, ExternalLink, X } from 'lucide-react';
import { useThemeStore, applyThemeToDOM, applyPresetToDOM } from '@/lib/store/useThemeStore';
import { THEME_PRESETS, getThemePresetById, type ThemePresetId } from '@/lib/themePresets';

export function ThemeFactorySwitcher() {
  const pathname = usePathname();
  const { theme, preset, setTheme, setPreset } = useThemeStore();
  const [open, setOpen] = useState(false);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  useEffect(() => {
    applyThemeToDOM(theme);
    applyPresetToDOM(preset || 'default');
  }, [theme, preset]);

  // Hide inside live video meeting rooms so it never overlaps call controls
  if (pathname?.startsWith('/meetings/') && pathname !== '/meetings/create') {
    return null;
  }

  const activePreset = getThemePresetById(mounted ? preset : 'default');
  const isDark = mounted ? theme === 'dark' : true;

  const handleSelectPreset = (id: ThemePresetId) => {
    setPreset(id);
  };

  const handleReset = () => {
    setPreset('default');
  };

  return (
    <div className="fixed bottom-3 left-3 sm:bottom-5 sm:left-5 z-50">
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="relative z-50 mb-2.5 w-80 max-w-[calc(100vw-2.5rem)] rounded-2xl bg-card border border-border shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-150">
            {/* Header */}
            <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground truncate">
                  Theme Factory Demo
                </div>
                <div className="text-[11px] text-muted-foreground truncate">
                  Thử trực tiếp 10 bộ theme trên toàn web
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                aria-label="Đóng bảng chọn theme"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Light / Dark Mode Switch */}
            <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">Chế độ nền</span>
              <div className="flex items-center p-0.5 rounded-lg bg-muted border border-border">
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={`w-20 py-1 rounded-md text-xs font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    !isDark
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>Sáng</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={`w-20 py-1 rounded-md text-xs font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    isDark
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>Tối</span>
                </button>
              </div>
            </div>

            {/* Preset List */}
            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {THEME_PRESETS.map((item) => {
                const selected = activePreset.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPreset(item.id)}
                    className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary/10 text-foreground border border-primary/30'
                        : 'hover:bg-muted text-foreground border border-transparent'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold truncate">{item.name}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {item.tagline}
                      </p>
                    </div>

                    <div className="flex items-center -space-x-1 shrink-0">
                      {item.swatches.map((hex, i) => (
                        <span
                          key={i}
                          className="w-4 h-4 rounded-full border border-border shadow-2xs"
                          style={{ backgroundColor: hex }}
                          title={hex}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Footer Actions */}
            <div className="px-3 py-2.5 border-t border-border bg-background/60 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Mặc định</span>
              </button>

              <Link
                href="/theme-demo"
                onClick={() => setOpen(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                <span>Mở Studio</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
          </div>
        </>
      )}

      {/* Responsive CLS-safe Trigger Pill: icon button on mobile, fixed w-44 on sm+ */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={`Theme hiện tại: ${activePreset.name}`}
        aria-label={`Đổi theme (${activePreset.name})`}
        className="w-9 h-9 sm:w-44 sm:h-9 sm:px-3 rounded-full bg-card/95 backdrop-blur-md border border-border shadow-lg hover:border-primary/50 text-foreground flex items-center justify-center sm:justify-between gap-2 cursor-pointer active:scale-[0.98]"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Palette className="w-4 h-4 text-primary shrink-0" />
          <span className="hidden sm:inline text-xs font-semibold truncate">
            {activePreset.name}
          </span>
        </div>
        <span
          className="hidden sm:inline-block w-3 h-3 rounded-full border border-border shrink-0"
          style={{ backgroundColor: activePreset.swatches[0] }}
        />
      </button>
    </div>
  );
}
