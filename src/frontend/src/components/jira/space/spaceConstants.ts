import React from 'react';
import { Zap, Bookmark, CheckSquare, Bug, Layers, Lock, Building2, Globe } from 'lucide-react';
import type { Issue, OrgMemberDetail, SpaceCapacityResponse } from '@/lib/api';

export type SpaceSubTabKey =
  'summary' | 'list' | 'board' | 'timeline' | 'calendar' | 'docs' | 'backlog';

export type CanonicalStatusKey = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE';
export type CanonicalWorkItemType = 'EPIC' | 'STORY' | 'TASK' | 'BUG';
export type CanonicalPriorityKey = 'LOW' | 'MEDIUM' | 'HIGH' | 'HIGHEST';

export const SPACE_STATUS_COLUMNS: {
  key: CanonicalStatusKey;
  label: string;
  shortLabel: string;
  dotColor: string;
  badgeCls: string;
  headerCls: string;
  barCls: string;
}[] = [
  {
    key: 'TODO',
    label: 'TO DO',
    shortLabel: 'TO DO',
    dotColor: 'bg-slate-400',
    badgeCls:
      'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    headerCls: 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200',
    barCls: 'bg-slate-600 border-slate-500 text-white',
  },
  {
    key: 'IN_PROGRESS',
    label: 'IN PROGRESS',
    shortLabel: 'INPROGRESS',
    dotColor: 'bg-blue-500',
    badgeCls:
      'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    headerCls: 'bg-blue-50/90 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300',
    barCls: 'bg-blue-600 border-blue-500 text-white',
  },
  {
    key: 'IN_REVIEW',
    label: 'REVIEW',
    shortLabel: 'REVIEW',
    dotColor: 'bg-amber-500',
    badgeCls:
      'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    headerCls: 'bg-amber-50/90 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300',
    barCls: 'bg-amber-500 border-amber-400 text-white',
  },
  {
    key: 'DONE',
    label: 'DONE',
    shortLabel: 'DONE',
    dotColor: 'bg-emerald-500',
    badgeCls:
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    headerCls: 'bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300',
    barCls: 'bg-emerald-600 border-emerald-500 text-white',
  },
];

export const WORK_ITEM_TYPES: {
  key: CanonicalWorkItemType;
  label: string;
  tier: number;
  levelLabel: string;
  childHint: string;
  allowedChild: CanonicalWorkItemType | null;
  requiredParent: CanonicalWorkItemType | null;
  icon: React.ElementType;
  badgeCls: string;
  iconColor: string;
}[] = [
  {
    key: 'EPIC',
    label: 'EPIC',
    tier: 1,
    levelLabel: 'Tầng 1 • Cấp cao nhất',
    childHint: 'Chỉ tạo mục con: STORY',
    allowedChild: 'STORY',
    requiredParent: null,
    icon: Zap,
    badgeCls:
      'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800',
    iconColor: 'text-purple-600 dark:text-purple-400',
  },
  {
    key: 'STORY',
    label: 'STORY',
    tier: 2,
    levelLabel: 'Tầng 2 • Thuộc EPIC',
    childHint: 'Chỉ tạo mục con: TASK',
    allowedChild: 'TASK',
    requiredParent: 'EPIC',
    icon: Bookmark,
    badgeCls:
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    key: 'TASK',
    label: 'TASK',
    tier: 3,
    levelLabel: 'Tầng 3 • Thuộc STORY',
    childHint: 'Chỉ tạo mục con: BUG',
    allowedChild: 'BUG',
    requiredParent: 'STORY',
    icon: CheckSquare,
    badgeCls:
      'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
    iconColor: 'text-sky-600 dark:text-sky-400',
  },
  {
    key: 'BUG',
    label: 'BUG',
    tier: 4,
    levelLabel: 'Tầng 4 • Thuộc TASK',
    childHint: 'Cấp lá (không có mục con)',
    allowedChild: null,
    requiredParent: 'TASK',
    icon: Bug,
    badgeCls:
      'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    iconColor: 'text-rose-600 dark:text-rose-400',
  },
];

export function getAllowedChildWorkType(workType?: string | null): CanonicalWorkItemType | null {
  const upper = (workType || '').toUpperCase();
  const found = WORK_ITEM_TYPES.find((w) => w.key === upper);
  return found ? found.allowedChild : null;
}

export function getRequiredParentWorkType(workType?: string | null): CanonicalWorkItemType | null {
  const upper = (workType || '').toUpperCase();
  const found = WORK_ITEM_TYPES.find((w) => w.key === upper);
  return found ? found.requiredParent : null;
}

const LABEL_COLOR_PALETTE = [
  'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
  'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800',
  'bg-fuchsia-50 dark:bg-fuchsia-950/60 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-200 dark:border-fuchsia-800',
  'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
  'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
];

export function getLabelBadgeClass(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return LABEL_COLOR_PALETTE[hash % LABEL_COLOR_PALETTE.length];
}

