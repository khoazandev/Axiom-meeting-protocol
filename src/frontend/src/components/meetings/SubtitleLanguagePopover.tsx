'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Globe, Check } from 'lucide-react';
import { ConnectionState } from 'livekit-client';
import { useConnectionState, useRoomContext } from '@livekit/components-react';
import { useTranslationStore } from '@/hooks/useTranslationAudioMuting';

export interface SubtitleLanguagePopoverProps {
  selectedLanguage: string;
  onLanguageChange?: (newLang: string) => void;
}

const LANGUAGE_OPTIONS = [
  {
    code: 'vi',
    flag: '🇻🇳',
    label: 'Tiếng Việt',
    sublabel: 'Dịch ➔ Tiếng Anh',
  },
  {
    code: 'en',
    flag: '🇬🇧',
    label: 'Tiếng Anh',
    sublabel: 'Dịch ➔ Tiếng Việt',
  },
] as const;

export default function SubtitleLanguagePopover({
  selectedLanguage,
  onLanguageChange,
}: SubtitleLanguagePopoverProps) {
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const { enabled, setEnabled, setSourceLang } = useTranslationStore();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (connectionState === ConnectionState.Connected) {
      const currentAttrs = room.localParticipant.attributes || {};
      room.localParticipant
        .setAttributes({
          ...currentAttrs,
          translation_enabled: enabled ? 'true' : 'false',
          translation_source: 'auto',
        })
        .catch((e) => console.warn('Failed to set attributes', e));
    }
  }, [enabled, room, connectionState]);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleSelectLanguage = (langCode: string) => {
    if (!enabled || langCode === selectedLanguage) return;
    setSourceLang(langCode);
    onLanguageChange?.(langCode);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`w-10 h-10 shrink-0 relative transition-all duration-200 flex items-center justify-center rounded-xl cursor-pointer ${
          enabled
            ? 'bg-blue-50 text-blue-600 border border-blue-300 shadow-xs ring-2 ring-blue-100'
            : 'bg-slate-100 hover:bg-slate-200/80 text-slate-600 hover:text-slate-900 border border-slate-200'
        }`}
        title={
          enabled
            ? `Phụ đề song ngữ: Đang BẬT (${selectedLanguage === 'vi' ? 'VI ➔ EN' : 'EN ➔ VI'})`
            : 'Phụ đề song ngữ & Nhận diện ngôn ngữ: Đang TẮT'
        }
      >
        <Globe className="w-5 h-5" />
        {enabled && (
          <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-500 shadow-sm animate-pulse" />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Cài đặt phụ đề song ngữ và nhận diện ngôn ngữ"
          className="absolute bottom-full mb-2.5 left-1/2 -translate-x-1/2 w-72 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur-md shadow-xl p-3.5 z-50 text-slate-800"
        >
          {/* Toggle phụ đề song ngữ */}
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900">Phụ đề song ngữ</p>
              <p className="text-[11px] text-slate-500 truncate">Hiển thị phụ đề dịch VI ⮂ EN</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setEnabled(!enabled)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${
                enabled ? 'bg-blue-600' : 'bg-slate-200'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Chọn nhận diện ngôn ngữ */}
          <div className={`pt-3 transition-opacity ${enabled ? 'opacity-100' : 'opacity-50'}`}>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold text-slate-900">Nhận diện ngôn ngữ</p>
              {!enabled && (
                <span className="text-[10px] font-medium text-slate-500">Bật phụ đề để chọn</span>
              )}
            </div>
            <div className="space-y-1.5">
              {LANGUAGE_OPTIONS.map((opt) => {
                const isSelected = selectedLanguage === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    disabled={!enabled}
                    onClick={() => handleSelectLanguage(opt.code)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition-all ${
                      !enabled
                        ? 'cursor-not-allowed bg-slate-50 border-slate-100 text-slate-400'
                        : isSelected
                          ? 'cursor-pointer bg-blue-50/80 border-blue-200 text-blue-900'
                          : 'cursor-pointer bg-white hover:bg-slate-50 border-slate-200/80 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-base shrink-0">{opt.flag}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{opt.label}</p>
                        <p className="text-[10px] text-slate-500 truncate">{opt.sublabel}</p>
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 shrink-0 text-blue-600" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
