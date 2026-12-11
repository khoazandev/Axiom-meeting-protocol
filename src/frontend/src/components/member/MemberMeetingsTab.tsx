'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Video,
  Plus,
  Link as LinkIcon,
  Calendar,
  Clock,
  CheckCircle2,
  Users,
  Sparkles,
  FileText,
  Search,
  ExternalLink,
  Trash2,
  Loader2,
  Play,
} from 'lucide-react';
import { meetingsApi, Meeting } from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { CreateMeetingModal } from '@/components/meetings/CreateMeetingModal';
import { MeetingDetailsModal } from '@/components/knowledge/MeetingDetailsModal';
import { MemberCalendarTab } from '@/components/member/MemberCalendarTab';
import { resolveMeetingState, getMeetingStateBadge, MeetingState } from '@/lib/meetingState';
import {
  TabPageHeader,
  TAB_ACTION_INPUT,
  TAB_ACTION_PRIMARY,
  TAB_ACTION_SECONDARY,
  TAB_SEGMENT_WRAP,
  TAB_SEGMENT_ITEM_ACTIVE,
  TAB_SEGMENT_ITEM_IDLE,
} from '@/components/ui/TabPageHeader';

interface MemberMeetingsTabProps {
  onNotify: (msg: string) => void;
  initialViewMode?: 'list' | 'calendar';
}

const isHighLevelMeeting = (m: Meeting): boolean => {
  if (!m.department_id) return true;
  const typeUpper = (m.meeting_type || '').toUpperCase();
  if (typeUpper === 'EXECUTIVE' || typeUpper === 'BOARD') return true;
  const titleLower = (m.title || '').toLowerCase();
  return (
    titleLower.includes('cấp cao') ||
    titleLower.includes('ban điều hành') ||
    titleLower.includes('hội nghị ban')
  );
};

