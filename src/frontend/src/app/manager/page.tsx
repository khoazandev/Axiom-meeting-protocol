'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ManagerCurlyBracketSidebar,
  ManagerNavKey,
  MANAGER_NAV_SECTIONS,
  ManagerNavSectionItem,
} from '@/components/manager/ManagerCurlyBracketSidebar';
import { ManagerMeetingsTab } from '@/components/manager/ManagerMeetingsTab';
import { ManagerKanbanTaskTab } from '@/components/manager/ManagerKanbanTaskTab';
import { ManagerTeamTab } from '@/components/manager/ManagerTeamTab';
import { ManagerRecruitmentTab } from '@/components/manager/ManagerRecruitmentTab';
import { MeetingArchiveRepository } from '@/components/archive/MeetingArchiveRepository';
import { UserProfileModal, generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { authApi } from '@/lib/api';
import { recruitmentApi } from '@/lib/recruitment-api';
import Logo from '@/components/Logo';
import { Bell, CheckCircle2, Briefcase } from 'lucide-react';
import { ThemeToggle } from '@/components/layout/theme-toggle';

const VALID_MANAGER_TABS: ManagerNavKey[] = [
  'meetings',
  'kanban',
  'team',
  'archives',
  'recruitment',
];

function ManagerWorkspaceInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, activeOrganization, organizations, logout, updateUser } = useAuthStore();
  const orgId = activeOrganization?.id || organizations[0]?.id || '';

  const rawTabParam = searchParams.get('tab');
  const rawViewParam = searchParams.get('view');
  const resolvedTabParam: ManagerNavKey | null =
    rawTabParam === 'calendar'
      ? 'meetings'
      : rawTabParam && VALID_MANAGER_TABS.includes(rawTabParam as ManagerNavKey)
        ? (rawTabParam as ManagerNavKey)
        : null;
  const meetingsInitialView: 'list' | 'calendar' =
    rawTabParam === 'calendar' || rawViewParam === 'calendar' ? 'calendar' : 'list';

  const [activeTab, setActiveTab] = useState<ManagerNavKey>(resolvedTabParam || 'meetings');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [, setCanReviewRecruitment] = useState(false);

  const [prevResolvedTab, setPrevResolvedTab] = useState(resolvedTabParam);
  if (resolvedTabParam !== prevResolvedTab) {
    setPrevResolvedTab(resolvedTabParam);
    if (resolvedTabParam) {
      setActiveTab(resolvedTabParam);
    }
  }

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  }, []);

  const handleLogout = () => {
    logout();
    router.push('/login');
  };

  // Ensure current manager session has up-to-date department_id and department_name
  useEffect(() => {
    authApi
      .me()
      .then((freshUser) => {
        if (freshUser) {
          updateUser(freshUser);
        }
      })
      .catch(() => {});
  }, [updateUser]);

  useEffect(() => {
    if (!orgId) return;
    recruitmentApi
      .getContext(orgId)
      .then((ctx) => {
        if (
          ctx.permissions.includes('recruitment.review') ||
          ctx.permissions.includes('recruitment.manage')
        ) {
          setCanReviewRecruitment(true);
        }
      })
      .catch(() => {});
  }, [orgId]);

  const navSections: ManagerNavSectionItem[] = React.useMemo(() => {
    return [
      ...MANAGER_NAV_SECTIONS,
      {
        id: 'recruitment',
        label: 'Tuyển dụng',
        sublabel: 'Ứng viên & đánh giá',
        icon: Briefcase,
        shortcut: '⌘5',
      },
    ];
  }, []);

  const currentAvatar =
    user?.avatar_url || generateInitialsAvatar(user?.full_name || 'Trần Minh Khoa');

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col font-sans transition-colors selection:bg-primary selection:text-primary-foreground antialiased">
      {/* ── 1. Floating Navigation Dock ── */}
      <ManagerCurlyBracketSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        sections={navSections}
        onOpenProfile={() => setIsProfileModalOpen(true)}
        onLogout={handleLogout}
      />

      {/* ── 2. Minimalist Top Header ── */}
      <header className="sticky top-0 z-30 w-full bg-card/90 backdrop-blur-md border-b border-border">
        <div className="axiom-shell-fluid h-12 flex items-center justify-between gap-3">
          {/* Left: Clean Brand Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/manager" className="flex items-center gap-2 shrink-0">
              <Logo size={28} showText={true} />
            </Link>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => showToast('Không có thông báo mới')}
              className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
              title="Thông báo"
            >
              <Bell size={16} />
            </button>

            <ThemeToggle />

            <span className="h-4 w-px bg-border mx-1" />

            <button
              type="button"
              onClick={() => setIsProfileModalOpen(true)}
              className="flex items-center gap-2.5 group cursor-pointer px-1.5 py-1 rounded-xl hover:bg-muted transition-colors"
              title={user?.full_name || 'Quản lý phòng ban'}
            >
              <img
                src={currentAvatar}
                alt={user?.full_name || 'Quản lý phòng ban'}
                className="w-7 h-7 rounded-lg object-cover border border-border shrink-0"
              />
              <div className="hidden sm:block text-left max-w-[140px]">
                <div className="text-xs font-semibold text-foreground leading-tight truncate">
                  {user?.full_name || 'Quản lý phòng ban'}
                </div>
                <div className="text-[10px] font-mono text-muted-foreground leading-tight">
                  MANAGER
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Tier 2: Prominent Pill Navigation Tabs */}
        <div className="axiom-shell-fluid border-t border-border/60 py-1">
          <nav
            className="flex items-center gap-1.5 overflow-x-auto scrollbar-none"
            aria-label="Manager Navigation Tabs"
          >
            {navSections.map((sec) => {
              const isSelected = activeTab === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveTab(sec.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-primary text-primary-foreground font-semibold shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted font-medium'
                  }`}
                  title={`${sec.label} (${sec.shortcut})`}
                >
                  {sec.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* ── 3. Content Stage ── */}
      <main id="main-content" className="flex-1 axiom-shell-fluid py-4 sm:py-5">
        <div className="w-full">
          {activeTab === 'meetings' && (
            <ManagerMeetingsTab onNotify={showToast} initialViewMode={meetingsInitialView} />
          )}

          {activeTab === 'kanban' && <ManagerKanbanTaskTab onNotify={showToast} />}

          {activeTab === 'team' && <ManagerTeamTab onNotify={showToast} />}

          {activeTab === 'archives' && (
            <MeetingArchiveRepository
              userRole="MANAGER"
              departmentId={user?.department_id}
              departmentName={user?.department_name || undefined}
              onNotify={showToast}
            />
          )}

          {activeTab === 'recruitment' && (
            <ManagerRecruitmentTab organizationId={orgId} onNotify={showToast} />
          )}
        </div>
      </main>

      {/* User Profile & Avatar Customization Modal */}
      <UserProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        onNotify={showToast}
      />

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 animate-in fade-in slide-in-from-bottom-3 duration-300">
          <div className="bg-slate-900 text-white dark:bg-white dark:text-slate-900 px-4 py-3 rounded-2xl shadow-xl flex items-center gap-3 border border-slate-700/50 text-xs font-semibold">
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ManagerWorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <ManagerWorkspaceInner />
    </Suspense>
  );
}
