'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { MatIcon } from '@/components/ui/MatIcon';
import { Pin, PinOff, ChevronRight, LogOut } from 'lucide-react';
import { generateInitialsAvatar } from '@/components/profile/UserProfileModal';

export type AdminSectionKey =
  | 'overview'
  | 'members'
  | 'departments'
  | 'jira'
  | 'policies'
  | 'audit'
  | 'archives'
  | 'recruitment';

export interface NavSectionItem {
  id: AdminSectionKey;
  label: string;
  sublabel: string;
  icon: string;
  badge?: string;
  badgeColor?: string;
  shortcut: string;
}

export const NAV_SECTIONS: NavSectionItem[] = [
  {
    id: 'overview',
    label: 'Tổng quan',
    sublabel: 'Vận hành & phê duyệt',
    icon: 'speed',
    shortcut: '⌘1',
  },
  {
    id: 'members',
    label: 'Nhân sự',
    sublabel: 'Thành viên & phân quyền',
    icon: 'manage_accounts',
    shortcut: '⌘2',
  },
  {
    id: 'departments',
    label: 'Tiến độ',
    sublabel: 'Phòng ban & lộ trình',
    icon: 'task_alt',
    shortcut: '⌘3',
  },
  {
    id: 'jira',
    label: 'Công việc',
    sublabel: 'Không gian dự án',
    icon: 'view_kanban',
    shortcut: '⌘4',
  },
  {
    id: 'policies',
    label: 'Quy chế',
    sublabel: 'Cổng kiểm soát họp',
    icon: 'gavel',
    shortcut: '⌘5',
  },
  {
    id: 'audit',
    label: 'An ninh',
    sublabel: 'Nhật ký kiểm toán',
    icon: 'security',
    shortcut: '⌘6',
  },
  {
    id: 'archives',
    label: 'Tài liệu',
    sublabel: 'Biên bản cuộc họp',
    icon: 'library_books',
    shortcut: '⌘7',
  },
  {
    id: 'recruitment',
    label: 'Tuyển dụng',
    sublabel: 'Hồ sơ & ứng viên',
    icon: 'domain',
    shortcut: '⌘8',
  },
];

import { useAuthStore } from '@/lib/store/useAuthStore';

interface CurlyBracketSidebarProps {
  activeSection: AdminSectionKey;
  onSelectSection: (section: AdminSectionKey) => void;
  onOpenInviteModal?: () => void;
  onOpenProfile?: () => void;
  onLogout?: () => void;
}

export function CurlyBracketSidebar({
  activeSection,
  onSelectSection,
  onOpenProfile,
  onLogout,
}: CurlyBracketSidebarProps) {
  const { user } = useAuthStore();
  // Visibility & Interaction States
  const [isOpen, setIsOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [hoveredSection, setHoveredSection] = useState<AdminSectionKey | null>(null);

  // Debounce ref to prevent accidental closing when mouse moves slightly outside
  const leaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Keyboard navigation (Esc, ⌘1-NAV_SECTIONS.length)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPinned) {
        setIsOpen(false);
      }
      if (e.metaKey || e.ctrlKey) {
        const num = parseInt(e.key);
        if (num >= 1 && num <= NAV_SECTIONS.length) {
          e.preventDefault();
          onSelectSection(NAV_SECTIONS[num - 1].id);
          // Briefly reveal sidebar to confirm selection
          setIsOpen(true);
          if (!isPinned) {
            if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
            leaveTimerRef.current = setTimeout(() => setIsOpen(false), 2000);
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPinned, onSelectSection]);

  // Mouse hover handlers with graceful debounce
  const handleMouseEnter = () => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    setIsOpen(true);
  };

  const handleMouseLeave = () => {
    if (isPinned) return;
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = setTimeout(() => {
      setIsOpen(false);
      setHoveredSection(null);
    }, 320); // 320ms smooth grace window
  };

  const isVisible = isOpen || isPinned;

  return (
    <>
      {/* ── 1. Invisible Edge Trigger Zone (Desktop only >= lg) ── */}
      <div
        className="hidden lg:block fixed left-0 top-0 bottom-0 w-6 z-40"
        onMouseEnter={handleMouseEnter}
        onMouseMove={handleMouseEnter}
      />

      {/* ── 2. Subtle Edge Peek Indicator ── */}
      {!isVisible && (
        <button
          onClick={() => setIsOpen(true)}
          onMouseEnter={handleMouseEnter}
          className="hidden lg:flex fixed left-0 top-1/2 -translate-y-1/2 z-40 group items-center justify-center p-0.5 cursor-pointer transition-all duration-300"
          title="Mở thanh điều hướng"
        >
          <div className="w-1 h-12 rounded-r-full bg-slate-300 dark:bg-slate-700 group-hover:w-2.5 group-hover:h-16 group-hover:bg-primary transition-all duration-200 flex items-center justify-end pr-0.5">
            <ChevronRight className="w-2.5 h-2.5 text-white opacity-0 group-hover:opacity-100 transition-opacity duration-150" />
          </div>
        </button>
      )}

      {/* ── 3. Minimalist Floating Navigation Dock ── */}
      <aside
        className={`hidden lg:block fixed left-3.5 top-1/2 -translate-y-1/2 z-50 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] select-none ${
          isVisible
            ? 'translate-x-0 opacity-100 pointer-events-auto'
            : '-translate-x-24 opacity-0 pointer-events-none'
        }`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <div className="relative rounded-2xl bg-card/95 backdrop-blur-xl border border-border shadow-lg p-1.5 flex flex-col items-center gap-1">
          <nav className="flex flex-col items-center gap-1" aria-label="Admin Navigation">
            {NAV_SECTIONS.map((section) => {
              const isActive = activeSection === section.id;
              const isHovered = hoveredSection === section.id;

              return (
                <div
                  key={section.id}
                  className="relative flex items-center justify-center"
                  onMouseEnter={() => setHoveredSection(section.id)}
                  onMouseLeave={() => setHoveredSection(null)}
                >
                  <button
                    onClick={() => onSelectSection(section.id)}
                    className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-150 cursor-pointer active:scale-95 ${
                      isActive
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                    }`}
                    title={`${section.label} (${section.shortcut})`}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <MatIcon name={section.icon} size={19} />
                  </button>

                  {isHovered && (
                    <div className="absolute left-12 top-1/2 -translate-y-1/2 z-50 pointer-events-none animate-in fade-in slide-in-from-left-1 duration-150 whitespace-nowrap">
                      <div className="px-3 py-1.5 rounded-lg bg-card border border-border shadow-md flex items-center gap-2.5">
                        <span className="text-xs font-semibold text-foreground">
                          {section.label}
                        </span>
                        <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                          {section.shortcut}
                        </kbd>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          <div className="w-full flex flex-col items-center gap-1 pt-1.5 pb-0.5">
            <div className="w-5 h-px bg-border" />

            <button
              type="button"
              onClick={onOpenProfile}
              className="w-8 h-8 rounded-lg overflow-hidden border border-border hover:border-primary transition-colors cursor-pointer"
              title="Hồ sơ cá nhân"
            >
              <img
                src={user?.avatar_url || generateInitialsAvatar(user?.full_name || 'OWNER')}
                alt={user?.full_name || 'OWNER'}
                className="w-full h-full object-cover"
              />
            </button>

            <button
              type="button"
              onClick={() => setIsPinned(!isPinned)}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                isPinned
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
              title={isPinned ? 'Bỏ ghim menu' : 'Ghim menu'}
            >
              {isPinned ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
            </button>

            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                title="Đăng xuất"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}

export default CurlyBracketSidebar;
