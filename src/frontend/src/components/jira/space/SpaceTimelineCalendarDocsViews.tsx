'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  ChevronLeft,
  ChevronRight,
  GripHorizontal,
  GripVertical,
  Link2,
  Plus,
  FileText,
  Save,
  Trash2,
  Eye,
  Edit3,
  Video,
  ExternalLink,
  AlertTriangle,
  Inbox,
  Calendar as CalendarIcon,
  RefreshCw,
  X,
  Sparkles,
  Loader2,
  Clock,
  RotateCcw,
} from 'lucide-react';
import Link from 'next/link';
import {
  Issue,
  JiraProject,
  Meeting,
  OrgMemberDetail,
  SpaceCapacityResponse,
  SpaceDoc,
  TranscriptResponse,
  UnscheduledItem,
  jiraApi,
  meetingsApi,
} from '@/lib/api';
import { TopSyncedScrollContainer } from '@/components/ui/TopSyncedScrollContainer';
import { getErrorMessage } from '@/lib/errors';
import {
  CanonicalPriorityKey,
  CanonicalStatusKey,
  CanonicalWorkItemType,
  SPACE_STATUS_COLUMNS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_TYPES,
  addLocalDays,
  diffLocalDays,
  evaluateAssigneeOptionsForTask,
  getRequiredParentWorkType,
  getStatusMeta,
  getTypeMeta,
  parseLocalDay,
  toDateInputStr,
} from './spaceConstants';

// ── 1. SPACE TIMELINE VIEW (Work | Status | Assignee | Draggable Timeline) ──
interface SpaceTimelineViewProps {
  space: JiraProject;
  issues: Issue[];
  members: OrgMemberDetail[];
  capacity?: SpaceCapacityResponse | null;
  canEdit: boolean;
  canManageRoster?: boolean;
  onSelectIssue: (issue: Issue) => void;
  onIssueUpdated: (updated: Issue) => void;
  onBaselineReset?: (updatedSpace: JiraProject) => void;
  onCreateClick: () => void;
  onNotify: (msg: string) => void;
}

interface DragBarState {
  issueId: string;
  mode: 'move' | 'resize-left' | 'resize-right';
  startX: number;
  origStart: Date;
  origEnd: Date;
  currStartStr: string;
  currEndStr: string;
}

