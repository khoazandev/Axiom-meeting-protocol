'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Copy, Moon, RotateCcw, Sun, Palette, Search, Plus } from 'lucide-react';
import Logo from '@/components/Logo';
import { useThemeStore } from '@/lib/store/useThemeStore';
import { THEME_PRESETS, getThemePresetById, type ThemePresetDefinition } from '@/lib/themePresets';

const DEMO_MEMBERS = [
  { name: 'Nguyễn Minh Quân', role: 'Trưởng nhóm Kỹ thuật', load: 78, tasks: 4, status: 'Tối ưu' },
  { name: 'Trần Thảo Vy', role: 'Thiết kế sản phẩm', load: 110, tasks: 7, status: 'Quá tải' },
  { name: 'Lê Hoàng Nam', role: 'Kỹ sư Backend', load: 0, tasks: 0, status: '0 task' },
];

export default function ThemeDemoPage() {
  const { theme, preset, setTheme, setPreset } = useThemeStore();
  const [copied, setCopied] = useState(false);
  const [activePreviewTab, setActivePreviewTab] = useState<'overview' | 'team' | 'form'>(
    'overview'
  );

  const activePreset = getThemePresetById(preset);
  const isDark = theme === 'dark';

  const handleSelectPreset = (item: ThemePresetDefinition, applyRecommendedMode = false) => {
    setPreset(item.id);
    if (applyRecommendedMode) {
      setTheme(item.recommendedMode);
    }
  };

  const handleCopySpec = async () => {
    const spec = `Theme: ${activePreset.name} (${activePreset.id})\nMode: ${isDark ? 'dark' : 'light'}\nSwatches: ${activePreset.swatches.join(', ')}`;
    try {
      await navigator.clipboard.writeText(spec);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col transition-colors">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-card/90 backdrop-blur-md border-b border-border">
        <div className="axiom-shell-fluid h-12 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/" className="flex items-center gap-2 shrink-0">
              <Logo size={26} showText={true} />
            </Link>
            <span className="h-4 w-px bg-border shrink-0" />
            <span className="text-xs font-medium text-muted-foreground truncate">
              Theme Factory Playground
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center p-0.5 rounded-lg bg-muted border border-border">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`w-20 py-1 rounded-md text-xs font-medium flex items-center justify-center gap-1 cursor-pointer ${
                  !isDark ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Sáng</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`w-20 py-1 rounded-md text-xs font-medium flex items-center justify-center gap-1 cursor-pointer ${
                  isDark ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Tối</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setPreset('default')}
              className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Đặt lại</span>
            </button>

            <Link
              href="/manager"
              className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Xem trên trang thật</span>
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1 axiom-shell-fluid py-5 sm:py-6 space-y-6">
        {/* Intro */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
              Thử nghiệm bộ giao diện Theme Factory
            </h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-[65ch]">
              Chọn bất kỳ bộ màu nào bên dưới để đổi toàn bộ trang web theo thời gian thực. Theme
              được lưu tự động khi bạn chuyển sang trang Chủ, Admin, Manager hoặc Member.
            </p>
          </div>

          <button
            type="button"
            onClick={handleCopySpec}
            className="w-44 shrink-0 px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-muted text-xs font-medium text-foreground inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-primary" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? 'Đã sao chép mã màu' : 'Sao chép thông số'}</span>
          </button>
        </div>

        {/* 2-Column Playground: Presets Picker + Live Component Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: 11 Theme Cards */}
          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
            {THEME_PRESETS.map((item) => {
              const isSelected = activePreset.id === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => handleSelectPreset(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPreset(item);
                    }
                  }}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-card border-primary ring-1 ring-primary/40 shadow-xs'
                      : 'bg-card border-border hover:border-foreground/25'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-foreground truncate">
                          {item.name}
                        </h3>
                        {isSelected && (
                          <span className="px-1.5 py-0.5 rounded bg-primary/15 text-primary text-[10px] font-semibold shrink-0">
                            Đang dùng
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                        {item.tagline}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      {item.swatches.map((hex, i) => (
                        <span
                          key={i}
                          className="w-5 h-5 rounded-md border border-border"
                          style={{ backgroundColor: hex }}
                          title={hex}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-border/60 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate">{item.bestFor}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectPreset(item, true);
                      }}
                      className="shrink-0 text-primary hover:underline font-medium cursor-pointer"
                    >
                      Dùng chế độ {item.recommendedMode === 'dark' ? 'tối' : 'sáng'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right: Live UI Component Preview */}
          <div className="lg:col-span-7 lg:sticky lg:top-20 space-y-5">
            <div className="rounded-2xl bg-card border border-border overflow-hidden">
              {/* Preview Top Bar */}
              <div className="px-5 py-3.5 border-b border-border flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 text-primary" />
                  <span className="text-sm font-semibold text-foreground">{activePreset.name}</span>
                  <span className="text-xs font-mono text-muted-foreground">
                    ({isDark ? 'Dark' : 'Light'})
                  </span>
                </div>

                <div className="flex items-center gap-1 border-b border-transparent">
                  {(
                    [
                      ['overview', 'Tổng quan'],
                      ['team', 'Nhân sự'],
                      ['form', 'Biểu mẫu'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActivePreviewTab(id)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        activePreviewTab === id
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-5 space-y-5 bg-background/40">
                {/* Active Swatch Legend */}
                <div className="grid grid-cols-4 gap-2.5">
                  {activePreset.swatches.map((hex, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-xl bg-card border border-border flex items-center gap-2.5 min-w-0"
                    >
                      <span
                        className="w-6 h-6 rounded-lg border border-border shrink-0"
                        style={{ backgroundColor: hex }}
                      />
                      <span className="text-xs font-mono text-foreground truncate">{hex}</span>
                    </div>
                  ))}
                </div>

                {activePreviewTab === 'overview' && (
                  <>
                    {/* KPI Row */}
                    <div className="grid grid-cols-3 gap-3">
                      <div className="p-4 rounded-xl bg-card border border-border">
                        <div className="text-xs text-muted-foreground">Cuộc họp tháng</div>
                        <div className="text-2xl font-semibold font-mono text-foreground mt-1">
                          48
                        </div>
                      </div>
                      <div className="p-4 rounded-xl bg-card border border-border">
                        <div className="text-xs text-muted-foreground">Đúng giờ</div>
                        <div className="text-2xl font-semibold font-mono text-foreground mt-1">
                          96.4%
                        </div>
                      </div>
                      <div className="p-4 rounded-xl bg-card border border-border">
                        <div className="text-xs text-muted-foreground">Giờ tiết kiệm</div>
                        <div className="text-2xl font-semibold font-mono text-foreground mt-1">
                          34.5h
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons & States */}
                    <div className="p-4 rounded-xl bg-card border border-border space-y-3">
                      <div className="text-xs font-medium text-muted-foreground">
                        Hệ thống nút & trạng thái
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          className="px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Hành động chính</span>
                        </button>
                        <button
                          type="button"
                          className="px-4 py-2 rounded-xl bg-muted hover:bg-muted/80 text-foreground text-xs font-medium cursor-pointer"
                        >
                          Nút phụ
                        </button>
                        <button
                          type="button"
                          className="px-4 py-2 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-medium cursor-pointer"
                        >
                          Viền mảnh
                        </button>
                        <span className="px-2.5 py-1 rounded-md bg-primary/10 text-primary text-xs font-medium">
                          Đang hoạt động
                        </span>
                      </div>
                    </div>
                  </>
                )}

                {activePreviewTab === 'team' && (
                  <div className="space-y-3">
                    {DEMO_MEMBERS.map((m) => (
                      <div
                        key={m.name}
                        className="p-4 rounded-xl bg-card border border-border flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-foreground truncate">
                            {m.name}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">{m.role}</div>
                          <div className="mt-2 w-full h-1.5 bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full bg-primary rounded-full"
                              style={{ width: `${Math.min(100, m.load)}%` }}
                            />
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-xs font-mono font-semibold text-foreground">
                            {m.load}%
                          </div>
                          <div className="text-[11px] text-muted-foreground">{m.tasks} việc</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {activePreviewTab === 'form' && (
                  <div className="p-4 rounded-xl bg-card border border-border space-y-3.5">
                    <div className="relative">
                      <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Tìm kiếm cuộc họp, nhân sự..."
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground mb-1">
                        Tiêu đề cuộc họp
                      </label>
                      <input
                        type="text"
                        defaultValue="Đánh giá tiến độ Sprint tuần 4"
                        className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        className="px-3.5 py-2 rounded-xl bg-muted text-foreground text-xs font-medium cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
                      >
                        Lưu thay đổi
                      </button>
                    </div>
                  </div>
                )}

                {/* Quick Navigation Links to Test Live */}
                <div className="pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">Kiểm thử theme này trên các trang:</span>
                  <div className="flex items-center gap-3">
                    <Link href="/" className="text-primary hover:underline font-medium">
                      Trang chủ
                    </Link>
                    <Link href="/login" className="text-primary hover:underline font-medium">
                      Đăng nhập
                    </Link>
                    <Link href="/admin" className="text-primary hover:underline font-medium">
                      Admin
                    </Link>
                    <Link href="/manager" className="text-primary hover:underline font-medium">
                      Manager
                    </Link>
                    <Link href="/member" className="text-primary hover:underline font-medium">
                      Member
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