export function MemberMeetingsTab({ onNotify, initialViewMode = 'list' }: MemberMeetingsTabProps) {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [startingEarlyId, setStartingEarlyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'LIVE' | 'UPCOMING' | 'ENDED'>('LIVE');
  const [searchFilter, setSearchFilter] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>(initialViewMode);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  const [prevInitialViewMode, setPrevInitialViewMode] = useState(initialViewMode);
  if (initialViewMode !== prevInitialViewMode) {
    setPrevInitialViewMode(initialViewMode);
    setViewMode(initialViewMode);
  }
  const [selectedMeetingForDetails, setSelectedMeetingForDetails] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const loadMeetings = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const data = await meetingsApi.list();
      const memberMeetings = (data || []).filter((m) => !isHighLevelMeeting(m));
      setMeetings(memberMeetings);
    } catch (err) {
      console.error('Failed to load meetings for member:', err);
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (!cancelled) await loadMeetings(true);
    };
    void run();
    const interval = setInterval(() => {
      void loadMeetings(false);
    }, 4000);
    const handleFocus = () => {
      void loadMeetings(false);
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadMeetings]);

  const handleDeleteMeeting = async (id: string, title: string) => {
    if (
      !window.confirm(
        `Bạn có chắc chắn muốn xóa cuộc họp "${title}" không? Hành động này không thể hoàn tác.`
      )
    ) {
      return;
    }
    setDeletingId(id);
    try {
      await meetingsApi.delete(id);
      setMeetings((prev) => prev.filter((m) => String(m.id) !== id));
      onNotify(`Đã xóa cuộc họp "${title}" thành công.`);
    } catch (err: unknown) {
      const apiErr = err as { status?: number; message?: string };
      if (apiErr?.status === 404) {
        setMeetings((prev) => prev.filter((m) => String(m.id) !== id));
        onNotify(`Cuộc họp "${title}" đã được xóa hoặc không còn tồn tại.`);
      } else {
        console.error('Failed to delete meeting:', err);
        onNotify(`Lỗi khi xóa: ${(err as { message?: string })?.message || 'Có lỗi xảy ra'}`);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleJoinByCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (joinCode.trim()) {
      router.push(`/meetings/${joinCode.trim()}`);
    }
  };

  const handleStartEarly = async (meetingId: string) => {
    setStartingEarlyId(meetingId);
    try {
      try {
        await meetingsApi.startEarly(meetingId);
      } catch {
        await meetingsApi.update(meetingId, { status: 'IN_PROGRESS' });
      }
      setMeetings((prev) =>
        prev.map((m) =>
          String(m.id) === meetingId
            ? { ...m, status: 'IN_PROGRESS', started_at: new Date().toISOString() }
            : m
        )
      );
      onNotify('Đã bắt đầu cuộc họp sớm và gửi thông báo triệu tập tới các thành viên!');
      router.push(`/meetings/${meetingId}`);
    } catch {
      router.push(`/meetings/${meetingId}`);
    } finally {
      setStartingEarlyId(null);
    }
  };

  const liveMeetingsCount = meetings.filter((m) => resolveMeetingState(m) === 'LIVE').length;
  const upcomingMeetingsCount = meetings.filter(
    (m) => resolveMeetingState(m) === 'UPCOMING'
  ).length;
  const endedMeetingsCount = meetings.filter((m) => resolveMeetingState(m) === 'ENDED').length;

  const STATE_ORDER: Record<MeetingState, number> = {
    LIVE: 1,
    UPCOMING: 2,
    ENDED: 3,
  };

  const filteredMeetings = meetings
    .filter((m) => m.title.toLowerCase().includes(searchFilter.toLowerCase()))
    .filter((m) => resolveMeetingState(m) === statusFilter)
    .sort((a, b) => {
      const orderA = STATE_ORDER[resolveMeetingState(a)] || 99;
      const orderB = STATE_ORDER[resolveMeetingState(b)] || 99;
      if (orderA !== orderB) return orderA - orderB;
      const timeA = new Date(a.scheduled_at || a.started_at || a.created_at || 0).getTime();
      const timeB = new Date(b.scheduled_at || b.started_at || b.created_at || 0).getTime();
      return timeB - timeA;
    });

  return (
    <div className="space-y-5">
      <TabPageHeader
        title="Cuộc họp"
        subtitle={`${liveMeetingsCount} đang họp · ${upcomingMeetingsCount} sắp tới · ${endedMeetingsCount} đã kết thúc`}
        actions={
          <>
            <div className={TAB_SEGMENT_WRAP}>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`w-24 truncate ${
                  viewMode === 'list' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                }`}
              >
                Danh sách
              </button>
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`w-24 truncate ${
                  viewMode === 'calendar' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                }`}
              >
                Lịch họp
              </button>
            </div>

            <form onSubmit={handleJoinByCode} className="flex items-center gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Nhập mã phòng..."
                className="h-9 px-3 text-xs font-mono rounded-xl border border-border bg-card text-foreground placeholder:text-muted-foreground w-36 focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary"
              />
              <button type="submit" disabled={!joinCode.trim()} className={TAB_ACTION_SECONDARY}>
                Vào phòng
              </button>
            </form>

            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className={TAB_ACTION_PRIMARY}
            >
              <Plus size={14} />
              <span>Tạo cuộc họp</span>
            </button>
          </>
        }
        bottomBar={
          viewMode === 'list' ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center overflow-x-auto scrollbar-none">
                <div className={TAB_SEGMENT_WRAP}>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('LIVE')}
                    className={`w-32 truncate tabular-nums ${
                      statusFilter === 'LIVE' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                    }`}
                  >
                    Đang họp ({liveMeetingsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('UPCOMING')}
                    className={`w-32 truncate tabular-nums ${
                      statusFilter === 'UPCOMING' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                    }`}
                  >
                    Sắp tới ({upcomingMeetingsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('ENDED')}
                    className={`w-32 truncate tabular-nums ${
                      statusFilter === 'ENDED' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                    }`}
                  >
                    Đã kết thúc ({endedMeetingsCount})
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
                />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Tìm cuộc họp..."
                  className={`${TAB_ACTION_INPUT} w-full sm:w-52`}
                />
              </div>
            </div>
          ) : undefined
        }
      />

      {viewMode === 'calendar' ? (
        <MemberCalendarTab
          onNotify={onNotify}
          embedded={true}
          externalMeetings={meetings}
          externalLoading={loading}
        />
      ) : (
        <div className="space-y-4">
          {filteredMeetings.length === 0 ? (
            <div className="p-12 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl space-y-2 bg-white/50 dark:bg-slate-900/30">
              <Video size={28} className="text-slate-400 mx-auto" />
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                {statusFilter === 'LIVE' && 'Không có cuộc họp nào đang diễn ra'}
                {statusFilter === 'UPCOMING' && 'Không có cuộc họp nào sắp tới'}
                {statusFilter === 'ENDED' && 'Chưa có cuộc họp nào kết thúc'}
              </h4>
              <p className="text-[11px] text-slate-400">
                Hãy tạo cuộc họp mới hoặc nhập mã phòng để bắt đầu.
              </p>
            </div>
          ) : (
            <div className="axiom-grid-cards">
              {filteredMeetings.map((mtg) => {
                const state = resolveMeetingState(mtg);
                const badge = getMeetingStateBadge(state);
                const isLive = state === 'LIVE';
                const isUpcoming = state === 'UPCOMING';
                const isEnded = state === 'ENDED';
                const canControl =
                  user &&
                  (user.id === mtg.created_by_id || user.role === 'OWNER' || user.role === 'ADMIN');
                const canDelete = isEnded
                  ? user?.role === 'OWNER' || user?.role === 'ADMIN'
                  : canControl;

                return (
                  <div
                    key={mtg.id}
                    onClick={() => {
                      if (isEnded) {
                        setSelectedMeetingForDetails({ id: String(mtg.id), title: mtg.title });
                      }
                    }}
                    className={`p-3 rounded-xl border transition-all flex flex-col justify-between gap-2 min-w-0 ${
                      isEnded
                        ? 'cursor-pointer hover:border-slate-400 dark:hover:border-slate-600'
                        : ''
                    } ${
                      isLive
                        ? 'bg-gradient-to-br from-white via-white to-emerald-50/20 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/20 border-emerald-300 dark:border-emerald-800/80 shadow-sm shadow-emerald-500/5'
                        : isUpcoming
                          ? 'bg-white dark:bg-slate-900 border-blue-200 dark:border-blue-900/60 hover:border-blue-300'
                          : 'bg-slate-50/80 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 opacity-95'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-1.5 mb-1.5">
                        <span className="text-[10px] font-mono font-bold text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded truncate">
                          {String(mtg.id).slice(0, 8)}
                        </span>

                        {/* Dynamic Badge */}
                        <span
                          className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${badge.color}`}
                        >
                          {badge.pulse && (
                            <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                          )}
                          <span>{badge.label}</span>
                        </span>
                      </div>

                      <h3
                        className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white mb-1.5 line-clamp-2 leading-snug"
                        title={mtg.title}
                      >
                        {mtg.title}
                      </h3>

                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mb-2 flex-wrap">
                        <span className="flex items-center gap-1 font-mono">
                          <Clock size={12} />
                          {isLive &&
                            (mtg.started_at
                              ? `Bắt đầu: ${new Date(mtg.started_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                              : 'Đang diễn ra')}
                          {isUpcoming &&
                            (mtg.scheduled_at
                              ? `Dự kiến: ${new Date(mtg.scheduled_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                              : 'Chưa bắt đầu')}
                          {isEnded &&
                            (mtg.ended_at
                              ? `Đã kết thúc: ${new Date(mtg.ended_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                              : 'Đã kết thúc')}
                        </span>
                        <span>•</span>
                        <span className="flex items-center gap-1">
                          <Users size={12} />
                          {mtg.department_name || 'Phòng nội bộ'}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                      {/* Action button by state */}
                      {isLive && (
                        <a
                          href={`/meetings/${mtg.id}`}
                          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-xs"
                        >
                          <Video size={13} />
                          <span>Tham Gia Ngay</span>
                        </a>
                      )}

                      {isUpcoming &&
                        (canControl ? (
                          <button
                            type="button"
                            disabled={startingEarlyId === String(mtg.id)}
                            onClick={() => handleStartEarly(String(mtg.id))}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-xs cursor-pointer active:scale-95 disabled:opacity-50"
                            title="Bắt đầu cuộc họp sớm và tự động gửi thông báo triệu tập tới thành viên"
                          >
                            <Play size={13} className="fill-current" />
                            <span>
                              {startingEarlyId === String(mtg.id)
                                ? 'Đang mở phòng...'
                                : 'Bắt đầu sớm'}
                            </span>
                          </button>
                        ) : (
                          <a
                            href={`/meetings/${mtg.id}`}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-colors shadow-2xs"
                          >
                            <Clock size={13} />
                            <span>Vào Phòng Chờ</span>
                          </a>
                        ))}

                      {isEnded && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedMeetingForDetails({ id: String(mtg.id), title: mtg.title })
                          }
                          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors shadow-2xs cursor-pointer"
                          title="Xem lại Biên bản AI, nghị quyết và bản ghi âm lưu trữ"
                        >
                          <Sparkles size={13} className="text-amber-500" />
                          <span>Biên Bản AI & Kho Lưu Trữ</span>
                        </button>
                      )}

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedMeetingForDetails({ id: String(mtg.id), title: mtg.title })
                          }
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                          title="Xem chi tiết biên bản / tài liệu"
                        >
                          <FileText size={14} />
                        </button>

                        {canDelete && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteMeeting(String(mtg.id), mtg.title);
                            }}
                            disabled={deletingId === String(mtg.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                            title="Xóa cuộc họp này"
                          >
                            {deletingId === String(mtg.id) ? (
                              <Loader2 size={13} className="animate-spin text-rose-500" />
                            ) : (
                              <Trash2 size={13} />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {selectedMeetingForDetails && (
        <MeetingDetailsModal
          meetingId={selectedMeetingForDetails.id}
          meetingTitle={selectedMeetingForDetails.title}
          onClose={() => setSelectedMeetingForDetails(null)}
        />
      )}

      {/* Modal Tạo Cuộc Họp Mới có Agenda Import */}
      <CreateMeetingModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreated={(meetingId) => {
          onNotify('Đã tạo cuộc họp và nạp Agenda thành công!');
          router.push(`/meetings/${meetingId}`);
        }}
      />
    </div>
  );
}