export const WORK_ITEM_PRIORITIES: {
  key: CanonicalPriorityKey;
  label: string;
  viLabel: string;
  badgeCls: string;
  dotCls: string;
}[] = [
  {
    key: 'HIGHEST',
    label: 'Highest',
    viLabel: 'Highest (Cao nhất)',
    badgeCls:
      'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    dotCls: 'bg-rose-600',
  },
  {
    key: 'HIGH',
    label: 'High',
    viLabel: 'High (Cao)',
    badgeCls:
      'bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800',
    dotCls: 'bg-orange-500',
  },
  {
    key: 'MEDIUM',
    label: 'Medium',
    viLabel: 'Medium (Trung bình)',
    badgeCls:
      'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    dotCls: 'bg-blue-500',
  },
  {
    key: 'LOW',
    label: 'Low',
    viLabel: 'Low (Thấp)',
    badgeCls:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    dotCls: 'bg-slate-400',
  },
];

export const SPACE_VISIBILITY_META: {
  key: 'PRIVATE' | 'DEPARTMENT' | 'ORGANIZATION';
  label: string;
  shortLabel: string;
  desc: string;
  icon: React.ElementType;
}[] = [
  {
    key: 'PRIVATE',
    label: 'Riêng tư (Private Space)',
    shortLabel: 'Private',
    desc: 'Chỉ bạn và các thành viên được thêm trực tiếp vào Space mới có quyền truy cập.',
    icon: Lock,
  },
  {
    key: 'DEPARTMENT',
    label: 'Theo Phòng ban (Department)',
    shortLabel: 'Department',
    desc: 'Thành viên thuộc phòng ban được chọn và người được mời có thể truy cập Space.',
    icon: Building2,
  },
  {
    key: 'ORGANIZATION',
    label: 'Toàn Tổ chức (Organization)',
    shortLabel: 'Organization',
    desc: 'Mọi thành viên đang hoạt động trong tổ chức đều có thể truy cập theo vai trò mặc định.',
    icon: Globe,
  },
];

export function getTypeMeta(type?: string | null) {
  const upper = (type || 'TASK').toUpperCase();
  if (upper === 'SUBTASK') {
    return {
      key: 'TASK' as CanonicalWorkItemType,
      label: 'SUBTASK',
      tier: 3,
      levelLabel: 'Subtask',
      childHint: '',
      allowedChild: null,
      requiredParent: 'STORY' as CanonicalWorkItemType,
      icon: Layers,
      badgeCls:
        'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
      iconColor: 'text-slate-500',
    };
  }
  return WORK_ITEM_TYPES.find((t) => t.key === upper) || WORK_ITEM_TYPES[2];
}

export function getPriorityMeta(priority?: string | null) {
  const upper = (priority || 'MEDIUM').toUpperCase();
  const norm = upper === 'CRITICAL' ? 'HIGHEST' : upper;
  return WORK_ITEM_PRIORITIES.find((p) => p.key === norm) || WORK_ITEM_PRIORITIES[2];
}

export function getStatusMeta(status?: string | null) {
  const upper = (status || 'TODO').toUpperCase().replace(/[\s-]+/g, '_');
  const norm =
    upper === 'IN_PREVIEW' || upper === 'REVIEW'
      ? 'IN_REVIEW'
      : upper === 'INPROGRESS'
        ? 'IN_PROGRESS'
        : upper;
  return SPACE_STATUS_COLUMNS.find((s) => s.key === norm) || SPACE_STATUS_COLUMNS[0];
}

export function toDateInputStr(isoOrDate?: string | Date | null): string {
  if (!isoOrDate) return '';
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDay(dateStr: string): Date {
  const clean = dateStr.slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) {
    const fallback = new Date(dateStr);
    fallback.setHours(0, 0, 0, 0);
    return fallback;
  }
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function addLocalDays(base: Date, delta: number): Date {
  const next = new Date(base);
  next.setDate(next.getDate() + delta);
  return next;
}

export function diffLocalDays(a: Date, b: Date): number {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86400000);
}

export function computeIssueDailyHoursMap(
  issue: Pick<Issue, 'estimated_hours' | 'start_date' | 'due_date' | 'created_at'>
): Record<string, number> {
  const hrs = Number(issue.estimated_hours || 0);
  if (!Number.isFinite(hrs) || hrs <= 0) return {};
  const sStr = toDateInputStr(issue.start_date || issue.due_date || issue.created_at);
  const eStr = toDateInputStr(issue.due_date || issue.start_date || issue.created_at) || sStr;
  if (!sStr) return {};
  const sDate = parseLocalDay(sStr);
  const eDate = parseLocalDay(eStr);
  const days = Math.min(366, Math.max(1, diffLocalDays(sDate, eDate) + 1));
  const perDay = hrs / days;
  const out: Record<string, number> = {};
  for (let i = 0; i < days; i += 1) {
    out[toDateInputStr(addLocalDays(sDate, i))] = perDay;
  }
  return out;
}

export interface EvaluatedAssigneeOption {
  user_id: string;
  full_name: string;
  disabled: boolean;
  isIdle: boolean;
  minFreeHours: number;
  activeOpenHours: number;
  lockedInProjectKey?: string | null;
  compactLabel: string;
  detailedLabel: string;
}

