'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  MemberCurlyBracketSidebar,
  MemberSectionKey,
  MEMBER_NAV_SECTIONS,
} from '@/components/member/MemberCurlyBracketSidebar';
import { MemberMeetingsTab } from '@/components/member/MemberMeetingsTab';
import { MemberJiraWorkspaceTab } from '@/components/member/MemberJiraWorkspaceTab';
import { MeetingArchiveRepository } from '@/components/archive/MeetingArchiveRepository';
import { MemberSettingsTab } from '@/components/member/MemberSettingsTab';
import { UserProfileModal, generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { useAuthStore } from '@/lib/store/useAuthStore';
import Logo from '@/components/Logo';
import { CheckCircle2, Bell, Shield } from 'lucide-react';
import { ThemeToggle } from '@/components/layout/theme-toggle';

import { authApi, invitationApi, organizationApi } from '@/lib/api';

function MemberWorkspaceInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { logout, user, activeOrganization, updateUser } = useAuthStore();

  const rawTabParam = searchParams.get('tab');
  const rawViewParam = searchParams.get('view');
  const resolvedTabParam: MemberSectionKey | null =
    rawTabParam === 'timeline'
      ? 'jira'
      : rawTabParam === 'calendar'
        ? 'meetings'
        : rawTabParam && MEMBER_NAV_SECTIONS.some((s) => s.id === rawTabParam)
          ? (rawTabParam as MemberSectionKey)
          : null;
  const meetingsInitialView: 'list' | 'calendar' =
    rawTabParam === 'calendar' || rawViewParam === 'calendar' ? 'calendar' : 'list';
  const initialTab: MemberSectionKey = resolvedTabParam || 'meetings';

  // Navigation State
  const [activeSection, setActiveSection] = useState<MemberSectionKey>(initialTab);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  // Sync tab with URL if param changes (adjust state during render, no effect)
  const [prevResolvedTab, setPrevResolvedTab] = useState(resolvedTabParam);
  if (resolvedTabParam !== prevResolvedTab) {
    setPrevResolvedTab(resolvedTabParam);
    if (resolvedTabParam) {
      setActiveSection(resolvedTabParam);
    }
  }

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  }, []);

  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const isUnjoined = !activeOrganization || user?.role === 'GUEST' || user?.role === 'CANDIDATE';

  const handleAcceptInvite = async (codeToUse?: string) => {
    const code = (codeToUse || inviteCodeInput).trim();
    if (!code) return;
    setAcceptingInvite(true);
    setInviteError(null);
    try {
      await invitationApi.accept(code);
      showToast('Chúc mừng! Bạn đã gia nhập tổ chức thành công.');
      const freshUser = await authApi.me();
      const orgs = await organizationApi.list();
      if (orgs.length > 0) {
        useAuthStore
          .getState()
          .setAuth(freshUser, useAuthStore.getState().token || '', orgs, orgs[0]);
      } else {
        updateUser(freshUser);
      }
      setInviteCodeInput('');
    } catch (err: unknown) {
      setInviteError(
        err instanceof Error ? err.message : 'Mã lời mời không hợp lệ hoặc đã hết hạn.'
      );
    } finally {
      setAcceptingInvite(false);
    }
  };

  const handleLogout = () => {
    logout();
    router.push('/login');
  };

  // Ensure member session has up-to-date department_id and department_name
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

  const handleSelectSection = (section: MemberSectionKey) => {
    setActiveSection(section);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col font-sans transition-colors selection:bg-primary selection:text-primary-foreground antialiased">
      {/* ── 1. Floating Navigation Dock ── */}
      <MemberCurlyBracketSidebar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        onOpenProfile={() => setIsProfileModalOpen(true)}
        onLogout={handleLogout}
      />

      {/* ── 2. Minimalist Top Header ── */}
      <header className="sticky top-0 z-30 w-full bg-card/90 backdrop-blur-md border-b border-border">
        <div className="axiom-shell-fluid h-12 flex items-center justify-between gap-3">
          {/* Left: Clean Brand Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/member" className="flex items-center gap-2 shrink-0">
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
              title={user?.full_name || 'Người dùng'}
            >
              <img
                src={user?.avatar_url || generateInitialsAvatar(user?.full_name || 'Người dùng')}
                alt={user?.full_name || 'Người dùng'}
                className="w-7 h-7 rounded-lg object-cover border border-border shrink-0"
              />
              <div className="hidden sm:block text-left max-w-[140px]">
                <div className="text-xs font-semibold text-foreground leading-tight truncate">
                  {user?.full_name || 'Người dùng'}
                </div>
                <div className="text-[10px] font-mono text-muted-foreground leading-tight">
                  {activeOrganization ? 'MEMBER' : 'GUEST'}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Tier 2: Prominent Pill Navigation Tabs */}
        {!isUnjoined && (
          <div className="axiom-shell-fluid border-t border-border/60 py-1">
            <nav
              className="flex items-center gap-1.5 overflow-x-auto scrollbar-none"
              aria-label="Member Navigation Tabs"
            >
              {MEMBER_NAV_SECTIONS.map((sec) => {
                const isSelected = activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => handleSelectSection(sec.id)}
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
        )}
      </header>

      {/* ── 3. Content Stage ── */}
      <main id="main-content" className="flex-1 axiom-shell-fluid py-4 sm:py-5">
        {/* Tab View Container - 100% Full Width, EXACTLY 1 SIDEBAR */}
        {isUnjoined ? (
          <div className="max-w-3xl mx-auto py-8">
            <div className="rounded-3xl bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-amber-900/50 p-6 sm:p-8 shadow-sm">
              <div className="flex items-start gap-4 mb-6">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-600 dark:text-amber-400 text-2xl shrink-0">
                  🌐
                </div>
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[11px] font-bold mb-1.5">
                    Trạng thái: Chưa gia nhập tổ chức
                  </div>
                  <h2 className="text-xl font-black text-slate-900 dark:text-white">
                    Chào mừng {user?.full_name || 'bạn'}!
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    Tài khoản của bạn đã được đăng ký thành công trên hệ thống Axiom nhưng{' '}
                    <strong>chưa thuộc về bất kỳ doanh nghiệp hoặc phòng ban nào</strong>. Toàn bộ
                    các cuộc họp, dự án Jira và tài liệu nội bộ sẽ được mở khóa sau khi bạn gia nhập
                    tổ chức.
                  </p>
                </div>
              </div>

              {/* Pending Invitation Alert Card */}
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-base shrink-0">
                    📩
                  </div>
                  <div>
                    <div className="text-xs font-bold text-emerald-900 dark:text-emerald-100">
                      Bạn có 1 lời mời tham gia từ Axiom Enterprise!
                    </div>
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                      Bộ Phận Nhân Sự & Tuyển Dụng • Mã lời mời:{' '}
                      <span className="font-mono font-bold bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded border border-emerald-300">
                        AXM888
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleAcceptInvite('AXM888')}
                  disabled={acceptingInvite}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs hover:shadow transition-all shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {acceptingInvite ? 'Đang kích hoạt...' : 'Chấp nhận gia nhập ngay'}
                </button>
              </div>

              {inviteError && (
                <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {inviteError}
                </div>
              )}

              {/* Cổng Ứng Viên, Nộp CV & Tham Gia Họp CTA */}
              <div className="p-4 rounded-2xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center text-lg shrink-0">
                    💼
                  </div>
                  <div>
                    <div className="text-xs font-bold text-blue-950 dark:text-blue-100">
                      Cổng Tuyển Dụng, Nộp CV & Phòng Họp Trực Tuyến
                    </div>
                    <div className="text-[11px] text-blue-700 dark:text-blue-300">
                      Xem các vị trí đang tuyển của Axiom Enterprise, nộp CV, tạo phòng họp hoặc vào
                      họp qua link.
                    </div>
                  </div>
                </div>
                <Link
                  href="/candidate/discovery"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs hover:shadow transition-all shrink-0 text-center"
                >
                  Mở Cổng Ứng Viên & Nộp CV
                </Link>
              </div>

              {/* 2 Options Box */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Option 1: Nhập Invite Code thủ công */}
                <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white mb-1.5">
                      <span>🎟️</span>
                      <span>Nhập Mã Lời Mời Khác</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3 leading-relaxed">
                      Nếu Quản trị viên gửi cho bạn một mã thư mời hoặc token riêng, hãy nhập vào
                      đây để gia nhập.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={inviteCodeInput}
                      onChange={(e) => setInviteCodeInput(e.target.value)}
                      placeholder="Nhập mã lời mời (ví dụ: AXM888)..."
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleAcceptInvite()}
                      disabled={!inviteCodeInput.trim() || acceptingInvite}
                      className="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs transition-colors cursor-pointer shadow-xs"
                    >
                      {acceptingInvite ? 'Đang xử lý...' : 'Xác nhận mã'}
                    </button>
                  </div>
                </div>

                {/* Option 2: Khởi tạo Doanh Nghiệp Mới */}
                <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white mb-1.5">
                      <span>🏢</span>
                      <span>Tự Thành Lập Doanh Nghiệp Mới</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3 leading-relaxed">
                      Bạn muốn làm Chủ sở hữu (Owner)? Đăng ký một tổ chức mới của riêng bạn để quản
                      lý nhân sự, phòng họp và Jira riêng biệt.
                    </p>
                  </div>
                  <Link
                    href="/register"
                    className="w-full py-2 px-3 rounded-xl bg-slate-900 dark:bg-white hover:bg-black dark:hover:bg-slate-100 text-white dark:text-slate-950 font-semibold text-xs text-center block transition-colors shadow-xs"
                  >
                    Khởi tạo tổ chức mới
                  </Link>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 flex items-center gap-2">
                <Shield className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>
                  Chính sách phân quyền RBAC: Dữ liệu phòng họp và sprint nội bộ được mã hóa và chỉ
                  cấp quyền truy cập sau khi gia nhập thành công.
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="w-full transition-opacity duration-200">
            {activeSection === 'meetings' && (
              <MemberMeetingsTab onNotify={showToast} initialViewMode={meetingsInitialView} />
            )}
            {activeSection === 'jira' && (
              <MemberJiraWorkspaceTab
                onNotify={showToast}
                initialSubTab={rawTabParam === 'timeline' ? 'timeline' : undefined}
              />
            )}
            {activeSection === 'knowledge' && (
              <MeetingArchiveRepository
                userRole="MEMBER"
                departmentId={user?.department_id}
                departmentName={user?.department_name || undefined}
                onNotify={showToast}
              />
            )}
            {activeSection === 'settings' && <MemberSettingsTab onNotify={showToast} />}
          </div>
        )}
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

export default function MemberWorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <MemberWorkspaceInner />
    </Suspense>
  );
}
