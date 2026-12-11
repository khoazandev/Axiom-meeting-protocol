'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Ban, Layers, Loader2, Sparkles, Upload } from 'lucide-react';
import {
  PRESET_BACKGROUNDS,
  readBackgroundImageFile,
  type BackgroundEffectStatus,
  type BackgroundOption,
} from '@/lib/backgroundEffects';

interface BackgroundEffectControlProps {
  selectedBackground: BackgroundOption | null;
  onSelect: (bg: BackgroundOption) => void;
  status: BackgroundEffectStatus;
  error: string | null;
  hasCamera: boolean;
  supported: boolean;
}

/**
 * Toolbar button + popover selector for switching virtual backgrounds and blur inside a room.
 */
export function BackgroundEffectControl({
  selectedBackground,
  onSelect,
  status,
  error,
  hasCamera,
  supported,
}: BackgroundEffectControlProps) {
  const [open, setOpen] = useState(false);
  const [uploadedCustomUrl, setUploadedCustomUrl] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const customUrl =
    uploadedCustomUrl ??
    (selectedBackground?.type === 'custom' && selectedBackground.url
      ? selectedBackground.url
      : null);

  const isActive = Boolean(selectedBackground && selectedBackground.type !== 'none');

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  const handleSelectOption = (bg: BackgroundOption) => {
    setUploadError(null);
    onSelect(bg);
    setOpen(false);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const option = await readBackgroundImageFile(file);
      setUploadError(null);
      setUploadedCustomUrl(option.url ?? null);
      onSelect(option);
      setOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không thể đọc tệp ảnh.');
    }
  };

  const displayedError = uploadError || error;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        data-bg-status={status}
        aria-label="Hiệu ứng phông nền"
        aria-expanded={open}
        title="Hiệu ứng phông nền"
        className={`w-10 h-10 shrink-0 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
          isActive
            ? 'bg-blue-50 hover:bg-blue-100 text-blue-600 border-blue-400 shadow-xs'
            : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border-slate-200'
        }`}
      >
        <Sparkles className="w-5 h-5" />
      </button>

      {open && (
        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-80 rounded-2xl bg-white border border-slate-200 shadow-2xl p-3 text-slate-800 space-y-2.5 z-50 animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5 truncate">
              <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="truncate">Hiệu ứng phông nền</span>
            </span>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={!supported}
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-semibold flex items-center gap-1.5 shrink-0 transition-all cursor-pointer active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Upload className="w-3 h-3 shrink-0" />
              <span>Tải ảnh từ máy</span>
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {PRESET_BACKGROUNDS.map((bg) => {
              const selected = (selectedBackground?.id ?? 'none') === bg.id;
              const disabled = !supported && bg.type !== 'none';
              return (
                <button
                  key={bg.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleSelectOption(bg)}
                  title={bg.name}
                  className={`group relative rounded-lg overflow-hidden aspect-video border-2 transition-all duration-150 flex flex-col items-center justify-center cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    selected
                      ? 'border-blue-600 ring-2 ring-blue-100 shadow-sm'
                      : 'border-slate-200 hover:border-slate-300 bg-slate-50'
                  }`}
                >
                  {bg.type === 'none' && (
                    <div className="flex flex-col items-center justify-center p-1 text-slate-500 group-hover:text-slate-800 w-full min-w-0">
                      <Ban className="w-3.5 h-3.5 mb-0.5 shrink-0" />
                      <span className="text-[9px] font-medium leading-tight truncate max-w-full">
                        {bg.name}
                      </span>
                    </div>
                  )}

                  {(bg.type === 'blur-light' || bg.type === 'blur-heavy') && (
                    <div className="flex flex-col items-center justify-center p-1 text-blue-600 w-full min-w-0">
                      <Layers
                        className={`w-3.5 h-3.5 mb-0.5 shrink-0 ${bg.type === 'blur-light' ? 'opacity-75' : ''}`}
                      />
                      <span className="text-[9px] font-medium leading-tight truncate max-w-full">
                        {bg.name}
                      </span>
                    </div>
                  )}

                  {bg.type === 'preset' && bg.thumbnail && (
                    <>
                      <img
                        src={bg.thumbnail}
                        alt={bg.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-slate-900/70 backdrop-blur-xs py-0.5 px-1 text-center">
                        <span className="text-[8.5px] font-semibold text-white block truncate">
                          {bg.name}
                        </span>
                      </div>
                    </>
                  )}
                </button>
              );
            })}

            {customUrl && (
              <button
                type="button"
                disabled={!supported}
                onClick={() =>
                  handleSelectOption({
                    id: 'custom',
                    name: 'Ảnh của bạn',
                    type: 'custom',
                    url: customUrl,
                    thumbnail: customUrl,
                  })
                }
                title="Ảnh của bạn"
                className={`group relative rounded-lg overflow-hidden aspect-video border-2 transition-all duration-150 flex flex-col items-center justify-center cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  selectedBackground?.id === 'custom'
                    ? 'border-blue-600 ring-2 ring-blue-100 shadow-sm'
                    : 'border-slate-200 hover:border-slate-300 bg-slate-50'
                }`}
              >
                <img
                  src={customUrl}
                  alt="Ảnh của bạn"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute inset-x-0 bottom-0 bg-blue-900/80 py-0.5 px-1 text-center">
                  <span className="text-[8.5px] font-bold text-white block truncate">
                    Ảnh của bạn
                  </span>
                </div>
              </button>
            )}
          </div>

          <div className="h-4 flex items-center gap-1.5 text-[11px] min-w-0">
            {!supported ? (
              <span className="text-amber-600 font-medium truncate">
                Trình duyệt không hỗ trợ hiệu ứng phông nền
              </span>
            ) : !hasCamera ? (
              <span className="text-slate-500 truncate">Chọn phông nền để tự động bật camera</span>
            ) : status === 'applying' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-blue-600 shrink-0" />
                <span className="text-blue-600 font-medium truncate">Đang áp dụng…</span>
              </>
            ) : displayedError ? (
              <span className="text-rose-600 font-medium truncate" title={displayedError}>
                {displayedError}
              </span>
            ) : status === 'active' && selectedBackground ? (
              <span className="text-emerald-600 font-medium truncate">
                Đang bật: {selectedBackground.name}
              </span>
            ) : (
              <span className="text-slate-400 truncate">Chọn làm mờ hoặc hình nền cho camera</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