export function SpaceTimelineView({
  space,
  issues,
  members,
  capacity,
  canEdit,
  canManageRoster = false,
  onSelectIssue,
  onIssueUpdated,
  onBaselineReset,
  onCreateClick,
  onNotify,
}: SpaceTimelineViewProps) {
  const [windowDays, setWindowDays] = useState<number>(30);
  const [windowStart, setWindowStart] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - 10);
    return d;
  });
  const [dragState, setDragState] = useState<DragBarState | null>(null);
  const trackHeaderRef = useRef<HTMLDivElement>(null);
  const focusedSpaceIdRef = useRef<string | null>(null);

  const days = useMemo(() => {
    const todayStr = toDateInputStr(new Date());
    return Array.from({ length: windowDays }, (_, idx) => {
      const d = addLocalDays(windowStart, idx);
      const dateStr = toDateInputStr(d);
      return {
        date: d,
        dateStr,
        dayLabel: `${d.getDate()}/${d.getMonth() + 1}`,
        weekDay: d.toLocaleDateString('vi-VN', { weekday: 'short' }),
        isToday: dateStr === todayStr,
        isWeekend: d.getDay() === 0 || d.getDay() === 6,
      };
    });
  }, [windowStart, windowDays]);

  const issueDatesMap = useMemo(() => {
    const map = new Map<string, { startStr: string; endStr: string }>();
    for (const it of issues) {
      const rawStart = toDateInputStr(it.start_date || it.created_at) || toDateInputStr(new Date());
      const startObj = parseLocalDay(rawStart);
      let endObj = it.due_date
        ? parseLocalDay(toDateInputStr(it.due_date))
        : addLocalDays(startObj, 3);
      if (endObj.getTime() < startObj.getTime()) {
        endObj = startObj;
      }
      map.set(it.id, {
        startStr: toDateInputStr(startObj),
        endStr: toDateInputStr(endObj),
      });
    }
    return map;
  }, [issues]);

  // Auto-focus window onto project span when switching Space (especially historical completed projects)
  useEffect(() => {
    if (issues.length === 0) return;
    if (focusedSpaceIdRef.current === space.id) return;
    focusedSpaceIdRef.current = space.id;

    let minStartStr = '';
    let maxEndStr = '';
    for (const it of issues) {
      const d = issueDatesMap.get(it.id);
      if (!d) continue;
      if (!minStartStr || d.startStr < minStartStr) minStartStr = d.startStr;
      if (!maxEndStr || d.endStr > maxEndStr) maxEndStr = d.endStr;
    }
    if (!minStartStr || !maxEndStr) return;

    const todayStr = toDateInputStr(new Date());
    if (todayStr < minStartStr || todayStr > maxEndStr) {
      setWindowStart(parseLocalDay(minStartStr));
      setWindowDays(65);
    } else {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - 10);
      setWindowStart(d);
      setWindowDays(30);
    }
  }, [space.id, issues, issueDatesMap]);

  // Chronological 4-Tier Tree Ordering (EPIC -> STORY -> TASK -> BUG sorted by start_date)
  const orderedTimelineRows = useMemo(() => {
    const byId = new Map<string, Issue>();
    for (const it of issues) {
      byId.set(it.id, it);
    }
    const childrenMap = new Map<string, Issue[]>();
    const roots: Issue[] = [];
    for (const it of issues) {
      if (it.parent_id && byId.has(it.parent_id) && it.parent_id !== it.id) {
        const list = childrenMap.get(it.parent_id) || [];
        list.push(it);
        childrenMap.set(it.parent_id, list);
      } else {
        roots.push(it);
      }
    }

    const typeRank = (it: Issue) => {
      const wt = (it.work_type || it.type || 'TASK').toUpperCase();
      if (wt === 'EPIC') return 0;
      if (wt === 'STORY') return 1;
      if (wt === 'TASK') return 2;
      return 3;
    };

    const cmpChrono = (a: Issue, b: Issue) => {
      const da = issueDatesMap.get(a.id);
      const db = issueDatesMap.get(b.id);
      const sa = da?.startStr || '';
      const sb = db?.startStr || '';
      if (sa !== sb) return sa < sb ? -1 : 1;
      const ra = typeRank(a);
      const rb = typeRank(b);
      if (ra !== rb) return ra - rb;
      const ea = da?.endStr || '';
      const eb = db?.endStr || '';
      if (ea !== eb) return ea < eb ? -1 : 1;
      return a.key.localeCompare(b.key);
    };

    roots.sort(cmpChrono);
    const out: { item: Issue; depth: number }[] = [];
    const visited = new Set<string>();

    const walk = (node: Issue, depth: number) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      out.push({ item: node, depth });
      const kids = childrenMap.get(node.id);
      if (kids && kids.length > 0) {
        kids.sort(cmpChrono);
        for (const k of kids) {
          walk(k, Math.min(depth + 1, 3));
        }
      }
    };

    for (const r of roots) {
      walk(r, 0);
    }
    for (const it of issues) {
      if (!visited.has(it.id)) {
        out.push({ item: it, depth: 0 });
      }
    }
    return out;
  }, [issues, issueDatesMap]);

  // Pointer drag listener for shifting/resizing task bars horizontally
  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (ev: PointerEvent) => {
      const trackWidth = trackHeaderRef.current?.getBoundingClientRect().width || 900;
      const dayWidthPx = Math.max(trackWidth / windowDays, 24);
      const deltaDays = Math.round((ev.clientX - dragState.startX) / dayWidthPx);

      let nextStart = dragState.origStart;
      let nextEnd = dragState.origEnd;

      if (dragState.mode === 'move') {
        nextStart = addLocalDays(dragState.origStart, deltaDays);
        nextEnd = addLocalDays(dragState.origEnd, deltaDays);
      } else if (dragState.mode === 'resize-left') {
        const candidate = addLocalDays(dragState.origStart, deltaDays);
        nextStart =
          candidate.getTime() <= dragState.origEnd.getTime() ? candidate : dragState.origEnd;
      } else {
        const candidate = addLocalDays(dragState.origEnd, deltaDays);
        nextEnd =
          candidate.getTime() >= dragState.origStart.getTime() ? candidate : dragState.origStart;
      }

      setDragState((prev) =>
        prev
          ? {
              ...prev,
              currStartStr: toDateInputStr(nextStart),
              currEndStr: toDateInputStr(nextEnd),
            }
          : null
      );
    };

    const handlePointerUp = async () => {
      const finished = dragState;
      setDragState(null);
      if (!finished) return;

      const origStartStr = toDateInputStr(finished.origStart);
      const origEndStr = toDateInputStr(finished.origEnd);
      if (finished.currStartStr === origStartStr && finished.currEndStr === origEndStr) return;

      try {
        const saved = await jiraApi.updateIssue(finished.issueId, {
          start_date: new Date(`${finished.currStartStr}T08:00:00Z`).toISOString(),
          due_date: new Date(`${finished.currEndStr}T17:30:00Z`).toISOString(),
        });
        onIssueUpdated(saved);
        onNotify(
          `Đã cập nhật lịch trình ${saved.key}: ${finished.currStartStr} → ${finished.currEndStr}`
        );
      } catch (err) {
        onNotify(getErrorMessage(err, 'Không thể lưu lịch trình mới.'));
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragState, windowDays, onIssueUpdated, onNotify]);

  const beginDrag = (
    e: React.PointerEvent,
    issue: Issue,
    mode: 'move' | 'resize-left' | 'resize-right'
  ) => {
    if (!canEdit) return;
    e.stopPropagation();
    e.preventDefault();
    const dates = issueDatesMap.get(issue.id);
    if (!dates) return;
    setDragState({
      issueId: issue.id,
      mode,
      startX: e.clientX,
      origStart: parseLocalDay(dates.startStr),
      origEnd: parseLocalDay(dates.endStr),
      currStartStr: dates.startStr,
      currEndStr: dates.endStr,
    });
  };

  const handleQuickPatch = async (issue: Issue, patch: Partial<Issue>) => {
    if (!canEdit) return;
    try {
      const saved = await jiraApi.updateIssue(issue.id, patch);
      onIssueUpdated(saved);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật nhanh trên Timeline.'));
    }
  };

  const [resettingBaseline, setResettingBaseline] = useState(false);

  // Live Project Timeline Span & Delta against Initial Baseline (updates 0ms while dragging!)
  const liveTimelineComparison = useMemo(() => {
    if (issues.length === 0) return null;
    let minStartStr = '';
    let maxEndStr = '';
    for (const it of issues) {
      const base = issueDatesMap.get(it.id);
      if (!base) continue;
      const effS = dragState?.issueId === it.id ? dragState.currStartStr : base.startStr;
      const effE = dragState?.issueId === it.id ? dragState.currEndStr : base.endStr;
      if (!minStartStr || effS < minStartStr) minStartStr = effS;
      if (!maxEndStr || effE > maxEndStr) maxEndStr = effE;
    }
    if (!minStartStr || !maxEndStr) return null;

    const baseStartStr =
      toDateInputStr(space.baseline_start_date) || capacity?.baseline_start_date || minStartStr;
    const baseEndStr =
      toDateInputStr(space.baseline_end_date) || capacity?.baseline_end_date || maxEndStr;

    const baselineDays = Math.max(
      1,
      diffLocalDays(parseLocalDay(baseStartStr), parseLocalDay(baseEndStr)) + 1
    );
    const currentDays = Math.max(
      1,
      diffLocalDays(parseLocalDay(minStartStr), parseLocalDay(maxEndStr)) + 1
    );
    const deltaDays = currentDays - baselineDays;
    const endSlipDays = diffLocalDays(parseLocalDay(baseEndStr), parseLocalDay(maxEndStr));

    return {
      baseStartStr,
      baseEndStr,
      baselineDays,
      minStartStr,
      maxEndStr,
      currentDays,
      deltaDays,
      endSlipDays,
    };
  }, [
    issues,
    issueDatesMap,
    dragState,
    space.baseline_start_date,
    space.baseline_end_date,
    capacity?.baseline_start_date,
    capacity?.baseline_end_date,
  ]);

  const handleResetBaseline = async () => {
    setResettingBaseline(true);
    try {
      const updatedSpace = await jiraApi.resetProjectBaseline(space.id);
      onBaselineReset?.(updatedSpace);
      onNotify('Đã chốt lại mốc Timeline ban đầu mới cho dự án.');
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể chốt lại mốc Timeline gốc.'));
    } finally {
      setResettingBaseline(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* ── PROJECT BASELINE vs. ADJUSTED TIMELINE DELTA BANNER (LIVE DURING DRAG) ── */}
      {liveTimelineComparison && (
        <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700">
              <span className="text-slate-400 font-semibold mr-1.5">Timeline ban đầu:</span>
              <strong className="font-mono text-slate-800 dark:text-slate-100">
                {liveTimelineComparison.baseStartStr} → {liveTimelineComparison.baseEndStr}
              </strong>
              <span className="ml-1.5 font-mono font-black text-slate-600 dark:text-slate-300">
                ({liveTimelineComparison.baselineDays} ngày)
              </span>
            </div>

            <div className="px-3 py-1.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800">
              <span className="text-blue-600 dark:text-blue-400 font-semibold mr-1.5">
                {dragState ? 'Đang kéo điều chỉnh:' : 'Timeline hiện tại:'}
              </span>
              <strong className="font-mono text-slate-900 dark:text-white">
                {liveTimelineComparison.minStartStr} → {liveTimelineComparison.maxEndStr}
              </strong>
              <span className="ml-1.5 font-mono font-black text-blue-700 dark:text-blue-300">
                ({liveTimelineComparison.currentDays} ngày)
              </span>
            </div>

            {/* Prominent Delta Indicator */}
            <span
              className={`px-3 py-1.5 rounded-xl border font-mono font-black inline-flex items-center gap-1.5 ${
                liveTimelineComparison.deltaDays > 0
                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                  : liveTimelineComparison.deltaDays < 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Clock size={13} />
              <span>
                {liveTimelineComparison.deltaDays > 0
                  ? `Dài thêm +${liveTimelineComparison.deltaDays} ngày (+${liveTimelineComparison.deltaDays * 8}h)`
                  : liveTimelineComparison.deltaDays < 0
                    ? `Rút ngắn ${liveTimelineComparison.deltaDays} ngày`
                    : liveTimelineComparison.endSlipDays !== 0
                      ? `Dời ngày kết thúc ${liveTimelineComparison.endSlipDays > 0 ? `+${liveTimelineComparison.endSlipDays}` : liveTimelineComparison.endSlipDays} ngày`
                      : 'Thay đổi: 0 ngày (Đúng mốc gốc)'}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {capacity && capacity.bottleneck_issues.length > 0 && (
              <span
                title={capacity.bottleneck_issues.map((b) => `${b.key}: ${b.summary}`).join(' | ')}
                className="px-2.5 py-1 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-bold inline-flex items-center gap-1"
              >
                <AlertTriangle size={12} />
                <span>{capacity.bottleneck_issues.length} task tắc nghẽn quá hạn</span>
              </span>
            )}

            {canManageRoster && (
              <button
                type="button"
                disabled={resettingBaseline}
                onClick={handleResetBaseline}
                title="Đặt lại Timeline hiện tại làm mốc Timeline ban đầu mới"
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw size={11} />
                <span>Chốt mốc gốc</span>
              </button>
            )}
          </div>
        </div>
      )}
      {/* Timeline Navigation Header */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setWindowStart((d) => addLocalDays(d, -7))}
              className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
              title="Lùi 7 ngày"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                const d = new Date();
                d.setHours(0, 0, 0, 0);
                d.setDate(d.getDate() - 10);
                setWindowStart(d);
              }}
              className="px-2.5 py-1 text-xs font-bold cursor-pointer hover:bg-white dark:hover:bg-slate-700 rounded-lg"
            >
              Hôm nay
            </button>
            {liveTimelineComparison && (
              <button
                type="button"
                onClick={() => {
                  setWindowStart(parseLocalDay(liveTimelineComparison.minStartStr));
                  setWindowDays(65);
                }}
                title="Xem trọn khung dự án từ ngày bắt đầu"
                className="px-2.5 py-1 text-xs font-bold cursor-pointer hover:bg-white dark:hover:bg-slate-700 rounded-lg text-blue-600 dark:text-blue-400"
              >
                Toàn dự án
              </button>
            )}
            <button
              type="button"
              onClick={() => setWindowStart((d) => addLocalDays(d, 7))}
              className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
              title="Tiến 7 ngày"
            >
              <ChevronRight size={14} />
            </button>
          </div>

          <select
            value={String(windowDays)}
            onChange={(e) => setWindowDays(Number(e.target.value))}
            className="w-28 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
          >
            <option value="14">14 ngày</option>
            <option value="21">21 ngày</option>
            <option value="30">30 ngày</option>
            <option value="45">45 ngày</option>
            <option value="65">65 ngày</option>
          </select>

          <span className="text-[11px] text-slate-500 hidden md:inline">
            Kéo thân thanh để dời lịch hoặc kéo 2 đầu mút để chỉnh ngày Bắt đầu / Kết thúc
          </span>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={onCreateClick}
            className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus size={14} />
            <span>Thêm Work Item</span>
          </button>
        )}
      </div>

      {/* Space Timeline Matrix with Top Synced Horizontal Scrollbar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <TopSyncedScrollContainer measureKey={`${windowDays}-${issues.length}`}>
          <div
            style={{
              minWidth: `${Math.max(1380, 590 + windowDays * (windowDays > 35 ? 34 : 56))}px`,
            }}
          >
            {/* Header: Work | Status | Assignee | Timeline */}
            <div className="flex items-stretch bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-[11px] font-black uppercase tracking-wider text-slate-500">
              <div className="w-72 shrink-0 px-4 py-3 border-r border-slate-200 dark:border-slate-800 flex items-center">
                Work
              </div>
              <div className="w-36 shrink-0 px-3 py-3 border-r border-slate-200 dark:border-slate-800 flex items-center">
                Status
              </div>
              <div className="w-40 shrink-0 px-3 py-3 border-r border-slate-200 dark:border-slate-800 flex items-center">
                Assignee
              </div>
              <div
                ref={trackHeaderRef}
                className="flex-1 grid"
                style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
              >
                {days.map((d) => (
                  <div
                    key={d.dateStr}
                    className={`py-2 px-1 text-center border-r last:border-r-0 border-slate-200/60 dark:border-slate-800 ${
                      d.isToday
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                        : d.isWeekend
                          ? 'bg-slate-100/50 dark:bg-slate-800/40 text-slate-400'
                          : ''
                    }`}
                  >
                    <div className="text-[9.5px] font-bold">{d.weekDay}</div>
                    <div className="text-[11px] font-mono font-black">{d.dayLabel}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Rows */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {orderedTimelineRows.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 italic">
                  Chưa có Work Item nào để hiển thị trên Timeline.
                </div>
              ) : (
                orderedTimelineRows.map(({ item, depth }) => {
                  const tMeta = getTypeMeta(item.type);
                  const TIcon = tMeta.icon;
                  const sMeta = getStatusMeta(item.status);
                  const baseDates = issueDatesMap.get(item.id)!;
                  const isDragging = dragState?.issueId === item.id;
                  const effStartStr = isDragging ? dragState.currStartStr : baseDates.startStr;
                  const effEndStr = isDragging ? dragState.currEndStr : baseDates.endStr;

                  const startIdx = diffLocalDays(windowStart, parseLocalDay(effStartStr));
                  const endIdx = diffLocalDays(windowStart, parseLocalDay(effEndStr));
                  const visible = endIdx >= 0 && startIdx < windowDays;
                  const clampedStart = Math.max(0, Math.min(windowDays - 1, startIdx));
                  const clampedEnd = Math.max(clampedStart, Math.min(windowDays - 1, endIdx));
                  const leftPct = (clampedStart / windowDays) * 100;
                  const widthPct = ((clampedEnd - clampedStart + 1) / windowDays) * 100;

                  // Dependency conflict check
                  const depDates = item.depends_on_id
                    ? issueDatesMap.get(item.depends_on_id)
                    : null;
                  const hasDepConflict = depDates && effStartStr < depDates.endStr;
                  const isEpic = (item.work_type || item.type || '').toUpperCase() === 'EPIC';
                  const indentCls =
                    depth === 1 ? 'pl-3.5' : depth === 2 ? 'pl-7' : depth >= 3 ? 'pl-10' : '';

                  return (
                    <div
                      key={item.id}
                      className={`flex items-stretch hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors ${
                        isEpic ? 'bg-purple-50/25 dark:bg-purple-950/15' : ''
                      }`}
                    >
                      {/* Work */}
                      <div className="w-72 shrink-0 px-4 py-2.5 border-r border-slate-200/80 dark:border-slate-800 flex flex-col justify-center min-w-0">
                        <div className={`flex items-center gap-1.5 min-w-0 ${indentCls}`}>
                          {depth > 0 && (
                            <span className="text-[10px] font-mono text-slate-300 dark:text-slate-600 shrink-0 select-none">
                              └
                            </span>
                          )}
                          <TIcon size={12} className={`${tMeta.iconColor} shrink-0`} />
                          <button
                            type="button"
                            onClick={() => onSelectIssue(item)}
                            className="font-mono text-[11px] font-black text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                          >
                            {item.key}
                          </button>
                          {item.estimated_hours != null && Number(item.estimated_hours) > 0 && (
                            <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[9.5px] font-mono font-bold text-slate-600 dark:text-slate-300 shrink-0">
                              {item.estimated_hours}h
                            </span>
                          )}
                          {item.depends_on_key && (
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold shrink-0 ${
                                hasDepConflict
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                              }`}
                              title={
                                hasDepConflict
                                  ? `Xung đột lịch: bắt đầu trước khi ${item.depends_on_key} kết thúc (${depDates?.endStr})`
                                  : `Phụ thuộc vào ${item.depends_on_key}`
                              }
                            >
                              {hasDepConflict ? <AlertTriangle size={9} /> : <Link2 size={9} />}
                              <span>{item.depends_on_key}</span>
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectIssue(item)}
                          title={item.summary}
                          className={`text-xs font-bold text-slate-800 dark:text-slate-100 truncate text-left hover:text-blue-600 mt-0.5 cursor-pointer ${indentCls}`}
                        >
                          {item.summary}
                        </button>
                      </div>

                      {/* Status */}
                      <div className="w-36 shrink-0 px-3 py-2.5 border-r border-slate-200/80 dark:border-slate-800 flex items-center">
                        <select
                          disabled={!canEdit}
                          value={sMeta.key}
                          onChange={(e) =>
                            handleQuickPatch(item, {
                              status: e.target.value as CanonicalStatusKey,
                            })
                          }
                          className={`w-full px-2 py-1 rounded-lg border text-[10px] font-black uppercase cursor-pointer ${sMeta.badgeCls}`}
                        >
                          {SPACE_STATUS_COLUMNS.map((s) => (
                            <option key={s.key} value={s.key}>
                              {s.shortLabel}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Assignee */}
                      <div className="w-40 shrink-0 px-3 py-2.5 border-r border-slate-200/80 dark:border-slate-800 flex items-center">
                        {(() => {
                          const wt = (item.work_type || item.type || 'TASK').toUpperCase();
                          const isOversized =
                            (wt === 'TASK' || wt === 'BUG') &&
                            item.estimated_hours != null &&
                            Number(item.estimated_hours) >= 8;
                          const tlOpts = evaluateAssigneeOptionsForTask(members, capacity, {
                            estimatedHours: item.estimated_hours,
                            startDateStr: effStartStr,
                            dueDateStr: effEndStr,
                            workType: wt,
                            currentAssigneeId: item.assignee_id,
                            editingIssue: item,
                          });
                          return (
                            <select
                              disabled={!canEdit || isOversized}
                              value={item.assignee_id || ''}
                              title={item.assignee_name || 'Chưa giao'}
                              onChange={(e) =>
                                handleQuickPatch(item, { assignee_id: e.target.value })
                              }
                              className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium truncate cursor-pointer disabled:opacity-60"
                            >
                              <option value="">{isOversized ? 'Tách < 8h' : 'Chưa giao'}</option>
                              {tlOpts.map((opt) => (
                                <option
                                  key={opt.user_id}
                                  value={opt.user_id}
                                  disabled={opt.disabled}
                                >
                                  {opt.compactLabel}
                                </option>
                              ))}
                            </select>
                          );
                        })()}
                      </div>

                      {/* Interactive Timeline Track */}
                      <div className="flex-1 relative h-12 flex items-center">
                        <div
                          className="absolute inset-0 grid pointer-events-none"
                          style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
                        >
                          {days.map((d) => (
                            <div
                              key={d.dateStr}
                              className={`border-r last:border-r-0 border-slate-100 dark:border-slate-800/50 ${
                                d.isToday
                                  ? 'bg-blue-50/40 dark:bg-blue-950/20'
                                  : d.isWeekend
                                    ? 'bg-slate-50/50 dark:bg-slate-800/20'
                                    : ''
                              }`}
                            />
                          ))}
                        </div>

                        {visible && (
                          <div
                            onPointerDown={(e) => beginDrag(e, item, 'move')}
                            style={{
                              left: `calc(${leftPct}% + 3px)`,
                              width: `calc(${widthPct}% - 6px)`,
                            }}
                            title={`${item.key}: ${effStartStr} → ${effEndStr}${
                              item.depends_on_key ? ` (Phụ thuộc ${item.depends_on_key})` : ''
                            }`}
                            className={`absolute h-7 rounded-lg border flex items-center justify-between px-1 select-none shadow-xs ${
                              sMeta.barCls
                            } ${canEdit ? 'cursor-grab active:cursor-grabbing' : ''} ${
                              isDragging ? 'ring-2 ring-blue-400 shadow-lg z-20' : 'z-10'
                            }`}
                          >
                            {canEdit && (
                              <div
                                onPointerDown={(e) => beginDrag(e, item, 'resize-left')}
                                className="w-2 h-4 rounded-xs bg-white/35 hover:bg-white/90 cursor-ew-resize shrink-0"
                                title="Kéo chỉnh ngày bắt đầu"
                              />
                            )}
                            <div className="flex items-center gap-1 px-1.5 min-w-0 flex-1">
                              <GripHorizontal size={11} className="opacity-75 shrink-0" />
                              <span className="text-[10px] font-mono font-bold truncate">
                                {effStartStr.slice(5)} → {effEndStr.slice(5)}
                              </span>
                            </div>
                            {canEdit && (
                              <div
                                onPointerDown={(e) => beginDrag(e, item, 'resize-right')}
                                className="w-2 h-4 rounded-xs bg-white/35 hover:bg-white/90 cursor-ew-resize shrink-0"
                                title="Kéo chỉnh ngày kết thúc"
                              />
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </TopSyncedScrollContainer>
      </div>
    </div>
  );
}

// ── 2. SPACE CALENDAR VIEW + UNSCHEDULED_ITEMS DRAG & DROP DRAWER ───────────
interface SpaceCalendarViewProps {
  space: JiraProject;
  issues: Issue[];
  members: OrgMemberDetail[];
  capacity?: SpaceCapacityResponse | null;
  unscheduledItems: UnscheduledItem[];
  loadingUnscheduled?: boolean;
  currentUserId?: string | null;
  canEdit: boolean;
  onSelectIssue: (issue: Issue) => void;
  onCreateOnDate: (dateStr: string) => void;
  onScheduledIssuesCreated: (unscheduledItemId: string, createdIssues: Issue[]) => void;
  onDismissUnscheduledItem: (unscheduledItemId: string) => void;
  onRefreshUnscheduled: () => void;
  onNotify: (msg: string) => void;
}

const AUTO_MEETING_HIERARCHY_VALUE = '__AUTO_MEETING_HIERARCHY__';

export function SpaceCalendarView({
  space,
  issues,
  members,
  capacity,
  unscheduledItems,
  loadingUnscheduled = false,
  currentUserId,
  canEdit,
  onSelectIssue,
  onCreateOnDate,
  onScheduledIssuesCreated,
  onDismissUnscheduledItem,
  onRefreshUnscheduled,
  onNotify,
}: SpaceCalendarViewProps) {
  const [cursorMonth, setCursorMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // Right-hand unscheduled_items drawer & filters
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [meetingFilter, setMeetingFilter] = useState('ALL');
  const [assigneeFilter, setAssigneeFilter] = useState('ALL');
  const [dismissingId, setDismissingId] = useState<string | null>(null);

  // HTML5 Drag-and-Drop state
  const [draggedItem, setDraggedItem] = useState<UnscheduledItem | null>(null);
  const [dragOverDateStr, setDragOverDateStr] = useState<string | null>(null);

  // Drop-to-Schedule Mini Confirmation Modal state
  const [scheduleDraft, setScheduleDraft] = useState<{
    item: UnscheduledItem;
    startDate: string;
    dueDate: string;
    summary: string;
    workType: CanonicalWorkItemType;
    parentSelection: string;
    estimatedHours: string;
    assigneeId: string;
    priority: CanonicalPriorityKey;
  } | null>(null);
  const [submittingSchedule, setSubmittingSchedule] = useState(false);

  const distinctMeetings = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of unscheduledItems) {
      if (!map.has(u.meeting_id)) {
        map.set(u.meeting_id, u.meeting_title || 'Cuộc họp');
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [unscheduledItems]);

  const filteredUnscheduled = useMemo(() => {
    return unscheduledItems.filter((u) => {
      if (meetingFilter !== 'ALL' && u.meeting_id !== meetingFilter) return false;
      if (assigneeFilter === 'ME' && u.assignee_id !== currentUserId) return false;
      if (assigneeFilter === 'UNASSIGNED' && u.assignee_id) return false;
      if (
        assigneeFilter !== 'ALL' &&
        assigneeFilter !== 'ME' &&
        assigneeFilter !== 'UNASSIGNED' &&
        u.assignee_id !== assigneeFilter
      ) {
        return false;
      }
      return true;
    });
  }, [unscheduledItems, meetingFilter, assigneeFilter, currentUserId]);

  const calendarCells = useMemo(() => {
    const year = cursorMonth.getFullYear();
    const month = cursorMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0
    const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;
    const gridStart = addLocalDays(firstDay, -startOffset);
    const todayStr = toDateInputStr(new Date());

    return Array.from({ length: totalCells }, (_, idx) => {
      const d = addLocalDays(gridStart, idx);
      const dateStr = toDateInputStr(d);
      const dayItems = issues.filter((it) => {
        const s = toDateInputStr(it.start_date || it.created_at);
        const due = toDateInputStr(it.due_date) || s;
        return due === dateStr || (s <= dateStr && due >= dateStr);
      });
      return {
        date: d,
        dateStr,
        inMonth: d.getMonth() === month,
        isToday: dateStr === todayStr,
        items: dayItems,
      };
    });
  }, [cursorMonth, issues]);

  const openScheduleModalForDrop = (item: UnscheduledItem, targetDateStr: string) => {
    if (!canEdit) return;
    const storiesInSpace = issues.filter(
      (i) => (i.work_type || i.type || 'TASK').toUpperCase() === 'STORY'
    );
    // Prefer an existing STORY from the same meeting if one exists, otherwise default to 1-click auto meeting hierarchy
    const sameMeetingStory = storiesInSpace.find((s) => s.meeting_id === item.meeting_id);
    const defaultParentSelection = sameMeetingStory
      ? sameMeetingStory.id
      : AUTO_MEETING_HIERARCHY_VALUE;

    setScheduleDraft({
      item,
      startDate: targetDateStr,
      dueDate: targetDateStr,
      summary: item.title,
      workType: 'TASK',
      parentSelection: defaultParentSelection,
      estimatedHours: '4',
      assigneeId: item.assignee_id || '',
      priority: 'MEDIUM',
    });
  };

  const handleDropOnCell = (e: React.DragEvent, dateStr: string) => {
    if (!canEdit) return;
    e.preventDefault();
    setDragOverDateStr(null);
    const droppedId =
      e.dataTransfer.getData('application/x-axiom-unscheduled-id') || draggedItem?.id;
    setDraggedItem(null);
    if (!droppedId) return;
    const found = unscheduledItems.find((u) => u.id === droppedId);
    if (found) {
      openScheduleModalForDrop(found, dateStr);
    }
  };

  const handleDismissItem = async (item: UnscheduledItem) => {
    setDismissingId(item.id);
    try {
      await jiraApi.dismissUnscheduledItem(item.id);
      onDismissUnscheduledItem(item.id);
      onNotify(`Đã bỏ qua "${item.title}" khỏi kho unscheduled_items.`);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể bỏ qua mục này.'));
    } finally {
      setDismissingId(null);
    }
  };

  // Valid parent candidates for the currently selected workType inside the Mini Schedule Modal
  const draftRequiredParentType = scheduleDraft
    ? getRequiredParentWorkType(scheduleDraft.workType)
    : null;

  const draftParentCandidates = useMemo(() => {
    if (!draftRequiredParentType) return [];
    return issues.filter(
      (i) => (i.work_type || i.type || 'TASK').toUpperCase() === draftRequiredParentType
    );
  }, [issues, draftRequiredParentType]);

  const handleChangeDraftWorkType = (nextType: CanonicalWorkItemType) => {
    if (!scheduleDraft) return;
    if (nextType === 'EPIC') {
      setScheduleDraft({ ...scheduleDraft, workType: nextType, parentSelection: '' });
      return;
    }
    if (nextType === 'TASK') {
      const sameMeetingStory = issues.find(
        (i) =>
          (i.work_type || i.type || 'TASK').toUpperCase() === 'STORY' &&
          i.meeting_id === scheduleDraft.item.meeting_id
      );
      setScheduleDraft({
        ...scheduleDraft,
        workType: nextType,
        parentSelection: sameMeetingStory ? sameMeetingStory.id : AUTO_MEETING_HIERARCHY_VALUE,
      });
      return;
    }
    const reqParent = getRequiredParentWorkType(nextType);
    const firstValidParent = issues.find(
      (i) => (i.work_type || i.type || 'TASK').toUpperCase() === reqParent
    );
    setScheduleDraft({
      ...scheduleDraft,
      workType: nextType,
      parentSelection: firstValidParent ? firstValidParent.id : '',
    });
  };

  const handleConfirmSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleDraft || !canEdit) return;

    const useAutoHierarchy =
      scheduleDraft.workType === 'TASK' &&
      scheduleDraft.parentSelection === AUTO_MEETING_HIERARCHY_VALUE;

    if (
      space.strict_hierarchy !== false &&
      scheduleDraft.workType !== 'EPIC' &&
      !useAutoHierarchy &&
      !scheduleDraft.parentSelection
    ) {
      onNotify(
        `Vui lòng chọn mục cha (${draftRequiredParentType}) hoặc chọn tự tạo nhánh cuộc họp.`
      );
      return;
    }

    setSubmittingSchedule(true);
    try {
      const parsedHours = parseFloat(scheduleDraft.estimatedHours);
      const validHours = Number.isFinite(parsedHours) && parsedHours > 0 ? parsedHours : null;
      const isOversizedDraft =
        (scheduleDraft.workType === 'TASK' || scheduleDraft.workType === 'BUG') &&
        validHours !== null &&
        validHours >= 8;

      const res = await jiraApi.scheduleUnscheduledItem(scheduleDraft.item.id, {
        project_id: space.id,
        scheduled_date: scheduleDraft.dueDate,
        start_date: scheduleDraft.startDate || scheduleDraft.dueDate,
        summary: scheduleDraft.summary.trim() || scheduleDraft.item.title,
        work_type: scheduleDraft.workType,
        parent_id:
          scheduleDraft.workType === 'EPIC' || useAutoHierarchy
            ? null
            : scheduleDraft.parentSelection || null,
        auto_create_meeting_hierarchy: useAutoHierarchy,
        priority: scheduleDraft.priority,
        estimated_hours: validHours,
        assignee_id: isOversizedDraft ? null : scheduleDraft.assigneeId || null,
      });

      onScheduledIssuesCreated(scheduleDraft.item.id, res.created_issues || [res.issue]);
      onNotify(
        `Đã lên lịch [${res.issue.key}] ${res.issue.summary} vào ngày ${scheduleDraft.dueDate}!`
      );
      setScheduleDraft(null);
    } catch (err) {
      const msg = getErrorMessage(err, 'Không thể lên lịch mục này.');
      onNotify(msg);
      onRefreshUnscheduled();
    } finally {
      setSubmittingSchedule(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col xl:flex-row gap-4 items-start">
        {/* ── LEFT / MAIN: MONTHLY CALENDAR DROPZONE GRID ── */}
        <div className="flex-1 min-w-0 w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <h3 className="text-sm font-black text-slate-900 dark:text-white capitalize">
                {cursorMonth.toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' })}
              </h3>
              {canEdit && unscheduledItems.length > 0 && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800 text-[10.5px] font-semibold">
                  Kéo thả mục từ unscheduled_items vào ô ngày để lên lịch
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setCursorMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
                }
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                title="Tháng trước"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setCursorMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                }}
                className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Tháng này
              </button>
              <button
                type="button"
                onClick={() =>
                  setCursorMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
                }
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                title="Tháng sau"
              >
                <ChevronRight size={14} />
              </button>

              {/* Fixed-width toggle button for unscheduled_items drawer */}
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                title="Đóng/mở kho unscheduled_items"
                className={`w-44 shrink-0 ml-1 px-3 py-1 rounded-lg border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  drawerOpen
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                }`}
              >
                <Inbox size={13} className="shrink-0" />
                <span className="truncate">unscheduled_items • {unscheduledItems.length}</span>
              </button>
            </div>
          </div>

          <div className="axiom-scroll-x">
            <div className="min-w-[680px]">
              <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[11px] font-black text-slate-500 text-center py-2">
                {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800">
                {calendarCells.map((cell) => {
                  const isDropTarget = dragOverDateStr === cell.dateStr && canEdit;
                  return (
                    <div
                      key={cell.dateStr}
                      onDragOver={(e) => {
                        if (!canEdit) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverDateStr !== cell.dateStr) {
                          setDragOverDateStr(cell.dateStr);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (
                          dragOverDateStr === cell.dateStr &&
                          !e.currentTarget.contains(e.relatedTarget as Node | null)
                        ) {
                          setDragOverDateStr(null);
                        }
                      }}
                      onDrop={(e) => handleDropOnCell(e, cell.dateStr)}
                      className={`min-h-[100px] p-1.5 flex flex-col gap-1 group transition-colors relative ${
                        isDropTarget
                          ? 'bg-blue-50/80 dark:bg-blue-950/40 ring-2 ring-inset ring-blue-500'
                          : cell.inMonth
                            ? 'bg-white dark:bg-slate-900'
                            : 'bg-slate-50/60 dark:bg-slate-950/50 opacity-60'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-xs font-bold ${
                            cell.isToday
                              ? 'w-6 h-6 rounded-full bg-blue-600 text-white flex items-center justify-center'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {cell.date.getDate()}
                        </span>

                        {isDropTarget ? (
                          <span className="px-1.5 py-0.2 rounded bg-blue-600 text-white text-[9.5px] font-bold">
                            Thả lên lịch
                          </span>
                        ) : (
                          canEdit && (
                            <button
                              type="button"
                              onClick={() => onCreateOnDate(cell.dateStr)}
                              className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer transition-opacity"
                              title={`Tạo Work Item ngày ${cell.dateStr}`}
                            >
                              <Plus size={13} />
                            </button>
                          )
                        )}
                      </div>

                      <div className="space-y-1 overflow-y-auto max-h-20">
                        {cell.items.slice(0, 3).map((it) => {
                          const st = getStatusMeta(it.status);
                          const tMeta = getTypeMeta(it.work_type || it.type);
                          const TIcon = tMeta.icon;
                          return (
                            <button
                              key={it.id}
                              type="button"
                              onClick={() => onSelectIssue(it)}
                              title={`${it.key}: ${it.summary}`}
                              className={`w-full px-1.5 py-0.5 rounded text-[10px] font-semibold truncate text-left border flex items-center gap-1 cursor-pointer ${st.badgeCls}`}
                            >
                              <TIcon size={10} className={`${tMeta.iconColor} shrink-0`} />
                              <span className="font-mono font-bold shrink-0">{it.key}</span>
                              <span className="truncate">{it.summary}</span>
                            </button>
                          );
                        })}
                        {cell.items.length > 3 && (
                          <span className="text-[10px] font-semibold text-slate-400 pl-1">
                            +{cell.items.length - 3}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* ── RIGHT: UNSCHEDULED_ITEMS STAGING DRAWER ── */}
        {drawerOpen && (
          <aside className="w-full xl:w-80 shrink-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/50">
              <div className="flex items-center gap-2 min-w-0">
                <Inbox size={15} className="text-blue-600 shrink-0" />
                <span className="text-xs font-black text-slate-900 dark:text-white font-mono truncate">
                  unscheduled_items
                </span>
                <span className="px-1.5 py-0.2 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[10px] font-mono font-bold shrink-0">
                  {filteredUnscheduled.length}
                </span>
              </div>

              <button
                type="button"
                onClick={onRefreshUnscheduled}
                title="Làm mới kho unscheduled_items"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RefreshCw size={13} className={loadingUnscheduled ? 'animate-spin' : ''} />
              </button>
            </div>

            {/* Dimension-Locked Filter Controls */}
            <div className="p-3 border-b border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2">
              <select
                value={meetingFilter}
                onChange={(e) => setMeetingFilter(e.target.value)}
                title="Lọc theo cuộc họp nguồn"
                className="w-full min-w-0 px-2 py-1.5 text-[11px] font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 truncate cursor-pointer"
              >
                <option value="ALL">Họp: Tất cả</option>
                {distinctMeetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>

              <select
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                title="Lọc theo người dự kiến phụ trách"
                className="w-full min-w-0 px-2 py-1.5 text-[11px] font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 truncate cursor-pointer"
              >
                <option value="ALL">Người: Tất cả</option>
                <option value="ME">Của tôi</option>
                <option value="UNASSIGNED">Chưa giao</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name}
                  </option>
                ))}
              </select>
            </div>

            {/* Draggable Unscheduled Cards */}
            <div className="p-3 space-y-2 max-h-[560px] overflow-y-auto">
              {loadingUnscheduled && unscheduledItems.length === 0 ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-400">
                  <Loader2 size={18} className="animate-spin text-blue-600" />
                  <span className="text-xs">Đang tải...</span>
                </div>
              ) : filteredUnscheduled.length === 0 ? (
                <div className="py-10 px-3 text-center space-y-1.5">
                  <Inbox size={24} className="mx-auto text-slate-300 dark:text-slate-600" />
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Kho unscheduled_items trống
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Các Action Items trích xuất từ cuộc họp sẽ xuất hiện tại đây để bạn kéo thả vào
                    lịch.
                  </p>
                </div>
              ) : (
                filteredUnscheduled.map((u) => {
                  const isDraggingThis = draggedItem?.id === u.id;
                  const suggestedDateStr = toDateInputStr(u.suggested_deadline);
                  const assigneeDisplay =
                    members.find((m) => m.user_id === u.assignee_id)?.full_name ||
                    u.assignee_name ||
                    'Chưa giao';

                  return (
                    <div
                      key={u.id}
                      draggable={canEdit}
                      onDragStart={(e) => {
                        if (!canEdit) return;
                        e.dataTransfer.setData('application/x-axiom-unscheduled-id', u.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDraggedItem(u);
                      }}
                      onDragEnd={() => {
                        setDraggedItem(null);
                        setDragOverDateStr(null);
                      }}
                      className={`group/ucard p-2.5 rounded-xl border bg-slate-50/70 dark:bg-slate-800/50 hover:bg-white dark:hover:bg-slate-800 border-slate-200/80 dark:border-slate-700/80 hover:border-blue-400 transition-all space-y-1.5 ${
                        canEdit ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${isDraggingThis ? 'opacity-45 scale-98' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="flex items-start gap-1.5 min-w-0 flex-1">
                          {canEdit && (
                            <GripVertical size={13} className="text-slate-400 shrink-0 mt-0.5" />
                          )}
                          <p
                            title={u.title}
                            className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug"
                          >
                            {u.title}
                          </p>
                        </div>

                        {canEdit && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                openScheduleModalForDrop(
                                  u,
                                  suggestedDateStr || toDateInputStr(new Date())
                                )
                              }
                              title="Chọn ngày lên lịch vào Space"
                              className="w-5 h-5 rounded inline-flex items-center justify-center text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-700 opacity-0 group-hover/ucard:opacity-100 transition-opacity cursor-pointer"
                            >
                              <CalendarIcon size={11} />
                            </button>
                            <button
                              type="button"
                              disabled={dismissingId === u.id}
                              onClick={() => handleDismissItem(u)}
                              title="Bỏ qua khỏi kho unscheduled_items"
                              className="w-5 h-5 rounded inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-700 opacity-0 group-hover/ucard:opacity-100 transition-opacity cursor-pointer disabled:opacity-40"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500 dark:text-slate-400 pl-4">
                        <span
                          title={`Cuộc họp: ${u.meeting_title}`}
                          className="inline-flex items-center gap-1 min-w-0 truncate"
                        >
                          <Video size={10} className="text-blue-500 shrink-0" />
                          <span className="truncate">{u.meeting_title}</span>
                        </span>

                        <span className="truncate max-w-[95px] shrink-0 font-medium text-right">
                          {assigneeDisplay}
                        </span>
                      </div>

                      {suggestedDateStr && (
                        <div className="pl-4">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800 text-[9.5px] font-mono font-semibold">
                            Đề xuất: {suggestedDateStr}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ── DROP-TO-SCHEDULE MINI CONFIRMATION MODAL (4-TIER HIERARCHY) ── */}
      {scheduleDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="min-w-0">
                <h4 className="text-sm font-black text-slate-900 dark:text-white truncate">
                  Lên Lịch Vào Space {space.key}
                </h4>
                <p className="text-[11px] text-slate-500 truncate">
                  Từ cuộc họp: {scheduleDraft.item.meeting_title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScheduleDraft(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleConfirmSchedule} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Công việc
                </label>
                <input
                  type="text"
                  required
                  value={scheduleDraft.summary}
                  onChange={(e) => setScheduleDraft({ ...scheduleDraft, summary: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Start date
                  </label>
                  <input
                    type="date"
                    required
                    value={scheduleDraft.startDate}
                    onChange={(e) =>
                      setScheduleDraft({ ...scheduleDraft, startDate: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Due date
                  </label>
                  <input
                    type="date"
                    required
                    value={scheduleDraft.dueDate}
                    onChange={(e) =>
                      setScheduleDraft({ ...scheduleDraft, dueDate: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>

              {/* 4-Tier Work Type Selector */}
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Work type
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {WORK_ITEM_TYPES.map((wt) => {
                    const Icon = wt.icon;
                    const active = scheduleDraft.workType === wt.key;
                    return (
                      <button
                        key={wt.key}
                        type="button"
                        onClick={() => handleChangeDraftWorkType(wt.key)}
                        className={`py-1.5 px-2 rounded-xl border font-bold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                          active
                            ? wt.badgeCls
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon size={12} className={wt.iconColor} />
                        <span>{wt.key}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Parent Selector (Required for STORY / TASK / BUG) */}
              {scheduleDraft.workType !== 'EPIC' && (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Parent ({draftRequiredParentType})
                  </label>
                  <select
                    value={scheduleDraft.parentSelection}
                    onChange={(e) =>
                      setScheduleDraft({ ...scheduleDraft, parentSelection: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-semibold truncate"
                  >
                    {scheduleDraft.workType === 'TASK' && (
                      <option value={AUTO_MEETING_HIERARCHY_VALUE}>
                        ✨ Tự tạo/gắn nhánh EPIC ▸ STORY của cuộc họp này
                      </option>
                    )}
                    {scheduleDraft.workType !== 'TASK' && draftParentCandidates.length === 0 && (
                      <option value="">-- Chưa có {draftRequiredParentType} trong Space --</option>
                    )}
                    {draftParentCandidates.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{p.key}] {p.summary}
                      </option>
                    ))}
                  </select>
                  {scheduleDraft.workType === 'TASK' &&
                    scheduleDraft.parentSelection === AUTO_MEETING_HIERARCHY_VALUE && (
                      <p className="mt-1 text-[10.5px] text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                        <Sparkles size={11} className="shrink-0" />
                        <span>
                          Hệ thống tự khởi tạo/tái sử dụng EPIC ▸ STORY của cuộc họp trong Space.
                        </span>
                      </p>
                    )}
                </div>
              )}

              {/* Estimate, Assignee & Priority */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Estimate (h)
                  </label>
                  <input
                    type="number"
                    min="0.5"
                    max="200"
                    step="0.5"
                    value={scheduleDraft.estimatedHours}
                    onChange={(e) =>
                      setScheduleDraft({ ...scheduleDraft, estimatedHours: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Assignee
                  </label>
                  {(() => {
                    const estN = parseFloat(scheduleDraft.estimatedHours);
                    const over8 =
                      (scheduleDraft.workType === 'TASK' || scheduleDraft.workType === 'BUG') &&
                      Number.isFinite(estN) &&
                      estN >= 8;
                    const schedOpts = evaluateAssigneeOptionsForTask(members, capacity, {
                      estimatedHours: Number.isFinite(estN) ? estN : null,
                      startDateStr: scheduleDraft.startDate,
                      dueDateStr: scheduleDraft.dueDate,
                      workType: scheduleDraft.workType,
                      currentAssigneeId: scheduleDraft.assigneeId,
                    });
                    return (
                      <select
                        disabled={over8}
                        value={over8 ? '' : scheduleDraft.assigneeId}
                        onChange={(e) =>
                          setScheduleDraft({ ...scheduleDraft, assigneeId: e.target.value })
                        }
                        className="w-full px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 truncate disabled:opacity-60"
                      >
                        <option value="">{over8 ? 'Tách < 8h' : 'Chưa giao'}</option>
                        {schedOpts.map((opt) => (
                          <option key={opt.user_id} value={opt.user_id} disabled={opt.disabled}>
                            {opt.compactLabel}
                          </option>
                        ))}
                      </select>
                    );
                  })()}
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Priority
                  </label>
                  <select
                    value={scheduleDraft.priority}
                    onChange={(e) =>
                      setScheduleDraft({
                        ...scheduleDraft,
                        priority: e.target.value as CanonicalPriorityKey,
                      })
                    }
                    className="w-full px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
                  >
                    {WORK_ITEM_PRIORITIES.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {scheduleDraft.item.evidence_quote && (
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500 italic line-clamp-2">
                  &ldquo;{scheduleDraft.item.evidence_quote}&rdquo;
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setScheduleDraft(null)}
                  className="px-3.5 py-2 rounded-xl text-slate-600 dark:text-slate-300 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submittingSchedule}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {submittingSchedule ? 'Đang lên lịch...' : 'Xác nhận lên lịch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 3. SPACE DOCS VIEW (MARKDOWN DB CRUD + LINKED MEETING MINUTES) ──────────
interface SpaceDocsViewProps {
  space: JiraProject;
  canEdit: boolean;
  onNotify: (msg: string) => void;
}

export function SpaceDocsView({ space, canEdit, onNotify }: SpaceDocsViewProps) {
  const [docs, setDocs] = useState<SpaceDoc[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [linkedMeeting, setLinkedMeeting] = useState<Meeting | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptResponse[]>([]);

  useEffect(() => {
    let ignore = false;

    const load = async () => {
      await Promise.resolve();
      if (ignore) return;
      setLoading(true);
      jiraApi
        .getSpaceDocs(space.id)
        .then((list) => {
          if (ignore) return;
          setDocs(list || []);
          if (list && list.length > 0) {
            setSelectedDocId(list[0].id);
            setEditTitle(list[0].title);
            setEditContent(list[0].content);
            setMode('preview');
          } else {
            setSelectedDocId(null);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!ignore) setLoading(false);
        });

      if (space.meeting_id) {
        Promise.all([
          meetingsApi.get(space.meeting_id),
          meetingsApi.getTranscripts(space.meeting_id),
        ])
          .then(([m, tr]) => {
            if (ignore) return;
            setLinkedMeeting(m);
            setTranscripts(tr || []);
          })
          .catch(() => {});
      } else {
        setLinkedMeeting(null);
        setTranscripts([]);
      }
    };

    void load();

    return () => {
      ignore = true;
    };
  }, [space.id, space.meeting_id]);

  const handleSelectDoc = (doc: SpaceDoc) => {
    setSelectedDocId(doc.id);
    setEditTitle(doc.title);
    setEditContent(doc.content);
    setMode('preview');
  };

  const handleCreateNewDoc = async () => {
    if (!canEdit) return;
    try {
      const created = await jiraApi.createSpaceDoc(space.id, {
        title: `Tài liệu ${space.key} #${docs.length + 1}`,
        content: `# Tài liệu dự án ${space.name}\n\n- **Mục tiêu:** \n- **Quy ước kỹ thuật:** \n- **Ghi chú triển khai:** \n`,
      });
      setDocs((prev) => [created, ...prev]);
      setSelectedDocId(created.id);
      setEditTitle(created.title);
      setEditContent(created.content);
      setMode('edit');
      onNotify(`Đã tạo trang tài liệu "${created.title}".`);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể tạo trang tài liệu.'));
    }
  };

  const handleSaveDoc = async () => {
    if (!canEdit || !selectedDocId) return;
    setSaving(true);
    try {
      const updated = await jiraApi.updateSpaceDoc(space.id, selectedDocId, {
        title: editTitle.trim() || 'Tài liệu không tên',
        content: editContent,
      });
      setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setMode('preview');
      onNotify('Đã lưu tài liệu Space.');
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể lưu tài liệu.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!canEdit) return;
    if (!window.confirm('Xóa trang tài liệu này khỏi Space?')) return;
    try {
      await jiraApi.deleteSpaceDoc(space.id, docId);
      const remaining = docs.filter((d) => d.id !== docId);
      setDocs(remaining);
      if (selectedDocId === docId) {
        if (remaining.length > 0) {
          handleSelectDoc(remaining[0]);
        } else {
          setSelectedDocId(null);
        }
      }
      onNotify('Đã xóa trang tài liệu.');
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể xóa tài liệu.'));
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
        {/* Left Sidebar: Space Pages */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3.5 shadow-xs space-y-3 h-fit">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase tracking-wider text-slate-500">
              Trang Tài Liệu ({docs.length})
            </span>
            {canEdit && (
              <button
                type="button"
                onClick={handleCreateNewDoc}
                className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} />
                <span>Tạo trang</span>
              </button>
            )}
          </div>

          {loading ? (
            <p className="text-xs text-slate-400 py-4 text-center">Đang tải tài liệu...</p>
          ) : docs.length === 0 ? (
            <p className="text-xs text-slate-400 italic py-6 text-center">
              Chưa có tài liệu nào trong Space.
            </p>
          ) : (
            <div className="space-y-1">
              {docs.map((doc) => {
                const active = doc.id === selectedDocId;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => handleSelectDoc(doc)}
                    className={`w-full px-3 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold border border-blue-200 dark:border-blue-800'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileText size={13} className="shrink-0" />
                      <span className="truncate">{doc.title}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Editor / Markdown Preview */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs min-h-[380px]">
          {!selectedDocId ? (
            <div className="h-full flex flex-col items-center justify-center py-16 text-center space-y-3">
              <FileText size={32} className="text-slate-300" />
              <div>
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Kho Tài Liệu & Đặc Tả Space ({space.key})
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Lưu trữ kiến trúc, quy chuẩn API, biên bản hoặc hướng dẫn triển khai bằng
                  Markdown.
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={handleCreateNewDoc}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  + Tạo trang tài liệu đầu tiên
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                {mode === 'edit' && canEdit ? (
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="flex-1 px-3 py-1.5 text-sm font-black rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                ) : (
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    {editTitle}
                  </h3>
                )}

                {canEdit && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setMode(mode === 'edit' ? 'preview' : 'edit')}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 hover:bg-slate-50 cursor-pointer"
                    >
                      {mode === 'edit' ? (
                        <>
                          <Eye size={13} />
                          <span>Xem trước</span>
                        </>
                      ) : (
                        <>
                          <Edit3 size={13} />
                          <span>Chỉnh sửa</span>
                        </>
                      )}
                    </button>

                    {mode === 'edit' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleSaveDoc}
                        className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Save size={13} />
                        <span>{saving ? 'Đang lưu...' : 'Lưu'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDeleteDoc(selectedDocId)}
                      className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Xóa trang"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </div>

              {mode === 'edit' && canEdit ? (
                <textarea
                  rows={14}
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  placeholder="Viết tài liệu bằng Markdown..."
                  className="w-full p-3.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              ) : (
                <div className="prose prose-sm dark:prose-invert max-w-none text-xs leading-relaxed">
                  <ReactMarkdown>{editContent || '*Trang tài liệu đang trống.*'}</ReactMarkdown>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Linked Meeting Minutes Section (if Space is linked to a Meeting) */}
      {linkedMeeting && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-black text-slate-900 dark:text-white">
                Biên Bản Cuộc Họp Liên Kết: {linkedMeeting.title}
              </h4>
              <p className="text-xs text-slate-500">
                {linkedMeeting.description || 'Biên bản âm thanh & trích xuất từ phòng họp AI.'}
              </p>
            </div>
            <Link
              href={`/meetings/${linkedMeeting.id}`}
              className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Video size={13} />
              <span>Mở Phòng Họp</span>
              <ExternalLink size={11} />
            </Link>
          </div>

          {transcripts.length > 0 && (
            <div className="max-h-60 overflow-y-auto space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {transcripts.map((t) => (
                <div
                  key={t.id}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs"
                >
                  <span className="font-bold text-blue-600 mr-2">{t.speaker_name}:</span>
                  <span className="text-slate-700 dark:text-slate-300">{t.content}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
