'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Plus,
  Search,
  Loader2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  GripHorizontal,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { jiraApi, organizationAdminApi, JiraProject, OrgMemberDetail } from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { getErrorMessage } from '@/lib/errors';

type TimelineStatusKey = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE';
type TimelinePriorityKey = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

interface TimelineTaskRow {
  id: string;
  key: string;
  title: string;
  description: string;
  status: TimelineStatusKey;
  priority: TimelinePriorityKey;
  assigneeId: string | null;
  assigneeName: string;
  assigneeAvatar: string;
  startDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
}

interface DragState {
  taskId: string;
  mode: 'move' | 'resize-left' | 'resize-right';
  startX: number;
  origStartStr: string;
  origDueStr: string;
  currentStartStr: string;
  currentDueStr: string;
}

interface ManagerTimelineTabProps {
  onNotify: (msg: string) => void;
}

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateStr(str: string): Date {
  const [y, m, d] = str.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function addDaysStr(str: string, delta: number): string {
  const dt = parseDateStr(str);
  dt.setDate(dt.getDate() + delta);
  return toDateStr(dt);
}

export function ManagerTimelineTab({ onNotify }: ManagerTimelineTabProps) {
  const { user, activeOrganization } = useAuthStore();
  const resolvedOrgId =
    activeOrganization?.id ||
    (user as { organization_id?: string } | null)?.organization_id ||
    null;

  const [activeProject, setActiveProject] = useState<JiraProject | null>(null);
  const [tasks, setTasks] = useState<TimelineTaskRow[]>([]);
  const [deptMembers, setDeptMembers] = useState<OrgMemberDetail[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filters & Window
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAssigneeFilter, setSelectedAssigneeFilter] = useState('ALL');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('ALL');
  const [windowDays, setWindowDays] = useState<number>(21);
  const [timelineStartDate, setTimelineStartDate] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - 5);
    return d;
  });

  // Pointer Drag State
  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  dragStateRef.current = dragState;
  const timelineTrackRef = useRef<HTMLDivElement | null>(null);

  // Create Task Modal State (with Deadline picker)
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<TimelinePriorityKey>('HIGH');
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState('');
  const [newTaskStartDate, setNewTaskStartDate] = useState(() => toDateStr(new Date()));
  const [newTaskDueDate, setNewTaskDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 5);
    return toDateStr(d);
  });
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  useEffect(() => {
    loadTimelineData(true);
  }, [user?.department_id, resolvedOrgId]);

  const loadTimelineData = async (showSpinner = true) => {
    if (dragStateRef.current) return;
    if (showSpinner) setIsLoading(true);
    if (!resolvedOrgId) {
      setIsLoading(false);
      return;
    }

    try {
      const membersRes = await organizationAdminApi.getMembers(resolvedOrgId);
      const members = Array.isArray(membersRes) ? membersRes : [];

      const myDeptId =
        user?.department_id ||
        members.find(
          (m) =>
            (m.user_id === user?.id || m.email === user?.email) &&
            (m.role || '').toUpperCase() === 'MANAGER'
        )?.department_id ||
        members.find((m) => m.user_id === user?.id || m.email === user?.email)?.department_id ||
        null;

      // Strictly isolate department members for this Manager's department
      const effectiveMembers = members.filter((m) => {
        const role = (m.role || '').toUpperCase();
        if (role === 'OWNER' || role === 'ADMIN' || role === 'MANAGER') return false;
        if (m.user_id === user?.id || m.email === user?.email) return false;
        if (myDeptId) return m.department_id === myDeptId;
        return true;
      });
      setDeptMembers(effectiveMembers);

      const projects = await jiraApi.getProjects({
        department_id: myDeptId || user?.department_id || undefined,
        organization_id: resolvedOrgId,
      });

      let proj: JiraProject | null = null;
      if (projects && projects.length > 0) {
        proj =
          projects.find((p) => p.department_id === myDeptId && !p.meeting_id) ||
          projects.find((p) => p.department_id === myDeptId) ||
          projects[0];
      }
      setActiveProject(proj);

      if (proj) {
        const rawIssues = await jiraApi.getIssues(proj.id);
        const topIssues = (rawIssues || []).filter(
          (i) => !i.parent_id && (i.type || '').toUpperCase() !== 'SUBTASK'
        );

        const mapped: TimelineTaskRow[] = topIssues.map((i) => {
          const rawSt = (i.status || 'TODO').toUpperCase();
          const st: TimelineStatusKey =
            rawSt === 'DONE'
              ? 'DONE'
              : rawSt === 'IN_REVIEW' || rawSt === 'IN_PREVIEW'
                ? 'IN_REVIEW'
                : rawSt === 'IN_PROGRESS'
                  ? 'IN_PROGRESS'
                  : 'TODO';

          const member = effectiveMembers.find((m) => m.user_id === i.assignee_id);
          const assigneeName =
            i.assignee_id === user?.id
              ? user?.full_name || 'Quản lý'
              : member?.full_name || i.assignee_name || 'Chưa phân công';
          const assigneeAvatar = member?.avatar_url || generateInitialsAvatar(assigneeName);

          const startStr = (i.start_date || i.created_at || toDateStr(new Date())).slice(0, 10);
          let dueStr = i.due_date ? i.due_date.slice(0, 10) : addDaysStr(startStr, 5);
          if (dueStr < startStr) dueStr = startStr;

          return {
            id: i.id,
            key: i.key,
            title: i.summary,
            description: i.description || '',
            status: st,
            priority: (i.priority || 'MEDIUM').toUpperCase() as TimelinePriorityKey,
            assigneeId: i.assignee_id || null,
            assigneeName,
            assigneeAvatar,
            startDate: startStr,
            dueDate: dueStr,
          };
        });
        setTasks(mapped);
      }
    } catch (err) {
      console.error('Failed to load Manager Timeline:', err);
    } finally {
      if (showSpinner) setIsLoading(false);
    }
  };

  // Timeline days array
  const days = useMemo(() => {
    const list: {
      date: Date;
      dateStr: string;
      dayNum: string;
      weekDay: string;
      isToday: boolean;
    }[] = [];
    const todayStr = toDateStr(new Date());
    const wdNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const cur = new Date(timelineStartDate);
    cur.setHours(0, 0, 0, 0);

    for (let i = 0; i < windowDays; i++) {
      const dStr = toDateStr(cur);
      list.push({
        date: new Date(cur),
        dateStr: dStr,
        dayNum: `${String(cur.getDate()).padStart(2, '0')}/${String(cur.getMonth() + 1).padStart(2, '0')}`,
        weekDay: wdNames[cur.getDay()],
        isToday: dStr === todayStr,
      });
      cur.setDate(cur.getDate() + 1);
    }
    return list;
  }, [timelineStartDate, windowDays]);

  const minDateStr = days[0]?.dateStr || toDateStr(new Date());
  const maxDateStr = days[days.length - 1]?.dateStr || toDateStr(new Date());

  // Global pointer move & up listeners for interactive Timeline drag-and-drop
  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (e: PointerEvent) => {
      const current = dragStateRef.current;
      const trackEl = timelineTrackRef.current;
      if (!current || !trackEl) return;

      const trackWidth = trackEl.getBoundingClientRect().width || 600;
      const dayWidthPx = trackWidth / windowDays;
      const deltaX = e.clientX - current.startX;
      const deltaDays = Math.round(deltaX / Math.max(dayWidthPx, 12));

      let nextStart = current.origStartStr;
      let nextDue = current.origDueStr;

      if (current.mode === 'move') {
        nextStart = addDaysStr(current.origStartStr, deltaDays);
        nextDue = addDaysStr(current.origDueStr, deltaDays);
      } else if (current.mode === 'resize-left') {
        const candidateStart = addDaysStr(current.origStartStr, deltaDays);
        nextStart = candidateStart <= current.origDueStr ? candidateStart : current.origDueStr;
      } else if (current.mode === 'resize-right') {
        const candidateDue = addDaysStr(current.origDueStr, deltaDays);
        nextDue = candidateDue >= current.origStartStr ? candidateDue : current.origStartStr;
      }

      if (nextStart !== current.currentStartStr || nextDue !== current.currentDueStr) {
        setDragState((prev) =>
          prev
            ? {
                ...prev,
                currentStartStr: nextStart,
                currentDueStr: nextDue,
              }
            : null
        );
      }
    };

    const handlePointerUp = async () => {
      const finished = dragStateRef.current;
      setDragState(null);
      if (!finished) return;

      if (
        finished.currentStartStr === finished.origStartStr &&
        finished.currentDueStr === finished.origDueStr
      ) {
        return;
      }

      // Optimistic update
      setTasks((prev) =>
        prev.map((t) =>
          t.id === finished.taskId
            ? {
                ...t,
                startDate: finished.currentStartStr,
                dueDate: finished.currentDueStr,
              }
            : t
        )
      );

      try {
        await jiraApi.updateIssue(finished.taskId, {
          start_date: new Date(`${finished.currentStartStr}T09:00:00Z`).toISOString(),
          due_date: new Date(`${finished.currentDueStr}T17:30:00Z`).toISOString(),
        });
        onNotify(
          `Đã cập nhật lịch trình Timeline (${finished.currentStartStr} → ${finished.currentDueStr})!`
        );
      } catch (err: unknown) {
        onNotify(getErrorMessage(err, 'Không thể lưu thay đổi Timeline.'));
        await loadTimelineData(false);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragState?.taskId, dragState?.mode, windowDays]);

  const startBarDrag = (
    e: React.PointerEvent,
    task: TimelineTaskRow,
    mode: 'move' | 'resize-left' | 'resize-right'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setDragState({
      taskId: task.id,
      mode,
      startX: e.clientX,
      origStartStr: task.startDate,
      origDueStr: task.dueDate,
      currentStartStr: task.startDate,
      currentDueStr: task.dueDate,
    });
  };

  // Inline Assignee update from row
  const handleAssigneeChange = async (taskId: string, newAssigneeId: string) => {
    const member = deptMembers.find((m) => m.user_id === newAssigneeId);
    const assigneeName =
      newAssigneeId === user?.id
        ? user?.full_name || 'Quản lý'
        : member?.full_name || 'Chưa phân công';
    const assigneeAvatar = member?.avatar_url || generateInitialsAvatar(assigneeName);

    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? { ...t, assigneeId: newAssigneeId || null, assigneeName, assigneeAvatar }
          : t
      )
    );

    try {
      await jiraApi.updateIssue(taskId, { assignee_id: newAssigneeId || '' });
      onNotify(`Đã gán công việc cho ${assigneeName}!`);
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể giao nhiệm vụ cho nhân sự này.'));
      await loadTimelineData(false);
    }
  };

  // Inline Status update from row
  const handleStatusChange = async (taskId: string, newStatus: TimelineStatusKey) => {
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: newStatus } : t)));
    try {
      await jiraApi.updateIssue(taskId, { status: newStatus });
      onNotify(`Đã chuyển trạng thái sang ${newStatus}!`);
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật trạng thái.'));
      await loadTimelineData(false);
    }
  };

  // Create Task with Deadline
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !activeProject) return;

    setIsCreatingTask(true);
    try {
      const startIso = newTaskStartDate
        ? new Date(`${newTaskStartDate}T09:00:00Z`).toISOString()
        : undefined;
      const dueIso = newTaskDueDate
        ? new Date(`${newTaskDueDate}T17:30:00Z`).toISOString()
        : undefined;

      const created = await jiraApi.createIssue({
        project_id: activeProject.id,
        summary: newTaskTitle.trim(),
        description: newTaskDesc.trim() || undefined,
        priority: newTaskPriority,
        status: 'TODO',
        assignee_id: newTaskAssigneeId || undefined,
        start_date: startIso,
        due_date: dueIso,
      });

      onNotify(`Đã tạo nhiệm vụ mới "${created.key}: ${created.summary}"!`);
      setIsAddTaskOpen(false);
      setNewTaskTitle('');
      setNewTaskDesc('');
      setNewTaskAssigneeId('');
      await loadTimelineData(false);
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể tạo nhiệm vụ.'));
    } finally {
      setIsCreatingTask(false);
    }
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (
          !t.title.toLowerCase().includes(q) &&
          !t.key.toLowerCase().includes(q) &&
          !t.assigneeName.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      if (selectedAssigneeFilter !== 'ALL' && t.assigneeId !== selectedAssigneeFilter) {
        return false;
      }
      if (selectedStatusFilter !== 'ALL' && t.status !== selectedStatusFilter) {
        return false;
      }
      return true;
    });
  }, [tasks, searchQuery, selectedAssigneeFilter, selectedStatusFilter]);

  const computeBarPosition = (startStr: string, dueStr: string) => {
    const minD = parseDateStr(minDateStr).getTime();
    const maxD = parseDateStr(maxDateStr).getTime() + 86400000;
    const totalMs = Math.max(maxD - minD, 86400000);

    const sMs = parseDateStr(startStr).getTime();
    const eMs = parseDateStr(dueStr).getTime() + 86400000;

    if (eMs < minD || sMs > maxD) {
      return { leftPct: 0, widthPct: 0, outOfRange: true };
    }

    const clampedStart = Math.max(sMs, minD);
    const clampedEnd = Math.min(eMs, maxD);
    const leftPct = ((clampedStart - minD) / totalMs) * 100;
    const widthPct = Math.max(((clampedEnd - clampedStart) / totalMs) * 100, 4.5);

    return { leftPct, widthPct, outOfRange: false };
  };

  const getStatusBarColor = (st: TimelineStatusKey) => {
    switch (st) {
      case 'DONE':
        return 'bg-emerald-600 border-emerald-500 text-white';
      case 'IN_REVIEW':
        return 'bg-amber-500 border-amber-400 text-white';
      case 'IN_PROGRESS':
        return 'bg-blue-600 border-blue-500 text-white';
      default:
        return 'bg-slate-600 border-slate-500 text-white';
    }
  };

  const getStatusSelectStyle = (st: TimelineStatusKey) => {
    switch (st) {
      case 'DONE':
        return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
      case 'IN_REVIEW':
        return 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800';
      case 'IN_PROGRESS':
        return 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800';
      default:
        return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* ── Top Action & Filter Toolbar ── */}
      <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
              Lộ Trình Công Việc Phòng Ban (Interactive Timeline)
            </h2>
            <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 flex items-center gap-1 shrink-0">
              <Sparkles size={11} />
              <span>{activeProject?.key || 'DEPT'} TIMELINE</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Cấu trúc 4 cột (Work • Assignee • Status • Timeline). Kéo thanh thời gian sang trái/phải
            để dời lịch hoặc kéo 2 mép đầu/cuối để thay đổi Deadline.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search */}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm công việc, mã số..."
              className="pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 w-44 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Assignee Filter (Fixed Width) */}
          <div className="shrink-0 w-40">
            <select
              value={selectedAssigneeFilter}
              onChange={(e) => setSelectedAssigneeFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200 truncate"
            >
              <option value="ALL">Tất cả thành viên</option>
              {user?.id && <option value={user.id}>Tôi ({user.full_name})</option>}
              {deptMembers.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name}
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter (Fixed Width) */}
          <div className="shrink-0 w-36">
            <select
              value={selectedStatusFilter}
              onChange={(e) => setSelectedStatusFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200 truncate"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="TODO">Todo</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="IN_REVIEW">Review</option>
              <option value="DONE">Done</option>
            </select>
          </div>

          {/* Timeline Navigation */}
          <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shrink-0">
            <button
              type="button"
              onClick={() =>
                setTimelineStartDate((prev) => {
                  const d = new Date(prev);
                  d.setDate(d.getDate() - 7);
                  return d;
                })
              }
              className="p-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
              title="Lùi 7 ngày"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              onClick={() => {
                const d = new Date();
                d.setHours(0, 0, 0, 0);
                d.setDate(d.getDate() - 5);
                setTimelineStartDate(d);
              }}
              className="px-2.5 py-0.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 rounded-lg cursor-pointer"
            >
              Hôm nay
            </button>
            <button
              type="button"
              onClick={() =>
                setTimelineStartDate((prev) => {
                  const d = new Date(prev);
                  d.setDate(d.getDate() + 7);
                  return d;
                })
              }
              className="p-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
              title="Tiến 7 ngày"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          {/* Window Days Selector */}
          <div className="shrink-0 w-24">
            <select
              value={String(windowDays)}
              onChange={(e) => setWindowDays(Number(e.target.value))}
              className="w-full px-2 py-1.5 text-xs font-bold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200"
            >
              <option value="14">14 ngày</option>
              <option value="21">21 ngày</option>
              <option value="30">30 ngày</option>
            </select>
          </div>

          {/* Create Task Button */}
          <button
            type="button"
            onClick={() => setIsAddTaskOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-xs cursor-pointer shrink-0 active:scale-95"
          >
            <Plus size={14} />
            <span>Thêm Task</span>
          </button>
        </div>
      </div>

      {/* ── 4-Column Interactive Table: Work | Assignee | Status | Timeline ── */}
      {isLoading ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500">Đang tải lộ trình Timeline phòng ban...</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <div className="min-w-[1060px]">
              {/* Table Header: Work | Assignee | Status | Timeline */}
              <div className="flex items-stretch bg-slate-100/90 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <div className="w-64 shrink-0 px-4 py-3 border-r border-slate-200 dark:border-slate-700 flex items-center">
                  1. Work (Công Việc)
                </div>
                <div className="w-44 shrink-0 px-3 py-3 border-r border-slate-200 dark:border-slate-700 flex items-center">
                  2. Assignee (Nhân Sự)
                </div>
                <div className="w-36 shrink-0 px-3 py-3 border-r border-slate-200 dark:border-slate-700 flex items-center">
                  3. Status
                </div>
                <div
                  ref={timelineTrackRef}
                  className="flex-1 grid"
                  style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
                >
                  {days.map((d) => (
                    <div
                      key={d.dateStr}
                      className={`py-2 px-0.5 text-center border-r border-slate-200/60 dark:border-slate-700/60 last:border-r-0 ${
                        d.isToday
                          ? 'bg-blue-600/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400'
                          : ''
                      }`}
                    >
                      <div className="text-[9.5px] font-bold opacity-75">{d.weekDay}</div>
                      <div className="text-[10px] font-mono font-black">{d.dayNum}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Rows */}
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTasks.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-400 italic">
                    Không có nhiệm vụ nào khớp với bộ lọc hiện tại.
                  </div>
                ) : (
                  filteredTasks.map((task) => {
                    const isDraggingThis = dragState?.taskId === task.id;
                    const effStart = isDraggingThis ? dragState.currentStartStr : task.startDate;
                    const effDue = isDraggingThis ? dragState.currentDueStr : task.dueDate;
                    const pos = computeBarPosition(effStart, effDue);

                    return (
                      <div
                        key={task.id}
                        className="flex items-stretch hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        {/* Col 1: Work */}
                        <div className="w-64 shrink-0 px-4 py-3 border-r border-slate-200/80 dark:border-slate-800 flex flex-col justify-center min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono font-black text-blue-600 dark:text-blue-400 shrink-0">
                              {task.key}
                            </span>
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 uppercase shrink-0">
                              {task.priority}
                            </span>
                          </div>
                          <div
                            className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5"
                            title={task.title}
                          >
                            {task.title}
                          </div>
                        </div>

                        {/* Col 2: Assignee (Strictly Manager's Department Members) */}
                        <div className="w-44 shrink-0 px-3 py-3 border-r border-slate-200/80 dark:border-slate-800 flex items-center">
                          <select
                            value={task.assigneeId || ''}
                            onChange={(e) => handleAssigneeChange(task.id, e.target.value)}
                            title={task.assigneeName}
                            className="w-full px-2 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 truncate cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
                          >
                            <option value="">Chưa phân công</option>
                            {user?.id && (
                              <option value={user.id}>Tôi ({user.full_name || 'Quản lý'})</option>
                            )}
                            {deptMembers.map((m) => (
                              <option key={m.user_id} value={m.user_id}>
                                {m.full_name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Col 3: Status (Todo / In Progress / Review / Done) */}
                        <div className="w-36 shrink-0 px-3 py-3 border-r border-slate-200/80 dark:border-slate-800 flex items-center">
                          <select
                            value={task.status}
                            onChange={(e) =>
                              handleStatusChange(task.id, e.target.value as TimelineStatusKey)
                            }
                            className={`w-full px-2.5 py-1.5 text-xs font-extrabold rounded-lg border truncate cursor-pointer focus:outline-hidden ${getStatusSelectStyle(
                              task.status
                            )}`}
                          >
                            <option value="TODO">Todo</option>
                            <option value="IN_PROGRESS">In Progress</option>
                            <option value="IN_REVIEW">Review</option>
                            <option value="DONE">Done</option>
                          </select>
                        </div>

                        {/* Col 4: Interactive Draggable & Resizable Timeline Track */}
                        <div className="flex-1 relative min-h-[54px] flex items-center select-none">
                          {/* Background day columns */}
                          <div
                            className="absolute inset-0 grid pointer-events-none"
                            style={{
                              gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
                            }}
                          >
                            {days.map((d) => (
                              <div
                                key={d.dateStr}
                                className={`border-r border-slate-100 dark:border-slate-800/70 last:border-r-0 ${
                                  d.isToday ? 'bg-blue-500/5 dark:bg-blue-500/10' : ''
                                }`}
                              />
                            ))}
                          </div>

                          {/* Draggable Timeline Bar */}
                          {!pos.outOfRange && (
                            <div
                              onPointerDown={(e) => startBarDrag(e, task, 'move')}
                              style={{
                                left: `${pos.leftPct}%`,
                                width: `${pos.widthPct}%`,
                              }}
                              title={`${task.key}: ${effStart} → ${effDue} (Kéo thân thanh để dời lịch, kéo 2 đầu mút để chỉnh hạn chót)`}
                              className={`absolute h-8 rounded-lg border shadow-xs flex items-center justify-between px-1.5 cursor-grab active:cursor-grabbing transition-shadow group ${getStatusBarColor(
                                task.status
                              )} ${isDraggingThis ? 'ring-2 ring-blue-400 shadow-lg z-20 opacity-95' : 'hover:shadow-md z-10'}`}
                            >
                              {/* Left Resize Handle */}
                              <div
                                onPointerDown={(e) => startBarDrag(e, task, 'resize-left')}
                                className="w-2 h-5 rounded-xs bg-white/30 hover:bg-white/80 cursor-ew-resize shrink-0 transition-colors"
                                title="Kéo để chỉnh ngày bắt đầu"
                              />

                              {/* Bar Label */}
                              <div className="flex items-center gap-1.5 px-1.5 min-w-0 flex-1">
                                <GripHorizontal size={12} className="opacity-70 shrink-0" />
                                <span className="text-[10.5px] font-mono font-bold truncate">
                                  {effStart.slice(5)} → {effDue.slice(5)}
                                </span>
                              </div>

                              {/* Right Resize Handle */}
                              <div
                                onPointerDown={(e) => startBarDrag(e, task, 'resize-right')}
                                className="w-2 h-5 rounded-xs bg-white/30 hover:bg-white/80 cursor-ew-resize shrink-0 transition-colors"
                                title="Kéo để chỉnh hạn chót (Deadline)"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL TẠO NHIỆM VỤ MỚI (CÓ CHỌN DEADLINE) ── */}
      {isAddTaskOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Tạo & Giao Nhiệm Vụ Mới (Timeline)
              </h3>
              <button
                type="button"
                onClick={() => setIsAddTaskOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Tên công việc *
                </label>
                <input
                  type="text"
                  required
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="VD: Triển khai module phân tích báo cáo Sprint"
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Mô tả chi tiết
                </label>
                <textarea
                  rows={2}
                  value={newTaskDesc}
                  onChange={(e) => setNewTaskDesc(e.target.value)}
                  placeholder="Mô tả yêu cầu nghiệm thu..."
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Ngày bắt đầu
                  </label>
                  <input
                    type="date"
                    required
                    value={newTaskStartDate}
                    onChange={(e) => setNewTaskStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Hạn chót (Deadline) *
                  </label>
                  <input
                    type="date"
                    required
                    value={newTaskDueDate}
                    onChange={(e) => setNewTaskDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Mức độ ưu tiên
                  </label>
                  <select
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as TimelinePriorityKey)}
                    className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200"
                  >
                    <option value="CRITICAL">Khẩn Cấp (Critical)</option>
                    <option value="HIGH">Cao (High)</option>
                    <option value="MEDIUM">Trung Bình (Medium)</option>
                    <option value="LOW">Thấp (Low)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Giao cho thành viên
                  </label>
                  <select
                    value={newTaskAssigneeId}
                    onChange={(e) => setNewTaskAssigneeId(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200"
                  >
                    <option value="">-- Chưa gán --</option>
                    {user?.id && (
                      <option value={user.id}>Gán cho tôi ({user.full_name || 'Quản lý'})</option>
                    )}
                    {deptMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAddTaskOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Hủy Bỏ
                </button>
                <button
                  type="submit"
                  disabled={isCreatingTask}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isCreatingTask ? 'Đang lưu...' : 'Tạo Task Mới'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
