'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Calendar as CalendarIcon,
  Clock,
  Video,
  Users,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  CheckCircle2,
  Play,
  Loader2,
  Grid,
  List,
} from 'lucide-react';
import { meetingsApi, meetingApi, Meeting } from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { resolveMeetingState, getMeetingStateBadge, MeetingState } from '@/lib/meetingState';

interface ManagerCalendarTabProps {
  onNotify: (msg: string) => void;
}

interface MonthCalendarCell {
  date: Date;
  keyStr: string; // YYYY-MM-DD
  dayNumber: number;
  dateFormatted: string; // DD/MM
  isCurrentMonth: boolean;
  isToday: boolean;
}

const MONTH_NAMES = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
];

const WEEKDAY_HEADERS = [
  { short: 'T2', full: 'Thứ Hai' },
  { short: 'T3', full: 'Thứ Ba' },
  { short: 'T4', full: 'Thứ Tư' },
  { short: 'T5', full: 'Thứ Năm' },
  { short: 'T6', full: 'Thứ Sáu' },
  { short: 'T7', full: 'Thứ Bảy' },
  { short: 'CN', full: 'Chủ Nhật' },
];

export function ManagerCalendarTab({ onNotify }: ManagerCalendarTabProps) {
  const router = useRouter();
  const { user } = useAuthStore();

  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Current viewed month (first day of month)
  const [currentMonthDate, setCurrentMonthDate] = useState<Date>(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });

  // Selected Meeting Modal State
  const [selectedMeeting, setSelectedMeeting] = useState<Meeting | null>(null);
  const [isAgendaExpanded, setIsAgendaExpanded] = useState(false);

  const year = currentMonthDate.getFullYear();
  const month = currentMonthDate.getMonth();

  // Fetch real meetings and keep synced
  useEffect(() => {
    loadCalendarMeetings(true);
    const interval = setInterval(() => {
      loadCalendarMeetings(false);
    }, 5000);
    const onFocus = () => loadCalendarMeetings(false);
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [user?.department_id]);

  const loadCalendarMeetings = async (showLoadingSpinner: boolean = false) => {
    if (showLoadingSpinner) {
      setIsLoading(true);
    }
    try {
      const data = await meetingApi.listWithFilters();
      if (data && Array.isArray(data)) {
        setMeetings(data);
      } else {
        const fallback = await meetingsApi.list(0, 100);
        setMeetings(fallback);
      }
    } catch (err) {
      console.error('Failed to load meetings for monthly schedule:', err);
    } finally {
      if (showLoadingSpinner) {
        setIsLoading(false);
      }
    }
  };

  // Month Navigation Handlers
  const goToPrevMonth = () => {
    setCurrentMonthDate((prev) => {
      const d = new Date(prev);
      d.setMonth(d.getMonth() - 1);
      return d;
    });
  };

  const goToNextMonth = () => {
    setCurrentMonthDate((prev) => {
      const d = new Date(prev);
      d.setMonth(d.getMonth() + 1);
      return d;
    });
  };

  const goToCurrentMonth = () => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    setCurrentMonthDate(d);
  };

  // Generate 42 cells (6 weeks x 7 days Monday -> Sunday) for Monthly Schedule View
  const monthCells: MonthCalendarCell[] = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const firstDayOfMonth = new Date(year, month, 1);
    // Convert Sunday (0) -> 6, Monday (1) -> 0, ... Saturday (6) -> 5
    const mondayBasedIndex = (firstDayOfMonth.getDay() + 6) % 7;

    const gridStart = new Date(firstDayOfMonth);
    gridStart.setDate(firstDayOfMonth.getDate() - mondayBasedIndex);

    const cells: MonthCalendarCell[] = [];
    const cur = new Date(gridStart);

    for (let i = 0; i < 42; i++) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, '0');
      const d = String(cur.getDate()).padStart(2, '0');
      const keyStr = `${y}-${m}-${d}`;
      const isCurrentMonth = cur.getMonth() === month;
      const isToday =
        cur.getDate() === today.getDate() &&
        cur.getMonth() === today.getMonth() &&
        cur.getFullYear() === today.getFullYear();

      cells.push({
        date: new Date(cur),
        keyStr,
        dayNumber: cur.getDate(),
        dateFormatted: `${d}/${m}`,
        isCurrentMonth,
        isToday,
      });

      cur.setDate(cur.getDate() + 1);
    }

    return cells;
  }, [year, month]);

  // Group meetings by YYYY-MM-DD key
  const meetingsByDateKey = useMemo(() => {
    const map: Record<string, Meeting[]> = {};
    monthCells.forEach((cell) => {
      map[cell.keyStr] = [];
    });

    meetings.forEach((m) => {
      const rawDate = m.scheduled_at || m.started_at || m.created_at;
      if (!rawDate) return;
      const d = new Date(rawDate);
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const keyStr = `${y}-${mo}-${day}`;

      if (!map[keyStr]) {
        map[keyStr] = [];
      }
      map[keyStr].push(m);
    });

    return map;
  }, [meetings, monthCells]);

  // Handle Download Agenda
  const handleDownloadAgenda = (mtg: Meeting) => {
    const content =
      mtg.agenda ||
      mtg.description ||
      `# Agenda: ${mtg.title}\nChủ trì: ${mtg.host_name || 'Trưởng Phòng'}\nThời gian: ${mtg.scheduled_at || 'Theo yêu cầu'}\n\nNội dung: Thảo luận tiến độ và phân chia công việc.`;

    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const sanitizedTitle = (mtg.title || 'Agenda').replace(/[^a-zA-Z0-9_-]/g, '_');
    link.download = `${sanitizedTitle}_Agenda.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    onNotify(`Đã tải xuống Agenda cuộc họp: "${mtg.title}"`);
  };

  const STATE_ORDER: Record<MeetingState, number> = {
    LIVE: 1,
    UPCOMING: 2,
    ENDED: 3,
  };

  const sortedMeetings = useMemo(() => {
    return [...meetings].sort((a, b) => {
      const orderA = STATE_ORDER[resolveMeetingState(a)] || 99;
      const orderB = STATE_ORDER[resolveMeetingState(b)] || 99;
      if (orderA !== orderB) return orderA - orderB;
      const timeA = new Date(a.scheduled_at || a.started_at || a.created_at || 0).getTime();
      const timeB = new Date(b.scheduled_at || b.started_at || b.created_at || 0).getTime();
      return timeB - timeA;
    });
  }, [meetings]);

  const renderMeetingStateBadge = (mtg: Meeting, isCompact = false) => {
    const state = resolveMeetingState(mtg);
    if (isCompact) {
      if (state === 'LIVE') {
        return (
          <span className="px-1.5 py-0.5 rounded text-[9px] font-black tracking-wider bg-emerald-500 text-white uppercase shrink-0 flex items-center gap-1">
            <span className="w-1 h-1 rounded-full bg-white animate-ping" />
            <span>LIVE</span>
          </span>
        );
      }
      if (state === 'UPCOMING') {
        return (
          <span className="px-1.5 py-0.5 rounded text-[8.5px] font-bold tracking-wider bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/80 shrink-0">
            SẮP TỚI
          </span>
        );
      }
      return (
        <span className="px-1.5 py-0.5 rounded text-[8.5px] font-semibold tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200/80 dark:border-slate-700/80 shrink-0">
          XONG
        </span>
      );
    }
    const badge = getMeetingStateBadge(state);
    return (
      <span
        className={`px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 shrink-0 ${badge.color}`}
      >
        {state === 'LIVE' && <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />}
        {state === 'UPCOMING' && <Clock size={10} />}
        {state === 'ENDED' && <CheckCircle2 size={10} />}
        <span>{badge.label}</span>
      </span>
    );
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* ── Top Header Bar (Monthly Schedule) ── */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
              Lịch Trình Họp Phòng Ban Theo Tháng (Monthly Schedule)
            </h2>
            <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
              {MONTH_NAMES[month]} / {year}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Tổng quan lịch trình họp toàn bộ các tuần trong tháng. Nhấp vào phiên họp trên từng ô
            ngày để xem Agenda hoặc tham gia phòng họp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Dual View Mode Switcher */}
          <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-700 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Grid size={14} />
              <span>Lịch Tháng</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <List size={14} />
              <span>Danh Sách</span>
            </button>
          </div>

          {/* Month & Year Navigator Controls */}
          {viewMode === 'grid' && (
            <div className="flex items-center gap-2">
              {/* Direct Month Select (Fixed Width) */}
              <div className="shrink-0 w-28">
                <select
                  value={String(month)}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    setCurrentMonthDate((prev) => {
                      const d = new Date(prev);
                      d.setMonth(m);
                      return d;
                    });
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-bold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200"
                >
                  {MONTH_NAMES.map((name, idx) => (
                    <option key={idx} value={String(idx)}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Direct Year Select (Fixed Width) */}
              <div className="shrink-0 w-24">
                <select
                  value={String(year)}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    setCurrentMonthDate((prev) => {
                      const d = new Date(prev);
                      d.setFullYear(y);
                      return d;
                    });
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-bold font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200"
                >
                  <option value="2025">2025</option>
                  <option value="2026">2026</option>
                  <option value="2027">2027</option>
                </select>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={goToPrevMonth}
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  title="Tháng trước"
                >
                  <ChevronLeft size={16} />
                </button>

                <button
                  type="button"
                  onClick={goToCurrentMonth}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                >
                  Tháng Này
                </button>

                <button
                  type="button"
                  onClick={goToNextMonth}
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  title="Tháng sau"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="p-16 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500">Đang đồng bộ lịch họp tháng...</p>
        </div>
      ) : viewMode === 'grid' ? (
        /* ── DẠNG 1: LƯỚI LỊCH THÁNG (42 Ô: 6 TUẦN x 7 NGÀY) ── */
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          {/* 7 Weekday Header Row */}
          <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70">
            {WEEKDAY_HEADERS.map((wd) => (
              <div
                key={wd.short}
                className="py-2.5 px-3 text-center border-r border-slate-200/70 dark:border-slate-800 last:border-r-0"
              >
                <span className="text-xs font-black text-slate-700 dark:text-slate-200 hidden sm:inline">
                  {wd.full}
                </span>
                <span className="text-xs font-black text-slate-700 dark:text-slate-200 sm:hidden">
                  {wd.short}
                </span>
              </div>
            ))}
          </div>

          {/* 42 Month Day Cells */}
          <div className="grid grid-cols-7 divide-x divide-y divide-slate-200/70 dark:divide-slate-800">
            {monthCells.map((cell) => {
              const dayMeetings = meetingsByDateKey[cell.keyStr] || [];

              return (
                <div
                  key={cell.keyStr}
                  className={`min-h-[128px] p-2 flex flex-col min-w-0 transition-colors ${
                    cell.isToday
                      ? 'bg-blue-50/40 dark:bg-blue-950/25 ring-1 ring-inset ring-blue-400/60'
                      : cell.isCurrentMonth
                        ? 'bg-white dark:bg-slate-900'
                        : 'bg-slate-50/60 dark:bg-slate-950/50 opacity-60'
                  }`}
                >
                  {/* Cell Header: Day Number */}
                  <div className="flex items-center justify-between mb-1.5">
                    <span
                      className={`text-xs font-mono font-black px-1.5 py-0.5 rounded-md ${
                        cell.isToday
                          ? 'bg-blue-600 text-white'
                          : cell.isCurrentMonth
                            ? 'text-slate-800 dark:text-slate-200'
                            : 'text-slate-400 dark:text-slate-600'
                      }`}
                    >
                      {cell.dayNumber === 1 ? cell.dateFormatted : cell.dayNumber}
                    </span>

                    {cell.isToday && (
                      <span className="text-[9px] font-extrabold text-blue-600 dark:text-blue-400 uppercase hidden xl:inline">
                        Hôm nay
                      </span>
                    )}
                  </div>

                  {/* Meetings inside this Day Cell */}
                  <div className="space-y-1.5 flex-1 overflow-y-auto max-h-28 pr-0.5 scrollbar-thin">
                    {dayMeetings.map((mtg) => {
                      const state = resolveMeetingState(mtg);
                      const isLive = state === 'LIVE';
                      const timeStr = mtg.scheduled_at
                        ? new Date(mtg.scheduled_at).toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '09:00';

                      return (
                        <div
                          key={mtg.id}
                          onClick={() => {
                            setSelectedMeeting(mtg);
                            setIsAgendaExpanded(false);
                          }}
                          title={`${timeStr} - ${mtg.title}`}
                          className={`p-1.5 rounded-lg border text-left cursor-pointer transition-all ${
                            isLive
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 hover:shadow-xs'
                              : 'bg-slate-50/90 dark:bg-slate-800/70 border-slate-200/80 dark:border-slate-700/80 hover:border-blue-400 dark:hover:border-blue-500'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9.5px] font-mono font-bold text-blue-600 dark:text-blue-400 shrink-0">
                              {timeStr}
                            </span>
                            {renderMeetingStateBadge(mtg, true)}
                          </div>
                          <div className="text-[11px] font-bold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                            {mtg.title}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* ── DẠNG 2: DANH SÁCH CÁC CUỘC HỌP ── */
        <div className="space-y-3.5">
          {sortedMeetings.length === 0 ? (
            <div className="p-16 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
              <CalendarIcon className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-700 dark:text-slate-300">
                Không có cuộc họp nào
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Chưa có phiên họp nào được lên lịch trong phòng ban.
              </p>
            </div>
          ) : (
            sortedMeetings.map((mtg) => {
              const state = resolveMeetingState(mtg);
              const badge = getMeetingStateBadge(state);
              const isLive = state === 'LIVE';
              const isEnded = state === 'ENDED';
              const scheduledDate = mtg.scheduled_at ? new Date(mtg.scheduled_at) : null;
              const dateFormatted = scheduledDate
                ? scheduledDate.toLocaleDateString('vi-VN', {
                    weekday: 'short',
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                  })
                : 'Thời gian linh hoạt';
              const timeFormatted = scheduledDate
                ? scheduledDate.toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'Bắt đầu trực tiếp';

              return (
                <div
                  key={mtg.id}
                  className={`p-4 sm:p-5 rounded-2xl border transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-900 ${
                    isLive
                      ? 'border-emerald-300 dark:border-emerald-800/80 shadow-md shadow-emerald-500/5'
                      : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 shadow-2xs'
                  }`}
                >
                  <div className="flex items-center gap-3 sm:min-w-[200px]">
                    <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-100 dark:border-blue-900/50 flex flex-col items-center justify-center shrink-0">
                      <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 uppercase leading-none">
                        {scheduledDate ? `T${scheduledDate.getMonth() + 1}` : 'HỌP'}
                      </span>
                      <span className="text-base font-black text-slate-900 dark:text-white leading-tight">
                        {scheduledDate ? scheduledDate.getDate() : '--'}
                      </span>
                    </div>

                    <div>
                      <div className="text-xs font-black text-slate-900 dark:text-white">
                        {dateFormatted}
                      </div>
                      <div className="text-[11.5px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                        <Clock size={11} className="text-blue-500" />
                        <span>{timeFormatted}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex-1 space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 ${badge.color}`}
                      >
                        {isLive && (
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                        )}
                        {state === 'UPCOMING' && <Clock size={10} />}
                        {isEnded && <CheckCircle2 size={10} />}
                        <span>{badge.label}</span>
                      </span>

                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        <Users size={11} />
                        <span>{mtg.participant_count || 1} tham dự</span>
                      </span>
                    </div>

                    <h3
                      onClick={() => setSelectedMeeting(mtg)}
                      className="text-sm font-black text-slate-900 dark:text-white hover:text-blue-600 transition-colors cursor-pointer truncate"
                      title={mtg.title}
                    >
                      {mtg.title}
                    </h3>

                    <p
                      onClick={() => setSelectedMeeting(mtg)}
                      className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 cursor-pointer"
                    >
                      {mtg.agenda || mtg.description || 'Chưa có tóm tắt nghị quyết...'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => handleDownloadAgenda(mtg)}
                      className="flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    >
                      <Download size={13} />
                      <span className="hidden sm:inline">Tải Agenda</span>
                    </button>

                    {isEnded ? (
                      <button
                        type="button"
                        onClick={() => setSelectedMeeting(mtg)}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-all cursor-pointer shrink-0"
                      >
                        <FileText size={13} />
                        <span>Xem Biên Bản AI</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          if (state === 'UPCOMING') {
                            try {
                              await meetingsApi.startEarly(mtg.id);
                            } catch {}
                          }
                          router.push(`/meetings/${mtg.id}`);
                        }}
                        className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white transition-all shadow-xs cursor-pointer shrink-0 ${
                          isLive
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-blue-600 hover:bg-blue-700'
                        }`}
                      >
                        {isLive ? <Video size={13} /> : <Play size={13} />}
                        <span>{isLive ? 'Vào Họp Trực Tiếp' : 'Vào Phòng'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ── MODAL CHI TIẾT CUỘC HỌP & AGENDA ── */}
      {selectedMeeting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-xl p-6 shadow-2xl space-y-5 my-8">
            <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  {renderMeetingStateBadge(selectedMeeting)}
                  <span className="text-xs font-mono text-slate-400">
                    Mã phòng: {selectedMeeting.id.slice(0, 8).toUpperCase()}
                  </span>
                </div>
                <h3 className="text-base font-black text-slate-900 dark:text-white leading-snug">
                  {selectedMeeting.title}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedMeeting(null)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold mb-1">
                  Chủ Trì:
                </span>
                <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
                  <img
                    src={
                      selectedMeeting.host_avatar ||
                      generateInitialsAvatar(selectedMeeting.host_name || 'Host')
                    }
                    alt={selectedMeeting.host_name || 'Host'}
                    className="w-6 h-6 rounded-full object-cover"
                  />
                  <span>{selectedMeeting.host_name || 'Trưởng Bộ Phận'}</span>
                </div>
              </div>

              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold mb-1">
                  Thời Gian Bắt Đầu:
                </span>
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  {selectedMeeting.scheduled_at
                    ? new Date(selectedMeeting.scheduled_at).toLocaleString('vi-VN', {
                        dateStyle: 'full',
                        timeStyle: 'short',
                      })
                    : 'Bắt đầu tức thì'}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <FileText size={14} className="text-blue-600" />
                  <span>Chương Trình Nghị Sự (Agenda)</span>
                </h4>

                <button
                  type="button"
                  onClick={() => handleDownloadAgenda(selectedMeeting)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  <Download size={13} />
                  <span>Tải Xuống Agenda</span>
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 font-mono leading-relaxed whitespace-pre-wrap">
                {selectedMeeting.agenda || selectedMeeting.description ? (
                  <>
                    {(selectedMeeting.agenda || selectedMeeting.description || '').length > 250 &&
                    !isAgendaExpanded
                      ? `${(selectedMeeting.agenda || selectedMeeting.description || '').slice(0, 250)}...`
                      : selectedMeeting.agenda || selectedMeeting.description}

                    {(selectedMeeting.agenda || selectedMeeting.description || '').length > 250 && (
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={() => setIsAgendaExpanded(!isAgendaExpanded)}
                          className="text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer"
                        >
                          {isAgendaExpanded ? 'Thu gọn' : 'Xem toàn bộ...'}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <span className="italic text-slate-400">
                    Chưa có nội dung Agenda chi tiết cho cuộc họp này.
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedMeeting(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Đóng
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedMeeting(null);
                  router.push(`/meetings/${selectedMeeting.id}`);
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-xs cursor-pointer active:scale-95"
              >
                <Video size={14} />
                <span>Vào Phòng Họp</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