export function evaluateAssigneeOptionsForTask(
  members: OrgMemberDetail[],
  capacity: SpaceCapacityResponse | null | undefined,
  opts?: {
    estimatedHours?: number | null;
    startDateStr?: string;
    dueDateStr?: string;
    workType?: string;
    currentAssigneeId?: string | null;
    editingIssue?: Issue | null;
  }
): EvaluatedAssigneeOption[] {
  const limit = capacity?.daily_capacity_limit || 8;
  const capMap = new Map((capacity?.members || []).map((m) => [m.user_id, m]));
  const wt = (opts?.workType || 'TASK').toUpperCase();
  const isExecTier = wt === 'TASK' || wt === 'BUG' || wt === 'SUBTASK';
  const est =
    opts?.estimatedHours !== undefined && opts?.estimatedHours !== null
      ? Number(opts.estimatedHours)
      : 0;
  const requiresBreakdown = isExecTier && Number.isFinite(est) && est >= limit;

  const todayStr = toDateInputStr(new Date());
  const sStr = opts?.startDateStr || opts?.dueDateStr || todayStr;
  const eStr = opts?.dueDateStr || opts?.startDateStr || sStr;
  const sDate = parseLocalDay(sStr);
  const eDate = parseLocalDay(eStr);
  const numDays = Math.min(60, Math.max(1, diffLocalDays(sDate, eDate) + 1));
  const targetDays = Array.from({ length: numDays }, (_, i) =>
    toDateInputStr(addLocalDays(sDate, i))
  );
  const dailyNeeded = Number.isFinite(est) && est > 0 ? est / numDays : 0;

  const creditMap =
    opts?.editingIssue && opts.editingIssue.status !== 'DONE'
      ? computeIssueDailyHoursMap(opts.editingIssue)
      : {};
  const creditUid = opts?.editingIssue?.assignee_id || null;

  const evaluated: EvaluatedAssigneeOption[] = members.map((m) => {
    const cap = capMap.get(m.user_id);
    const roleUpper = (cap?.role || m.role || 'MEMBER').toUpperCase();
    const isMgrOrAdmin = roleUpper === 'OWNER' || roleUpper === 'ADMIN' || roleUpper === 'MANAGER';
    const isCurrent = Boolean(opts?.currentAssigneeId && opts.currentAssigneeId === m.user_id);

    const lockedKey = cap?.locked_in_other_project_key || null;
    let minFree = limit;
    for (const dStr of targetDays) {
      const rawUsed = cap?.daily_load?.[dStr] ?? 0;
      const credited = creditUid === m.user_id ? creditMap[dStr] || 0 : 0;
      const effUsed = Math.max(0, rawUsed - credited);
      const effFree = Math.max(0, Math.round((limit - effUsed) * 10) / 10);
      if (effFree < minFree) minFree = effFree;
    }

    const activeOpenHours = Math.max(
      0,
      Math.round(
        ((cap?.active_open_hours ?? 0) -
          (creditUid === m.user_id ? Number(opts?.editingIssue?.estimated_hours || 0) : 0)) *
          10
      ) / 10
    );
    const isIdle = !lockedKey && activeOpenHours <= 0.01 && !isMgrOrAdmin;

    let disabled = false;
    let statusNote = `Trống ${minFree}h/ngày`;

    if (requiresBreakdown && !isMgrOrAdmin) {
      disabled = true;
      statusNote = 'Cần tách < 8h';
    } else if (lockedKey && !isMgrOrAdmin) {
      disabled = true;
      statusNote = `Đang ở ${lockedKey}`;
    } else if (dailyNeeded > 0 && minFree + 1e-4 < dailyNeeded) {
      disabled = true;
      statusNote = `Chỉ trống ${minFree}h`;
    } else if (minFree <= 0.01) {
      disabled = true;
      statusNote = 'Kín 8h/8h';
    } else if (isIdle) {
      statusNote = `Trống ${minFree}h • Ưu tiên`;
    }

    if (isCurrent) {
      // Keep current selected value renderable in <select>
      disabled = false;
    }

    return {
      user_id: m.user_id,
      full_name: m.full_name,
      disabled,
      isIdle,
      minFreeHours: minFree,
      activeOpenHours,
      lockedInProjectKey: lockedKey,
      compactLabel: disabled
        ? `${m.full_name} • ${statusNote}`
        : `${isIdle ? '★ ' : ''}${m.full_name} • ${minFree}h`,
      detailedLabel: `${isIdle ? '★ ' : ''}${m.full_name} — ${statusNote}`,
    };
  });

  evaluated.sort((a, b) => {
    if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
    if (a.isIdle !== b.isIdle) return a.isIdle ? -1 : 1;
    if (a.activeOpenHours !== b.activeOpenHours) return a.activeOpenHours - b.activeOpenHours;
    if (a.minFreeHours !== b.minFreeHours) return b.minFreeHours - a.minFreeHours;
    return a.full_name.localeCompare(b.full_name);
  });

  return evaluated;
}
