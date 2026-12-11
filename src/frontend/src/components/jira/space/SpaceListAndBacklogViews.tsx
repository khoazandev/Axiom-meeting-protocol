'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Sparkles,
  Terminal,
  Plus,
  X,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Layers,
  Filter,
  ChevronRight,
  ChevronDown,
  Play,
  CheckCircle2,
  Link2,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import {
  Issue,
  JiraProject,
  OrgMemberDetail,
  SpaceCapacityResponse,
  Sprint,
  jiraApi,
} from '@/lib/api';
import { filterIssuesByJqlOrNaturalLanguage } from '@/lib/localJqlParser';
import { getErrorMessage } from '@/lib/errors';
import {
  CanonicalPriorityKey,
  CanonicalStatusKey,
  CanonicalWorkItemType,
  SPACE_STATUS_COLUMNS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_TYPES,
  evaluateAssigneeOptionsForTask,
  getAllowedChildWorkType,
  getLabelBadgeClass,
  getPriorityMeta,
  getStatusMeta,
  getTypeMeta,
  toDateInputStr,
} from './spaceConstants';

// ── TYPES FOR LIST SUB-TABS (FILTER & GROUP) & RESIZABLE COLUMNS ─────────────
type ListControlSubTab = 'filter' | 'group';

export type ListGroupFieldKey =
  'WORK_TYPE' | 'STATUS' | 'PRIORITY' | 'ASSIGNEE' | 'DUE_DATE' | 'PARENT' | 'LABELS' | 'SPRINT';

export type ListGroupMode = 'NONE' | ListGroupFieldKey | 'ALL_FIELDS';

type ResizableColKey =
  'work' | 'estimate' | 'labels' | 'status' | 'priority' | 'assignee' | 'dueDate';

const RESIZABLE_COLUMNS: {
  key: ResizableColKey;
  label: string;
  defaultWidth: number;
  minWidth: number;
}[] = [
  { key: 'work', label: 'Work', defaultWidth: 420, minWidth: 210 },
  { key: 'estimate', label: 'Est.', defaultWidth: 76, minWidth: 64 },
  { key: 'labels', label: 'Labels', defaultWidth: 155, minWidth: 95 },
  { key: 'status', label: 'Status', defaultWidth: 125, minWidth: 90 },
  { key: 'priority', label: 'Priority', defaultWidth: 110, minWidth: 85 },
  { key: 'assignee', label: 'Assignee', defaultWidth: 165, minWidth: 105 },
  { key: 'dueDate', label: 'Due date', defaultWidth: 130, minWidth: 105 },
];

const DEFAULT_COL_WIDTHS: Record<ResizableColKey, number> = {
  work: 420,
  estimate: 76,
  labels: 155,
  status: 125,
  priority: 110,
  assignee: 165,
  dueDate: 130,
};

const MIN_COL_WIDTHS: Record<ResizableColKey, number> = {
  work: 210,
  estimate: 64,
  labels: 95,
  status: 90,
  priority: 85,
  assignee: 105,
  dueDate: 105,
};

const SINGLE_GROUP_OPTIONS: {
  key: ListGroupMode;
  label: string;
  desc: string;
}[] = [
  {
    key: 'NONE',
    label: 'Cây 4 tầng',
    desc: 'Cây phân cấp EPIC ▸ STORY ▸ TASK ▸ BUG',
  },
  {
    key: 'ASSIGNEE',
    label: 'Assignee',
    desc: 'Gom theo người phụ trách',
  },
  {
    key: 'STATUS',
    label: 'Status',
    desc: 'Gom theo trạng thái',
  },
  {
    key: 'PRIORITY',
    label: 'Priority',
    desc: 'Gom theo mức ưu tiên',
  },
  {
    key: 'DUE_DATE',
    label: 'Due date',
    desc: 'Gom theo hạn chót',
  },
  {
    key: 'WORK_TYPE',
    label: 'Work type',
    desc: 'Gom theo tầng công việc',
  },
  {
    key: 'PARENT',
    label: 'Parent',
    desc: 'Gom theo mục cha',
  },
  {
    key: 'LABELS',
    label: 'Labels',
    desc: 'Gom theo nhãn',
  },
  {
    key: 'SPRINT',
    label: 'Sprint',
    desc: 'Gom theo Sprint & Backlog',
  },
  {
    key: 'ALL_FIELDS',
    label: 'All fields',
    desc: 'Gom đa tầng kết hợp các trường',
  },
];

const ALL_FIELDS_CHAIN_DEFAULT: {
  key: ListGroupFieldKey;
  label: string;
}[] = [
  { key: 'WORK_TYPE', label: 'Work type' },
  { key: 'STATUS', label: 'Status' },
  { key: 'PRIORITY', label: 'Priority' },
  { key: 'ASSIGNEE', label: 'Assignee' },
  { key: 'DUE_DATE', label: 'Due date' },
  { key: 'LABELS', label: 'Labels' },
];

interface NestedGroupBucket {
  groupKey: string;
  pathKey: string;
  fieldKey: ListGroupFieldKey;
  fieldLabel: string;
  valueLabel: string;
  badgeCls?: string;
  depth: number;
  totalCount: number;
  items: Issue[];
  subGroups: NestedGroupBucket[];
}

interface TreeFlattenedRow {
  issue: Issue;
  depth: number;
  hasChildren: boolean;
  childCount: number;
  isLastSibling: boolean;
  ancestorHasNextSibling: boolean[];
  showDetachedParentHint: boolean;
}

// ── 1. SPACE LIST VIEW (MINIMAL UI + RESIZABLE COLUMNS + 4-TIER TREE) ────────
interface SpaceListViewProps {
  space: JiraProject;
  issues: Issue[];
  sprints: Sprint[];
  members: OrgMemberDetail[];
  capacity?: SpaceCapacityResponse | null;
  currentUserId?: string | null;
  canEdit: boolean;
  onSelectIssue: (issue: Issue) => void;
  onIssueUpdated: (updated: Issue) => void;
  onIssuesBulkUpdated: (updatedList: Issue[]) => void;
  onCreateClick: () => void;
  onCreateChildItem: (parent: Issue) => void;
  onSpaceLabelsAdded?: (newLabels: string[]) => void;
  onNotify: (msg: string) => void;
}

const QUICK_QUERY_PRESETS = [
  { label: 'Việc của tôi', query: 'việc của tôi chưa xong' },
  {
    label: 'Ưu tiên cao',
    query: 'work_type IN (BUG, TASK) AND priority IN (HIGH, HIGHEST) AND status != DONE',
  },
  { label: 'Đang làm', query: 'status = "IN PROGRESS" ORDER BY priority DESC' },
  { label: 'Quá hạn', query: 'công việc quá hạn chưa xong' },
];

function getIssueWorkType(issue: Issue): CanonicalWorkItemType {
  const raw = (issue.work_type || issue.type || 'TASK').toUpperCase();
  if (raw === 'EPIC' || raw === 'STORY' || raw === 'TASK' || raw === 'BUG') {
    return raw;
  }
  return 'TASK';
}

function getDueBucket(dueDate?: string | null): {
  key: string;
  label: string;
  order: number;
  badgeCls: string;
} {
  if (!dueDate) {
    return {
      key: 'NO_DUE',
      label: 'Chưa đặt hạn',
      order: 5,
      badgeCls:
        'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    };
  }
  const todayStr = toDateInputStr(new Date());
  const dueStr = toDateInputStr(dueDate);
  if (!dueStr) {
    return {
      key: 'NO_DUE',
      label: 'Chưa đặt hạn',
      order: 5,
      badgeCls:
        'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    };
  }
  if (dueStr < todayStr) {
    return {
      key: 'OVERDUE',
      label: 'Quá hạn',
      order: 1,
      badgeCls:
        'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    };
  }
  if (dueStr === todayStr) {
    return {
      key: 'TODAY',
      label: 'Hôm nay',
      order: 2,
      badgeCls:
        'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    };
  }
  const in7Days = new Date();
  in7Days.setDate(in7Days.getDate() + 7);
  const in7Str = toDateInputStr(in7Days);
  if (dueStr <= in7Str) {
    return {
      key: 'NEXT_7_DAYS',
      label: '7 ngày tới',
      order: 3,
      badgeCls:
        'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    };
  }
  return {
    key: 'UPCOMING',
    label: 'Sắp tới',
    order: 4,
    badgeCls:
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  };
}

export function SpaceListView({
  space,
  issues,
  sprints,
  members,
  capacity,
  currentUserId,
  canEdit,
  onSelectIssue,
  onIssueUpdated,
  onIssuesBulkUpdated,
  onCreateClick,
  onCreateChildItem,
  onSpaceLabelsAdded,
  onNotify,
}: SpaceListViewProps) {
  // 2 dedicated sub-tabs inside List: Filter | Group
  const [controlTab, setControlTab] = useState<ListControlSubTab>('filter');

  // Filter Sub-Tab states (Parent / Assignee / Status / Work type / Labels)
  const [filterParent, setFilterParent] = useState<string>('ALL');
  const [filterAssignee, setFilterAssignee] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [filterWorkType, setFilterWorkType] = useState<string>('ALL');
  const [filterLabel, setFilterLabel] = useState<string>('ALL');
  const [queryInput, setQueryInput] = useState('');

  // Server-synced filter state from Backend GET /projects/{id}/issues
  const [loadingServerFilter, setLoadingServerFilter] = useState(false);

  // Group Sub-Tab states
  const [groupMode, setGroupMode] = useState<ListGroupMode>('NONE');
  const [allFieldsActiveChain, setAllFieldsActiveChain] = useState<ListGroupFieldKey[]>(
    ALL_FIELDS_CHAIN_DEFAULT.map((f) => f.key)
  );
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Set<string>>(new Set());
  const [collapsedGroupPaths, setCollapsedGroupPaths] = useState<Set<string>>(new Set());

  // Resizable column widths (persisted per Space in localStorage)
  const storageKey = `axiom_space_list_cols_${space.id}`;
  const [colWidths, setColWidths] = useState<Record<ResizableColKey, number>>(DEFAULT_COL_WIDTHS);
  const [resizingCol, setResizingCol] = useState<ResizableColKey | null>(null);
  const colWidthsRef = useRef<Record<ResizableColKey, number>>(DEFAULT_COL_WIDTHS);
  useEffect(() => {
    colWidthsRef.current = colWidths;
  }, [colWidths]);

  // Restore persisted column widths after mount / when switching Space (browser-only)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) {
          setColWidths(DEFAULT_COL_WIDTHS);
          return;
        }
        const parsed = JSON.parse(raw) as Partial<Record<ResizableColKey, number>>;
        const merged: Record<ResizableColKey, number> = { ...DEFAULT_COL_WIDTHS };
        for (const col of RESIZABLE_COLUMNS) {
          const val = parsed[col.key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            merged[col.key] = Math.max(col.minWidth, Math.min(960, Math.round(val)));
          }
        }
        setColWidths(merged);
      } catch {
        setColWidths(DEFAULT_COL_WIDTHS);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [storageKey]);

  const persistColWidths = useCallback(
    (next: Record<ResizableColKey, number>) => {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
    },
    [storageKey]
  );

  const startResizeColumn = (e: React.PointerEvent, colKey: ResizableColKey) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = colWidthsRef.current[colKey];
    const minW = MIN_COL_WIDTHS[colKey];
    setResizingCol(colKey);

    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.setProperty('cursor', 'col-resize');
    document.body.style.setProperty('user-select', 'none');

    const handleMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      const nextWidth = Math.max(minW, Math.min(960, Math.round(startWidth + delta)));
      setColWidths((prev) => {
        if (prev[colKey] === nextWidth) return prev;
        return { ...prev, [colKey]: nextWidth };
      });
    };

    const handleUp = () => {
      document.body.style.setProperty('cursor', prevCursor);
      document.body.style.setProperty('user-select', prevSelect);
      setResizingCol(null);
      persistColWidths(colWidthsRef.current);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const resetSingleColumnWidth = (colKey: ResizableColKey) => {
    const next = { ...colWidthsRef.current, [colKey]: DEFAULT_COL_WIDTHS[colKey] };
    setColWidths(next);
    persistColWidths(next);
  };

  const hasCustomColWidths = useMemo(
    () => RESIZABLE_COLUMNS.some((c) => colWidths[c.key] !== c.defaultWidth),
    [colWidths]
  );

  const resetAllColumnWidths = () => {
    setColWidths(DEFAULT_COL_WIDTHS);
    persistColWidths(DEFAULT_COL_WIDTHS);
  };

  // Inline label quick-editor state
  const [addingLabelIssueId, setAddingLabelIssueId] = useState<string | null>(null);
  const [inlineLabelDraft, setInlineLabelDraft] = useState('');

  // Row selection & Bulk edit bar state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState('');
  const [bulkPriority, setBulkPriority] = useState('');
  const [bulkAssignee, setBulkAssignee] = useState('__UNCHANGED__');
  const [bulkLabelInput, setBulkLabelInput] = useState('');
  const [isApplyingBulk, setIsApplyingBulk] = useState(false);

  const issueById = useMemo(() => {
    const map = new Map<string, Issue>();
    for (const it of issues) map.set(it.id, it);
    return map;
  }, [issues]);

  const spaceWorkTypes = useMemo<CanonicalWorkItemType[]>(() => {
    const configured = (space.work_types || []).map((w) => w.toUpperCase());
    const valid = WORK_ITEM_TYPES.map((w) => w.key).filter((k) => configured.includes(k));
    return valid.length > 0 ? valid : ['EPIC', 'STORY', 'TASK', 'BUG'];
  }, [space.work_types]);

  const allSpaceLabels = useMemo(() => {
    const s = new Set<string>(space.labels || []);
    for (const it of issues) {
      for (const lb of it.labels || []) {
        if (lb && lb.trim()) s.add(lb.trim());
      }
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [space.labels, issues]);

  // Parent candidates: EPIC, STORY, TASK
  const parentCandidates = useMemo(() => {
    const tierOrder: Record<string, number> = { EPIC: 1, STORY: 2, TASK: 3, BUG: 4 };
    return issues
      .filter((it) => getIssueWorkType(it) !== 'BUG')
      .slice()
      .sort((a, b) => {
        const ta = tierOrder[getIssueWorkType(a)] || 9;
        const tb = tierOrder[getIssueWorkType(b)] || 9;
        if (ta !== tb) return ta - tb;
        return a.key.localeCompare(b.key);
      });
  }, [issues]);

  const activeStructuredFilterCount = useMemo(() => {
    let count = 0;
    if (filterParent !== 'ALL') count += 1;
    if (filterAssignee !== 'ALL') count += 1;
    if (filterStatus !== 'ALL') count += 1;
    if (filterWorkType !== 'ALL') count += 1;
    if (filterLabel !== 'ALL') count += 1;
    return count;
  }, [filterParent, filterAssignee, filterStatus, filterWorkType, filterLabel]);

  const resetAllFilters = () => {
    setFilterParent('ALL');
    setFilterAssignee('ALL');
    setFilterStatus('ALL');
    setFilterWorkType('ALL');
    setFilterLabel('ALL');
    setQueryInput('');
  };

  // Sync structured Filter params with Backend API GET /api/v1/jira/projects/{id}/issues
  useEffect(() => {
    const hasBackendQuery =
      filterParent !== 'ALL' ||
      filterAssignee !== 'ALL' ||
      filterStatus !== 'ALL' ||
      filterWorkType !== 'ALL' ||
      (filterLabel !== 'ALL' && filterLabel !== '__NO_LABEL__');

    if (!hasBackendQuery) {
      const reset = setTimeout(() => setLoadingServerFilter(false), 0);
      return () => clearTimeout(reset);
    }

    let cancelled = false;
    const startTimer = setTimeout(() => {
      if (!cancelled) setLoadingServerFilter(true);
    }, 0);

    jiraApi
      .getIssues(space.id, {
        parent_id:
          filterParent === 'ALL' ? undefined : filterParent === 'ROOT' ? 'root' : filterParent,
        assignee_id:
          filterAssignee === 'ALL'
            ? undefined
            : filterAssignee === 'UNASSIGNED'
              ? 'unassigned'
              : filterAssignee,
        status_filter: filterStatus === 'ALL' ? undefined : filterStatus,
        work_type: filterWorkType === 'ALL' ? undefined : filterWorkType,
        label: filterLabel === 'ALL' || filterLabel === '__NO_LABEL__' ? undefined : filterLabel,
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingServerFilter(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
    };
  }, [
    space.id,
    issues.length,
    filterParent,
    filterAssignee,
    filterStatus,
    filterWorkType,
    filterLabel,
  ]);

  const epics = useMemo(() => issues.filter((i) => getIssueWorkType(i) === 'EPIC'), [issues]);

  const structuredFilteredIssues = useMemo(() => {
    return issues.filter((it) => {
      const effectiveParentId =
        it.parent_id || (getIssueWorkType(it) !== 'EPIC' ? it.epic_id : null);

      if (filterParent === 'ROOT' && effectiveParentId) return false;
      if (filterParent !== 'ALL' && filterParent !== 'ROOT' && effectiveParentId !== filterParent) {
        return false;
      }

      if (filterAssignee === 'UNASSIGNED' && it.assignee_id) return false;
      if (
        filterAssignee !== 'ALL' &&
        filterAssignee !== 'UNASSIGNED' &&
        it.assignee_id !== filterAssignee
      ) {
        return false;
      }

      if (filterStatus !== 'ALL' && getStatusMeta(it.status).key !== filterStatus) {
        return false;
      }

      if (filterWorkType !== 'ALL' && getIssueWorkType(it) !== filterWorkType) {
        return false;
      }

      const itemLabels = (it.labels || []).map((l) => l.toLowerCase());
      if (filterLabel === '__NO_LABEL__' && itemLabels.length > 0) return false;
      if (
        filterLabel !== 'ALL' &&
        filterLabel !== '__NO_LABEL__' &&
        !itemLabels.includes(filterLabel.toLowerCase())
      ) {
        return false;
      }

      return true;
    });
  }, [issues, filterParent, filterAssignee, filterStatus, filterWorkType, filterLabel]);

  const filterRes = useMemo(
    () =>
      filterIssuesByJqlOrNaturalLanguage(structuredFilteredIssues, queryInput, {
        currentUserId,
        members,
        sprints,
        epics,
      }),
    [structuredFilteredIssues, queryInput, currentUserId, members, sprints, epics]
  );

  const filtered = filterRes.items;

  // ── 4-TIER HIERARCHY TREE BUILDER WITH BRANCH CONNECTORS ───────────────────
  const treeRows = useMemo<TreeFlattenedRow[]>(() => {
    if (groupMode !== 'NONE') return [];
    const visibleSet = new Set(filtered.map((i) => i.id));
    const childrenMap = new Map<string, Issue[]>();
    const roots: Issue[] = [];

    const tierRank: Record<string, number> = { EPIC: 1, STORY: 2, TASK: 3, BUG: 4 };
    const sorted = filtered.slice().sort((a, b) => {
      const ta = tierRank[getIssueWorkType(a)] || 9;
      const tb = tierRank[getIssueWorkType(b)] || 9;
      if (ta !== tb) return ta - tb;
      return a.key.localeCompare(b.key, undefined, { numeric: true });
    });

    for (const item of sorted) {
      const pId = item.parent_id || (getIssueWorkType(item) !== 'EPIC' ? item.epic_id : null);
      if (pId && pId !== item.id && visibleSet.has(pId)) {
        const arr = childrenMap.get(pId) || [];
        arr.push(item);
        childrenMap.set(pId, arr);
      } else {
        roots.push(item);
      }
    }

    const out: TreeFlattenedRow[] = [];
    const visited = new Set<string>();

    const walk = (
      node: Issue,
      depth: number,
      isLastSibling: boolean,
      ancestorHasNextSibling: boolean[]
    ) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      const kids = childrenMap.get(node.id) || [];
      const rawParentId =
        node.parent_id || (getIssueWorkType(node) !== 'EPIC' ? node.epic_id : null);
      out.push({
        issue: node,
        depth,
        hasChildren: kids.length > 0,
        childCount: kids.length,
        isLastSibling,
        ancestorHasNextSibling,
        showDetachedParentHint: Boolean(depth === 0 && rawParentId && !visibleSet.has(rawParentId)),
      });
      if (!collapsedTreeIds.has(node.id)) {
        kids.forEach((child, idx) => {
          const childIsLast = idx === kids.length - 1;
          const nextAncestors = depth === 0 ? [] : [...ancestorHasNextSibling, !isLastSibling];
          walk(child, depth + 1, childIsLast, nextAncestors);
        });
      }
    };

    roots.forEach((r, idx) => {
      walk(r, 0, idx === roots.length - 1, []);
    });

    for (const item of sorted) {
      if (!visited.has(item.id)) {
        walk(item, 0, true, []);
      }
    }
    return out;
  }, [filtered, groupMode, collapsedTreeIds]);

  // ── MULTI-LEVEL & SINGLE-FIELD GROUPING ENGINE ─────────────────────────────
  const groupedBuckets = useMemo<NestedGroupBucket[]>(() => {
    if (groupMode === 'NONE') return [];

    const activeChain: ListGroupFieldKey[] =
      groupMode === 'ALL_FIELDS'
        ? allFieldsActiveChain.length > 0
          ? allFieldsActiveChain
          : ['WORK_TYPE', 'STATUS', 'PRIORITY', 'ASSIGNEE', 'DUE_DATE', 'LABELS']
        : [groupMode];

    const fieldLabelMap: Record<ListGroupFieldKey, string> = {
      WORK_TYPE: 'Work type',
      STATUS: 'Status',
      PRIORITY: 'Priority',
      ASSIGNEE: 'Assignee',
      DUE_DATE: 'Due date',
      PARENT: 'Parent',
      LABELS: 'Labels',
      SPRINT: 'Sprint',
    };

    const extractFieldDescriptors = (
      item: Issue,
      field: ListGroupFieldKey,
      isMultiLevel: boolean
    ): { key: string; label: string; order: number; badgeCls?: string }[] => {
      if (field === 'WORK_TYPE') {
        const wt = getIssueWorkType(item);
        const meta = getTypeMeta(wt);
        return [
          {
            key: wt,
            label: meta.label,
            order: meta.tier,
            badgeCls: meta.badgeCls,
          },
        ];
      }

      if (field === 'STATUS') {
        const st = getStatusMeta(item.status);
        const order = SPACE_STATUS_COLUMNS.findIndex((c) => c.key === st.key);
        return [
          {
            key: st.key,
            label: st.label,
            order: order >= 0 ? order : 99,
            badgeCls: st.badgeCls,
          },
        ];
      }

      if (field === 'PRIORITY') {
        const pr = getPriorityMeta(item.priority);
        const order = WORK_ITEM_PRIORITIES.findIndex((p) => p.key === pr.key);
        return [
          {
            key: pr.key,
            label: pr.label,
            order: order >= 0 ? order : 99,
            badgeCls: pr.badgeCls,
          },
        ];
      }

      if (field === 'ASSIGNEE') {
        if (!item.assignee_id) {
          return [{ key: 'UNASSIGNED', label: 'Chưa phân công', order: 999 }];
        }
        const mem = members.find((m) => m.user_id === item.assignee_id);
        const name = mem?.full_name || item.assignee_name || 'Thành viên';
        return [{ key: item.assignee_id, label: name, order: 1 }];
      }

      if (field === 'DUE_DATE') {
        const b = getDueBucket(item.due_date);
        return [{ key: b.key, label: b.label, order: b.order, badgeCls: b.badgeCls }];
      }

      if (field === 'PARENT') {
        const pId = item.parent_id || (getIssueWorkType(item) !== 'EPIC' ? item.epic_id : null);
        if (!pId) {
          return [
            {
              key: 'ROOT',
              label: getIssueWorkType(item) === 'EPIC' ? 'Cấp gốc' : 'Chưa gắn mục cha',
              order: getIssueWorkType(item) === 'EPIC' ? 0 : 999,
            },
          ];
        }
        const p = issueById.get(pId);
        return [
          {
            key: pId,
            label: p ? `${p.key} • ${p.summary}` : item.parent_key || pId,
            order: 10,
          },
        ];
      }

      if (field === 'LABELS') {
        const lbs = (item.labels || []).filter(Boolean);
        if (lbs.length === 0) {
          return [{ key: 'NO_LABEL', label: 'Không nhãn', order: 999 }];
        }
        if (isMultiLevel) {
          const combo = lbs.slice().sort().join(', ');
          return [
            {
              key: `COMBO:${combo}`,
              label: combo,
              order: 1,
              badgeCls: getLabelBadgeClass(lbs[0]),
            },
          ];
        }
        return lbs.map((lb) => ({
          key: `LB:${lb}`,
          label: lb,
          order: 1,
          badgeCls: getLabelBadgeClass(lb),
        }));
      }

      // SPRINT
      if (!item.sprint_id) {
        return [{ key: 'BACKLOG', label: 'Backlog', order: 999 }];
      }
      const sp = sprints.find((s) => s.id === item.sprint_id);
      return [
        {
          key: item.sprint_id,
          label: sp ? sp.name : 'Sprint',
          order: sp?.status === 'ACTIVE' ? 1 : 2,
        },
      ];
    };

    const buildLevel = (
      levelItems: Issue[],
      chainIdx: number,
      parentPath: string
    ): NestedGroupBucket[] => {
      const field = activeChain[chainIdx];
      const isMulti = activeChain.length > 1;
      const bucketMap = new Map<
        string,
        {
          key: string;
          label: string;
          order: number;
          badgeCls?: string;
          items: Issue[];
        }
      >();

      for (const it of levelItems) {
        const descriptors = extractFieldDescriptors(it, field, isMulti);
        for (const desc of descriptors) {
          const existing = bucketMap.get(desc.key);
          if (existing) {
            existing.items.push(it);
          } else {
            bucketMap.set(desc.key, {
              key: desc.key,
              label: desc.label,
              order: desc.order,
              badgeCls: desc.badgeCls,
              items: [it],
            });
          }
        }
      }

      const sortedEntries = Array.from(bucketMap.values()).sort((a, b) => {
        if (a.order !== b.order) return a.order - b.order;
        return a.label.localeCompare(b.label);
      });

      const isLastLevel = chainIdx === activeChain.length - 1;

      return sortedEntries.map((entry) => {
        const pathKey = parentPath
          ? `${parentPath}::${field}=${entry.key}`
          : `${field}=${entry.key}`;
        return {
          groupKey: entry.key,
          pathKey,
          fieldKey: field,
          fieldLabel: fieldLabelMap[field],
          valueLabel: entry.label,
          badgeCls: entry.badgeCls,
          depth: chainIdx,
          totalCount: entry.items.length,
          items: isLastLevel ? entry.items : [],
          subGroups: isLastLevel ? [] : buildLevel(entry.items, chainIdx + 1, pathKey),
        };
      });
    };

    return buildLevel(filtered, 0, '');
  }, [groupMode, allFieldsActiveChain, filtered, members, issueById, sprints]);

  const allGroupPaths = useMemo(() => {
    const paths: string[] = [];
    const collect = (list: NestedGroupBucket[]) => {
      for (const b of list) {
        paths.push(b.pathKey);
        if (b.subGroups.length > 0) collect(b.subGroups);
      }
    };
    collect(groupedBuckets);
    return paths;
  }, [groupedBuckets]);

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((it) => selectedIds.includes(it.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filtered.some((f) => f.id === id)));
    } else {
      const next = new Set(selectedIds);
      filtered.forEach((f) => next.add(f.id));
      setSelectedIds(Array.from(next));
    }
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleTreeCollapse = (id: string) => {
    setCollapsedTreeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroupCollapse = (pathKey: string) => {
    setCollapsedGroupPaths((prev) => {
      const next = new Set(prev);
      if (next.has(pathKey)) next.delete(pathKey);
      else next.add(pathKey);
      return next;
    });
  };

  const toggleAllFieldsChainField = (field: ListGroupFieldKey) => {
    setAllFieldsActiveChain((prev) => {
      if (prev.includes(field)) {
        if (prev.length <= 1) return prev;
        return prev.filter((f) => f !== field);
      }
      const order = ALL_FIELDS_CHAIN_DEFAULT.map((x) => x.key);
      return [...prev, field].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    });
  };

  const handleInlineUpdate = async (issue: Issue, patch: Partial<Issue>) => {
    if (!canEdit) return;
    try {
      const saved = await jiraApi.updateIssue(issue.id, patch);
      onIssueUpdated(saved);
    } catch (err) {
      onNotify(getErrorMessage(err, `Không thể cập nhật ${issue.key}.`));
    }
  };

  const handleInlineAddLabel = async (issue: Issue, rawLabel: string) => {
    const clean = rawLabel.trim().replace(/\s+/g, '-').slice(0, 36);
    if (!clean) {
      setAddingLabelIssueId(null);
      setInlineLabelDraft('');
      return;
    }
    const existing = issue.labels || [];
    if (existing.some((l) => l.toLowerCase() === clean.toLowerCase())) {
      setAddingLabelIssueId(null);
      setInlineLabelDraft('');
      return;
    }
    const nextLabels = [...existing, clean];
    setAddingLabelIssueId(null);
    setInlineLabelDraft('');
    await handleInlineUpdate(issue, { labels: nextLabels });
    onSpaceLabelsAdded?.([clean]);
  };

  const handleInlineRemoveLabel = async (issue: Issue, target: string) => {
    const nextLabels = (issue.labels || []).filter((l) => l !== target);
    await handleInlineUpdate(issue, { labels: nextLabels });
  };

  const handleApplyBulk = async () => {
    if (!canEdit || selectedIds.length === 0) return;
    const cleanBulkLabel = bulkLabelInput.trim().replace(/\s+/g, '-').slice(0, 36);
    if (!bulkStatus && !bulkPriority && bulkAssignee === '__UNCHANGED__' && !cleanBulkLabel) {
      onNotify('Vui lòng chọn ít nhất 1 thuộc tính để cập nhật hàng loạt.');
      return;
    }
    setIsApplyingBulk(true);
    try {
      const updatedList = await jiraApi.bulkUpdateIssues(space.id, {
        issue_ids: selectedIds,
        status: bulkStatus || undefined,
        priority: bulkPriority || undefined,
        assignee_id: bulkAssignee === '__UNCHANGED__' ? undefined : bulkAssignee,
        labels: cleanBulkLabel ? [cleanBulkLabel] : undefined,
      });
      onIssuesBulkUpdated(updatedList);
      if (cleanBulkLabel) {
        onSpaceLabelsAdded?.([cleanBulkLabel]);
      }
      onNotify(`Đã cập nhật ${updatedList.length} mục.`);
      setSelectedIds([]);
      setBulkStatus('');
      setBulkPriority('');
      setBulkAssignee('__UNCHANGED__');
      setBulkLabelInput('');
    } catch (err) {
      onNotify(getErrorMessage(err, 'Lỗi khi cập nhật hàng loạt.'));
    } finally {
      setIsApplyingBulk(false);
    }
  };

  const checkboxColWidth = canEdit ? 38 : 0;
  const totalTablePx = useMemo(
    () =>
      checkboxColWidth +
      RESIZABLE_COLUMNS.reduce((sum, col) => sum + (colWidths[col.key] || col.defaultWidth), 0),
    [checkboxColWidth, colWidths]
  );
  const totalCols = canEdit ? 8 : 7;

  // Render a single minimal Work Item row
  const renderIssueRow = (
    item: Issue,
    opts?: {
      depth?: number;
      hasChildren?: boolean;
      childCount?: number;
      isLastSibling?: boolean;
      ancestorHasNextSibling?: boolean[];
      showDetachedParentHint?: boolean;
      rowKeySuffix?: string;
    }
  ) => {
    const depth = opts?.depth ?? 0;
    const hasChildren = opts?.hasChildren ?? false;
    const isCollapsed = collapsedTreeIds.has(item.id);
    const wt = getIssueWorkType(item);
    const tMeta = getTypeMeta(wt);
    const TIcon = tMeta.icon;
    const sMeta = getStatusMeta(item.status);
    const pMeta = getPriorityMeta(item.priority);

    const rawParentId = item.parent_id || (wt !== 'EPIC' ? item.epic_id : null);
    const parentItem = rawParentId ? issueById.get(rawParentId) : undefined;

    // Allowed child work_type: EPIC -> STORY, STORY -> TASK, TASK -> BUG, BUG -> null
    const allowedChild = (
      item.allowed_child_work_type
        ? item.allowed_child_work_type.toUpperCase()
        : getAllowedChildWorkType(wt)
    ) as CanonicalWorkItemType | null;

    // Responsive indent step: 24px normally, scales down slightly if Work column is dragged very narrow
    const indentStep = colWidths.work < 260 ? 16 : 24;
    const itemLabels = item.labels || [];

    return (
      <tr
        key={opts?.rowKeySuffix ? `${item.id}_${opts.rowKeySuffix}` : item.id}
        className="group/row hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors"
      >
        {canEdit && (
          <td className="py-2 px-2 text-center overflow-hidden align-middle">
            <input
              type="checkbox"
              checked={selectedIds.includes(item.id)}
              onChange={() => toggleRow(item.id)}
              className="rounded cursor-pointer"
            />
          </td>
        )}

        {/* 1. Unified 'Work' Column: Tree Indentation + Expand/Collapse + Icon-only Type + Key + Summary + Plain '+' */}
        <td className="py-1.5 px-3 overflow-hidden align-middle">
          <div className="flex items-center justify-between gap-1.5 w-full min-w-0 overflow-hidden">
            <div className="flex items-center min-w-0 flex-1 overflow-hidden">
              {/* Visual 4-Tier Tree Branch Connectors & Indentation */}
              {groupMode === 'NONE' && depth > 0 && (
                <div className="flex items-center self-stretch shrink-0 select-none" aria-hidden>
                  {Array.from({ length: depth - 1 }).map((_, lvlIdx) => {
                    const showVertical = opts?.ancestorHasNextSibling?.[lvlIdx] ?? false;
                    return (
                      <span
                        key={lvlIdx}
                        style={{ width: `${indentStep}px` }}
                        className="inline-flex h-7 relative shrink-0"
                      >
                        {showVertical && (
                          <span className="absolute left-2.5 top-0 bottom-0 w-px bg-slate-200 dark:bg-slate-700" />
                        )}
                      </span>
                    );
                  })}
                  {/* Immediate parent-to-child elbow connector (├─ or └─) */}
                  <span
                    style={{ width: `${indentStep}px` }}
                    className="inline-flex h-7 relative shrink-0"
                  >
                    <span
                      className={`absolute left-2.5 top-0 w-px bg-slate-300 dark:bg-slate-600 ${
                        opts?.isLastSibling ? 'h-1/2' : 'bottom-0'
                      }`}
                    />
                    <span className="absolute left-2.5 top-1/2 w-2.5 h-px bg-slate-300 dark:bg-slate-600" />
                  </span>
                </div>
              )}

              {/* Expand / Collapse Chevron Slot (keeps sibling icons aligned at every level) */}
              {groupMode === 'NONE' && (
                <div className="w-5 h-5 flex items-center justify-center shrink-0 mr-1">
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleTreeCollapse(item.id);
                      }}
                      title={
                        isCollapsed
                          ? `Mở rộng (${opts?.childCount || 0} mục con)`
                          : 'Thu gọn nhánh con'
                      }
                      className="w-5 h-5 rounded flex items-center justify-center hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-pointer"
                    >
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                  ) : (
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
                  )}
                </div>
              )}

              {/* Icon-only Work Type (no text, no heavy badge) */}
              <span
                title={`Work type: ${wt}`}
                className="w-5 h-5 inline-flex items-center justify-center shrink-0 mr-1.5"
              >
                <TIcon size={14} className={`${tMeta.iconColor} shrink-0`} />
              </span>

              {/* Issue Key + Summary (Truncates cleanly when column is narrowed) */}
              <button
                type="button"
                onClick={() => onSelectIssue(item)}
                title={`${item.key} — ${item.summary}${
                  parentItem ? ` (Thuộc ${parentItem.key})` : ''
                }`}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer overflow-hidden group/title"
              >
                <span className="font-mono text-[11.5px] font-bold text-slate-500 dark:text-slate-400 group-hover/title:text-blue-600 dark:group-hover/title:text-blue-400 shrink-0">
                  {item.key}
                </span>
                <span
                  className={`truncate font-semibold text-xs group-hover/title:text-blue-600 transition-colors min-w-0 flex-1 ${
                    sMeta.key === 'DONE'
                      ? 'line-through text-slate-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {item.summary}
                </span>
              </button>

              {/* Subtle collapsed child count badge */}
              {groupMode === 'NONE' && hasChildren && isCollapsed && (
                <span
                  title={`${opts?.childCount} mục con đang thu gọn`}
                  className="ml-1.5 px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-mono font-bold shrink-0"
                >
                  +{opts?.childCount}
                </span>
              )}

              {/* Minimal parent key hint ONLY when parent is filtered out of tree */}
              {opts?.showDetachedParentHint && parentItem && (
                <span
                  title={`Thuộc ${parentItem.key}: ${parentItem.summary}`}
                  className="ml-1.5 text-[10px] font-mono text-slate-400 shrink-0"
                >
                  ↳ {parentItem.key}
                </span>
              )}

              {item.depends_on_key && (
                <span
                  title={`Phụ thuộc ${item.depends_on_key}`}
                  className="ml-1.5 inline-flex items-center gap-0.5 text-amber-600 text-[10px] font-mono shrink-0"
                >
                  <Link2 size={10} />
                </span>
              )}
            </div>

            {/* Plain Neutral '+' Button (no text, no child icon, no color) */}
            {canEdit && (
              <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                {allowedChild ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateChildItem(item);
                    }}
                    title={`Create child item (${allowedChild})`}
                    className="w-6 h-6 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Plus size={14} />
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </td>

        {/* 2. Estimate (h) Column */}
        <td className="py-1.5 px-2 overflow-hidden align-middle">
          {(() => {
            const estVal = item.estimated_hours;
            const isOversized =
              (wt === 'TASK' || wt === 'BUG') && estVal != null && Number(estVal) >= 8;
            return (
              <button
                type="button"
                onClick={() => onSelectIssue(item)}
                title={
                  isOversized
                    ? `Estimate ${estVal}h (>= 8h): Bấm mở để Work Breakdown nhỏ hơn 8h`
                    : estVal != null
                      ? `Estimate: ${estVal} giờ`
                      : 'Đặt Estimate (giờ)'
                }
                className={`w-full min-w-0 px-1.5 py-0.5 rounded-md border text-[11px] font-mono font-bold truncate text-center cursor-pointer ${
                  isOversized
                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                    : estVal != null
                      ? 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      : 'border-transparent text-slate-400 hover:border-slate-200'
                }`}
              >
                {estVal != null ? `${estVal}h` : '—'}
              </button>
            );
          })()}
        </td>

        {/* 3. Labels Column (Single-line overflow-hidden so narrowing clips cleanly) */}
        <td className="py-1.5 px-2.5 overflow-hidden align-middle">
          <div
            title={itemLabels.length > 0 ? itemLabels.join(', ') : undefined}
            className="flex items-center gap-1 w-full min-w-0 overflow-hidden whitespace-nowrap"
          >
            {addingLabelIssueId === item.id && canEdit ? (
              <input
                type="text"
                autoFocus
                list={`space-labels-datalist-${space.id}`}
                value={inlineLabelDraft}
                onChange={(e) => setInlineLabelDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleInlineAddLabel(item, inlineLabelDraft);
                  } else if (e.key === 'Escape') {
                    setAddingLabelIssueId(null);
                    setInlineLabelDraft('');
                  }
                }}
                onBlur={() => {
                  void handleInlineAddLabel(item, inlineLabelDraft);
                }}
                placeholder="Nhãn..."
                className="w-full min-w-0 px-1.5 py-0.5 text-[11px] rounded border border-blue-400 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 focus:outline-hidden"
              />
            ) : (
              <>
                <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                  {itemLabels.map((lb) => (
                    <span
                      key={lb}
                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-semibold max-w-[110px] min-w-0 truncate ${getLabelBadgeClass(
                        lb
                      )}`}
                    >
                      <span className="truncate">{lb}</span>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleInlineRemoveLabel(item, lb)}
                          title={`Gỡ ${lb}`}
                          className="opacity-60 hover:opacity-100 cursor-pointer shrink-0"
                        >
                          <X size={9} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setAddingLabelIssueId(item.id);
                      setInlineLabelDraft('');
                    }}
                    title="Thêm nhãn"
                    className="w-5 h-5 shrink-0 rounded inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 opacity-0 group-hover/row:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Plus size={12} />
                  </button>
                )}
              </>
            )}
          </div>
        </td>

        {/* 3. Inline Status (w-full min-w-0 truncate) */}
        <td className="py-1.5 px-2.5 overflow-hidden align-middle">
          <select
            disabled={!canEdit}
            value={sMeta.key}
            title={sMeta.label}
            onChange={(e) =>
              handleInlineUpdate(item, {
                status: e.target.value as CanonicalStatusKey,
              })
            }
            className={`w-full min-w-0 px-2 py-1 rounded-lg border text-[10.5px] font-black uppercase truncate cursor-pointer ${sMeta.badgeCls}`}
          >
            {SPACE_STATUS_COLUMNS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </td>

        {/* 4. Inline Priority (w-full min-w-0 truncate) */}
        <td className="py-1.5 px-2.5 overflow-hidden align-middle">
          <select
            disabled={!canEdit}
            value={pMeta.key}
            title={pMeta.label}
            onChange={(e) =>
              handleInlineUpdate(item, {
                priority: e.target.value as CanonicalPriorityKey,
              })
            }
            className={`w-full min-w-0 px-2 py-1 rounded-lg border text-[10.5px] font-bold truncate cursor-pointer ${pMeta.badgeCls}`}
          >
            {WORK_ITEM_PRIORITIES.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </td>

        {/* 6. Inline Assignee (Smart 8h availability & idle priority) */}
        <td className="py-1.5 px-2.5 overflow-hidden align-middle">
          {(() => {
            const isOversized =
              (wt === 'TASK' || wt === 'BUG') &&
              item.estimated_hours != null &&
              Number(item.estimated_hours) >= 8;
            const rowAssigneeOpts = evaluateAssigneeOptionsForTask(members, capacity, {
              estimatedHours: item.estimated_hours,
              startDateStr: toDateInputStr(item.start_date),
              dueDateStr: toDateInputStr(item.due_date),
              workType: wt,
              currentAssigneeId: item.assignee_id,
              editingIssue: item,
            });
            return (
              <select
                disabled={!canEdit || isOversized}
                value={item.assignee_id || ''}
                title={
                  isOversized
                    ? 'Cần Work Breakdown < 8h trước khi giao nhân viên'
                    : members.find((m) => m.user_id === item.assignee_id)?.full_name ||
                      item.assignee_name ||
                      'Chưa giao'
                }
                onChange={(e) => handleInlineUpdate(item, { assignee_id: e.target.value })}
                className="w-full min-w-0 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium truncate cursor-pointer disabled:opacity-60"
              >
                <option value="">{isOversized ? 'Tách < 8h' : 'Chưa giao'}</option>
                {rowAssigneeOpts.map((opt) => (
                  <option key={opt.user_id} value={opt.user_id} disabled={opt.disabled}>
                    {opt.compactLabel}
                  </option>
                ))}
              </select>
            );
          })()}
        </td>

        {/* 6. Inline Due Date (w-full min-w-0 truncate) */}
        <td className="py-1.5 px-2.5 overflow-hidden align-middle">
          <input
            type="date"
            disabled={!canEdit}
            title={toDateInputStr(item.due_date) || 'Chưa đặt hạn'}
            value={toDateInputStr(item.due_date)}
            onChange={(e) =>
              handleInlineUpdate(item, {
                due_date: e.target.value
                  ? new Date(`${e.target.value}T17:30:00Z`).toISOString()
                  : undefined,
              })
            }
            className="w-full min-w-0 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-mono truncate"
          />
        </td>
      </tr>
    );
  };

  // Recursive renderer for Single-Field and Multi-Field ('All fields') grouped buckets
  const renderGroupedBucketRows = (buckets: NestedGroupBucket[]): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    for (const bucket of buckets) {
      const isCollapsed = collapsedGroupPaths.has(bucket.pathKey);
      const wtMeta =
        bucket.fieldKey === 'WORK_TYPE'
          ? getTypeMeta(bucket.groupKey as CanonicalWorkItemType)
          : null;
      const WtIcon = wtMeta?.icon;

      nodes.push(
        <tr
          key={`grp_${bucket.pathKey}`}
          className="bg-slate-50/95 dark:bg-slate-800/75 border-y border-slate-200/80 dark:border-slate-800"
        >
          <td colSpan={totalCols} className="py-1.5 px-3 overflow-hidden">
            <button
              type="button"
              onClick={() => toggleGroupCollapse(bucket.pathKey)}
              style={{ paddingLeft: `${bucket.depth * 20}px` }}
              className="flex items-center gap-2 text-left cursor-pointer w-full min-w-0 overflow-hidden"
            >
              {isCollapsed ? (
                <ChevronRight size={14} className="text-slate-500 shrink-0" />
              ) : (
                <ChevronDown size={14} className="text-slate-500 shrink-0" />
              )}
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 shrink-0">
                {bucket.fieldLabel}
              </span>
              {WtIcon ? (
                <span
                  title={bucket.valueLabel}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                  <WtIcon size={13} className={wtMeta?.iconColor} />
                  <span>{bucket.valueLabel}</span>
                </span>
              ) : (
                <span
                  title={bucket.valueLabel}
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-bold truncate max-w-md ${
                    bucket.badgeCls ||
                    'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {bucket.valueLabel}
                </span>
              )}
              <span className="px-1.5 py-0.2 rounded-full bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-mono font-bold shrink-0">
                {bucket.totalCount}
              </span>
            </button>
          </td>
        </tr>
      );

      if (!isCollapsed) {
        if (bucket.subGroups.length > 0) {
          nodes.push(...renderGroupedBucketRows(bucket.subGroups));
        } else {
          for (const item of bucket.items) {
            nodes.push(
              renderIssueRow(item, {
                depth: 0,
                rowKeySuffix: bucket.pathKey,
              })
            );
          }
        }
      }
    }
    return nodes;
  };

  const activeGroupOption =
    SINGLE_GROUP_OPTIONS.find((g) => g.key === groupMode) || SINGLE_GROUP_OPTIONS[0];

  return (
    <div className="space-y-3">
      {/* Shared datalist for Space labels quick input */}
      <datalist id={`space-labels-datalist-${space.id}`}>
        {allSpaceLabels.map((lb) => (
          <option key={lb} value={lb} />
        ))}
      </datalist>

      {/* ── LIST TOP CONTROL HUB: 2 SUB-TABS (FILTER & GROUP) ── */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3">
        {/* Top Row: [Filter] & [Group] Sub-Tabs (Dimension-locked) + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            {/* Sub-tab 1: Filter */}
            <button
              type="button"
              onClick={() => setControlTab('filter')}
              title="Filter: Parent, Assignee, Status, Work type, Labels"
              className={`w-32 shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                controlTab === 'filter'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
              }`}
            >
              <Filter size={13} className="shrink-0" />
              <span className="truncate">
                {activeStructuredFilterCount > 0
                  ? `Filter • ${activeStructuredFilterCount}`
                  : 'Filter'}
              </span>
            </button>

            {/* Sub-tab 2: Group */}
            <button
              type="button"
              onClick={() => setControlTab('group')}
              title={`Group: ${activeGroupOption.desc}`}
              className={`w-36 shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                controlTab === 'group'
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
              }`}
            >
              <Layers size={13} className="shrink-0" />
              <span className="truncate">
                {groupMode === 'NONE' ? 'Group' : `Group • ${activeGroupOption.label}`}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {hasCustomColWidths && (
              <button
                type="button"
                onClick={resetAllColumnWidths}
                title="Đặt lại kích thước mặc định cho tất cả các cột"
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Reset cột
              </button>
            )}

            <span className="text-xs text-slate-500 font-mono font-bold inline-flex items-center gap-1.5">
              {loadingServerFilter && <Loader2 size={12} className="animate-spin text-blue-600" />}
              <span>
                {filtered.length}/{issues.length}
              </span>
            </span>

            {canEdit && (
              <button
                type="button"
                onClick={onCreateClick}
                title="Tạo Work Item mới"
                className="w-36 shrink-0 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <Plus size={14} className="shrink-0" />
                <span className="truncate">Tạo mới</span>
              </button>
            )}
          </div>
        </div>

        {/* ── SUB-TAB 1 PANEL: FILTER (Parent / Assignee / Status / Work type / Labels) ── */}
        {controlTab === 'filter' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {/* 1. Parent Filter */}
              <select
                value={filterParent}
                onChange={(e) => setFilterParent(e.target.value)}
                title="Lọc theo Parent"
                className="w-44 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 truncate cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Parent: Tất cả</option>
                <option value="ROOT">Parent: Cấp gốc</option>
                {parentCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.key} • {p.summary}
                  </option>
                ))}
              </select>

              {/* 2. Assignee Filter */}
              <select
                value={filterAssignee}
                onChange={(e) => setFilterAssignee(e.target.value)}
                title="Lọc theo Assignee"
                className="w-44 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 truncate cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Assignee: Tất cả</option>
                <option value="UNASSIGNED">Assignee: Chưa giao</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name}
                  </option>
                ))}
              </select>

              {/* 3. Status Filter */}
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                title="Lọc theo Status"
                className="w-36 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 truncate cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Status: Tất cả</option>
                {SPACE_STATUS_COLUMNS.map((st) => (
                  <option key={st.key} value={st.key}>
                    {st.label}
                  </option>
                ))}
              </select>

              {/* 4. Work Type Filter */}
              <select
                value={filterWorkType}
                onChange={(e) => setFilterWorkType(e.target.value)}
                title="Lọc theo Work type"
                className="w-36 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 truncate cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Work type: Tất cả</option>
                {spaceWorkTypes.map((wt) => (
                  <option key={wt} value={wt}>
                    {wt}
                  </option>
                ))}
              </select>

              {/* 5. Labels Filter */}
              <select
                value={filterLabel}
                onChange={(e) => setFilterLabel(e.target.value)}
                title="Lọc theo Labels"
                className="w-40 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 truncate cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Labels: Tất cả</option>
                <option value="__NO_LABEL__">Labels: Không nhãn</option>
                {allSpaceLabels.map((lb) => (
                  <option key={lb} value={lb}>
                    {lb}
                  </option>
                ))}
              </select>

              {(activeStructuredFilterCount > 0 || queryInput.trim().length > 0) && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  title="Xóa toàn bộ bộ lọc"
                  className="w-24 shrink-0 px-2.5 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <RotateCcw size={12} className="shrink-0" />
                  <span className="truncate">Xóa</span>
                </button>
              )}
            </div>

            {/* Compact JQL / Natural Language Search Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1">
                <div className="absolute left-3 top-1/2 -translate-y-1/2 flex items-center pointer-events-none">
                  {filterRes.mode === 'JQL' ? (
                    <Terminal size={13} className="text-indigo-600 dark:text-indigo-400" />
                  ) : filterRes.mode === 'NL' ? (
                    <Sparkles size={13} className="text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Search size={13} className="text-slate-400" />
                  )}
                </div>
                <input
                  type="text"
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder="Tìm nhanh hoặc nhập JQL..."
                  className="w-full pl-8 pr-20 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-medium focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {queryInput && (
                    <button
                      type="button"
                      onClick={() => setQueryInput('')}
                      className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Xóa tìm kiếm"
                    >
                      <X size={13} />
                    </button>
                  )}
                  {filterRes.mode !== 'ALL' && (
                    <span className="px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                      {filterRes.mode}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {QUICK_QUERY_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setQueryInput(preset.query)}
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-slate-600 dark:text-slate-300 hover:text-blue-600 border border-slate-200/70 dark:border-slate-700 text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {groupMode === 'NONE' && (
                  <div className="flex items-center gap-1.5 ml-2">
                    <button
                      type="button"
                      onClick={() => setCollapsedTreeIds(new Set())}
                      className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                    >
                      Mở hết
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedTreeIds(
                          new Set(
                            issues.filter((i) => getIssueWorkType(i) !== 'BUG').map((i) => i.id)
                          )
                        )
                      }
                      className="text-[11px] font-semibold text-slate-500 hover:underline cursor-pointer"
                    >
                      Thu gọn
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── SUB-TAB 2 PANEL: GROUP (Single Field Options + All Fields Multi-Tier) ── */}
        {controlTab === 'group' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {SINGLE_GROUP_OPTIONS.map((opt) => {
                const active = groupMode === opt.key;
                const isAllFields = opt.key === 'ALL_FIELDS';
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setGroupMode(opt.key);
                      setCollapsedGroupPaths(new Set());
                    }}
                    title={opt.desc}
                    className={`w-28 shrink-0 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center justify-center gap-1 ${
                      active
                        ? isAllFields
                          ? 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white border-indigo-600 shadow-2xs'
                          : 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                        : isAllFields
                          ? 'bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100/70'
                          : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {isAllFields && <Sparkles size={11} className="shrink-0" />}
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeGroupOption.desc}
              </span>

              {groupMode === 'NONE' ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCollapsedTreeIds(new Set())}
                    className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    Mở hết
                  </button>
                  <span className="text-slate-300">•</span>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedTreeIds(
                        new Set(
                          issues.filter((i) => getIssueWorkType(i) !== 'BUG').map((i) => i.id)
                        )
                      )
                    }
                    className="text-[11px] font-semibold text-slate-500 hover:underline cursor-pointer"
                  >
                    Thu gọn
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCollapsedGroupPaths(new Set())}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                  >
                    Mở hết
                  </button>
                  <span className="text-slate-300">•</span>
                  <button
                    type="button"
                    onClick={() => setCollapsedGroupPaths(new Set(allGroupPaths))}
                    className="text-[11px] font-semibold text-slate-500 hover:underline cursor-pointer"
                  >
                    Thu gọn
                  </button>
                </div>
              )}
            </div>

            {groupMode === 'ALL_FIELDS' && (
              <div className="p-2.5 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70 flex flex-wrap items-center gap-1.5">
                {ALL_FIELDS_CHAIN_DEFAULT.map((f, idx) => {
                  const enabled = allFieldsActiveChain.includes(f.key);
                  return (
                    <React.Fragment key={f.key}>
                      <button
                        type="button"
                        onClick={() => toggleAllFieldsChainField(f.key)}
                        title={`Bật/tắt tầng ${f.label}`}
                        className={`w-24 shrink-0 px-2 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer truncate ${
                          enabled
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white/80 dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-700 line-through'
                        }`}
                      >
                        {f.label}
                      </button>
                      {idx < ALL_FIELDS_CHAIN_DEFAULT.length - 1 && (
                        <ArrowRight size={11} className="text-indigo-400 shrink-0" />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bulk Action Bar when multiple rows are selected */}
      {canEdit && selectedIds.length > 0 && (
        <div className="bg-blue-50/90 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 p-2.5 rounded-2xl flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
          <span className="text-xs font-bold text-blue-900 dark:text-blue-200 px-1">
            Đã chọn {selectedIds.length} mục:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkStatus}
              title="Đổi Status hàng loạt"
              onChange={(e) => setBulkStatus(e.target.value)}
              className="w-32 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 truncate"
            >
              <option value="">Status</option>
              {SPACE_STATUS_COLUMNS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>

            <select
              value={bulkPriority}
              title="Đổi Priority hàng loạt"
              onChange={(e) => setBulkPriority(e.target.value)}
              className="w-32 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 truncate"
            >
              <option value="">Priority</option>
              {WORK_ITEM_PRIORITIES.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>

            <select
              value={bulkAssignee}
              title="Đổi Assignee hàng loạt"
              onChange={(e) => setBulkAssignee(e.target.value)}
              className="w-40 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 truncate"
            >
              <option value="__UNCHANGED__">Assignee</option>
              <option value="">Bỏ giao</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name}
                </option>
              ))}
            </select>

            <input
              type="text"
              list={`space-labels-datalist-${space.id}`}
              value={bulkLabelInput}
              onChange={(e) => setBulkLabelInput(e.target.value)}
              placeholder="Gắn nhãn..."
              className="w-32 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900"
            />

            <button
              type="button"
              disabled={isApplyingBulk}
              onClick={handleApplyBulk}
              className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {isApplyingBulk ? 'Lưu...' : 'Áp dụng'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-white/60 cursor-pointer"
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* ── RESIZABLE FIXED-LAYOUT LIST TABLE ── */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table
            style={{ width: `${totalTablePx}px` }}
            className="table-fixed border-collapse text-left text-xs"
          >
            <colgroup>
              {canEdit && <col style={{ width: `${checkboxColWidth}px` }} />}
              {RESIZABLE_COLUMNS.map((col) => (
                <col key={col.key} style={{ width: `${colWidths[col.key]}px` }} />
              ))}
            </colgroup>

            <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 dark:text-slate-400 select-none">
              <tr>
                {canEdit && (
                  <th className="py-2.5 px-2 text-center border-r border-slate-200/60 dark:border-slate-800">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAll}
                      className="rounded cursor-pointer"
                    />
                  </th>
                )}
                {RESIZABLE_COLUMNS.map((col) => {
                  const isActiveResize = resizingCol === col.key;
                  return (
                    <th
                      key={col.key}
                      className="relative py-2.5 px-3 overflow-hidden whitespace-nowrap"
                    >
                      <span className="block truncate pr-2" title={col.label}>
                        {col.label}
                      </span>

                      {/* Draggable Column Resize Handle */}
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        title="Kéo để chỉnh rộng cột (Nhấp đúp để đặt lại)"
                        onPointerDown={(e) => startResizeColumn(e, col.key)}
                        onDoubleClick={() => resetSingleColumnWidth(col.key)}
                        className="group/resizer absolute right-0 top-0 bottom-0 w-2.5 cursor-col-resize flex items-center justify-center z-10 touch-none"
                      >
                        <span
                          className={`w-[2px] rounded-full transition-all ${
                            isActiveResize
                              ? 'h-full bg-blue-600'
                              : 'h-4 bg-slate-200 dark:bg-slate-700 group-hover/resizer:h-full group-hover/resizer:bg-blue-500'
                          }`}
                        />
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={totalCols} className="py-10 text-center text-slate-400 italic">
                    Không có mục nào khớp bộ lọc.
                  </td>
                </tr>
              ) : groupMode === 'NONE' ? (
                treeRows.map((row) =>
                  renderIssueRow(row.issue, {
                    depth: row.depth,
                    hasChildren: row.hasChildren,
                    childCount: row.childCount,
                    isLastSibling: row.isLastSibling,
                    ancestorHasNextSibling: row.ancestorHasNextSibling,
                    showDetachedParentHint: row.showDetachedParentHint,
                  })
                )
              ) : (
                renderGroupedBucketRows(groupedBuckets)
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ── 2. SPACE BACKLOG VIEW (ICON-ONLY WORK TYPE & PLAIN NEUTRAL '+' ACTION) ───
type BacklogGroupMode = 'SPRINT' | 'EPIC' | 'PRIORITY' | 'STATUS';

interface SpaceBacklogViewProps {
  space: JiraProject;
  issues: Issue[];
  sprints: Sprint[];
  members: OrgMemberDetail[];
  canEdit: boolean;
  onSelectIssue: (issue: Issue) => void;
  onIssueUpdated: (updated: Issue) => void;
  onSprintCreated: (sprint: Sprint) => void;
  onSprintUpdated: (sprint: Sprint) => void;
  onCreateClick: () => void;
  onCreateChildItem: (parent: Issue) => void;
  onNotify: (msg: string) => void;
}

export function SpaceBacklogView({
  space,
  issues,
  sprints,
  members,
  canEdit,
  onSelectIssue,
  onIssueUpdated,
  onSprintCreated,
  onSprintUpdated,
  onCreateClick,
  onCreateChildItem,
  onNotify,
}: SpaceBacklogViewProps) {
  const [groupBy, setGroupBy] = useState<BacklogGroupMode>('SPRINT');
  const [creatingSprint, setCreatingSprint] = useState(false);

  const sortedIssues = useMemo(
    () => issues.slice().sort((a, b) => (a.sprint_position || 0) - (b.sprint_position || 0)),
    [issues]
  );

  const issueById = useMemo(() => {
    const map = new Map<string, Issue>();
    for (const it of issues) map.set(it.id, it);
    return map;
  }, [issues]);

  const resolveRootEpicId = useMemo(() => {
    return (issue: Issue): string | null => {
      if (getIssueWorkType(issue) === 'EPIC') return issue.id;
      if (issue.epic_id) return issue.epic_id;
      let cursor: Issue | undefined = issue;
      const visited = new Set<string>();
      while (cursor?.parent_id && !visited.has(cursor.id)) {
        visited.add(cursor.id);
        const parent = issueById.get(cursor.parent_id);
        if (!parent) break;
        if (getIssueWorkType(parent) === 'EPIC') return parent.id;
        if (parent.epic_id) return parent.epic_id;
        cursor = parent;
      }
      return null;
    };
  }, [issueById]);

  const handleCreateSprint = async () => {
    if (!canEdit) return;
    setCreatingSprint(true);
    try {
      const nextNum = sprints.length + 1;
      const sp = await jiraApi.createSprint({
        project_id: space.id,
        name: `${space.key} Sprint ${nextNum}`,
        goal: `Chu kỳ triển khai Sprint ${nextNum}`,
      });
      onSprintCreated(sp);
      onNotify(`Đã tạo ${sp.name}.`);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể tạo Sprint.'));
    } finally {
      setCreatingSprint(false);
    }
  };

  const handleStartOrCompleteSprint = async (sp: Sprint) => {
    if (!canEdit) return;
    try {
      if (sp.status === 'PENDING') {
        const started = await jiraApi.startSprint(sp.id, { goal: sp.goal || undefined });
        onSprintUpdated(started);
        onNotify(`Đã bắt đầu ${started.name}!`);
      } else if (sp.status === 'ACTIVE') {
        const closed = await jiraApi.completeSprint(sp.id, {
          move_incomplete_to_sprint_id: null,
        });
        onSprintUpdated(closed);
        onNotify(`Đã hoàn tất ${closed.name}.`);
      }
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật trạng thái Sprint.'));
    }
  };

  const handleMoveOrder = async (groupItems: Issue[], idx: number, dir: -1 | 1) => {
    if (!canEdit) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= groupItems.length) return;
    const curr = groupItems[idx];
    const swap = groupItems[targetIdx];
    const nextPos =
      dir === -1
        ? Math.max(0, (swap.sprint_position || 1000) - 500)
        : (swap.sprint_position || 1000) + 500;
    try {
      const saved = await jiraApi.reorderIssue(curr.id, {
        sprint_id: curr.sprint_id || 'backlog',
        position: nextPos,
      });
      onIssueUpdated(saved);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể đổi thứ tự Work Item.'));
    }
  };

  const handleAssignSprint = async (issue: Issue, targetSprintId: string) => {
    if (!canEdit) return;
    try {
      const saved = await jiraApi.reorderIssue(issue.id, {
        sprint_id: targetSprintId || 'backlog',
        position: issue.sprint_position || 1000,
      });
      onIssueUpdated(saved);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể chuyển Sprint/Backlog.'));
    }
  };

  const groups = useMemo<
    {
      id: string;
      title: string;
      subtitle?: string;
      sprint?: Sprint;
      epicIssue?: Issue;
      items: Issue[];
    }[]
  >(() => {
    if (groupBy === 'SPRINT') {
      const activeAndPending = sprints.filter((s) => s.status !== 'CLOSED');
      const list: {
        id: string;
        title: string;
        subtitle?: string;
        sprint?: Sprint;
        items: Issue[];
      }[] = activeAndPending.map((sp) => ({
        id: sp.id,
        title: sp.name,
        subtitle: sp.goal ? `${sp.status} • ${sp.goal}` : sp.status,
        sprint: sp,
        items: sortedIssues.filter((i) => i.sprint_id === sp.id),
      }));
      list.push({
        id: 'backlog',
        title: 'Backlog',
        items: sortedIssues.filter(
          (i) => !i.sprint_id || !activeAndPending.some((s) => s.id === i.sprint_id)
        ),
      });
      return list;
    }

    if (groupBy === 'EPIC') {
      const epics = sortedIssues.filter((i) => getIssueWorkType(i) === 'EPIC');
      const list: {
        id: string;
        title: string;
        subtitle?: string;
        epicIssue?: Issue;
        items: Issue[];
      }[] = epics.map((ep) => ({
        id: ep.id,
        title: `${ep.key} • ${ep.summary}`,
        epicIssue: ep,
        items: sortedIssues.filter((i) => i.id !== ep.id && resolveRootEpicId(i) === ep.id),
      }));
      const unlinked = sortedIssues.filter(
        (i) => getIssueWorkType(i) !== 'EPIC' && !resolveRootEpicId(i)
      );
      if (unlinked.length > 0 || epics.length === 0) {
        list.push({
          id: 'no-epic',
          title: 'Chưa gắn Epic',
          items: unlinked,
        });
      }
      return list;
    }

    if (groupBy === 'PRIORITY') {
      return WORK_ITEM_PRIORITIES.map((p) => ({
        id: p.key,
        title: p.label,
        items: sortedIssues.filter((i) => getPriorityMeta(i.priority).key === p.key),
      }));
    }

    return SPACE_STATUS_COLUMNS.map((st) => ({
      id: st.key,
      title: st.label,
      items: sortedIssues.filter((i) => getStatusMeta(i.status).key === st.key),
    }));
  }, [groupBy, sprints, sortedIssues, resolveRootEpicId]);

  return (
    <div className="space-y-4">
      {/* Backlog Controls */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <Layers size={15} className="text-blue-600" />
          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">Backlog</span>
          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as BacklogGroupMode)}
            title="Chế độ gom nhóm Backlog"
            className="w-44 shrink-0 px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 truncate cursor-pointer"
          >
            <option value="SPRINT">Gom theo: Sprint</option>
            <option value="EPIC">Gom theo: Epic</option>
            <option value="PRIORITY">Gom theo: Priority</option>
            <option value="STATUS">Gom theo: Status</option>
          </select>
        </div>

        {canEdit && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={creatingSprint}
              onClick={handleCreateSprint}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              + Sprint
            </button>
            <button
              type="button"
              onClick={onCreateClick}
              className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus size={14} />
              <span>Tạo mới</span>
            </button>
          </div>
        )}
      </div>

      {/* Grouped Containers */}
      <div className="space-y-3.5">
        {groups.map((grp) => (
          <div
            key={grp.id}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden"
          >
            <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h4 className="text-xs font-black text-slate-900 dark:text-white truncate">
                  {grp.title}
                </h4>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0">
                  {grp.items.length}
                </span>
                {grp.subtitle && (
                  <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                    {grp.subtitle}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {canEdit && grp.epicIssue && (
                  <button
                    type="button"
                    onClick={() => onCreateChildItem(grp.epicIssue!)}
                    title={`Create child item (STORY)`}
                    className="w-6 h-6 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <Plus size={14} />
                  </button>
                )}

                {canEdit && grp.sprint && (
                  <button
                    type="button"
                    onClick={() => handleStartOrCompleteSprint(grp.sprint!)}
                    className={`px-3 py-1 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      grp.sprint.status === 'ACTIVE'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-blue-600 hover:bg-blue-700 text-white'
                    }`}
                  >
                    {grp.sprint.status === 'ACTIVE' ? (
                      <>
                        <CheckCircle2 size={13} />
                        <span>Hoàn tất</span>
                      </>
                    ) : (
                      <>
                        <Play size={13} />
                        <span>Bắt đầu</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {grp.items.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-400 italic">Trống.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {grp.items.map((item, idx) => {
                  const wt = getIssueWorkType(item);
                  const tMeta = getTypeMeta(wt);
                  const TIcon = tMeta.icon;
                  const pMeta = getPriorityMeta(item.priority);
                  const sMeta = getStatusMeta(item.status);
                  const mem = members.find((m) => m.user_id === item.assignee_id);
                  const allowedChild = getAllowedChildWorkType(wt);

                  return (
                    <div
                      key={item.id}
                      className="group/brow px-4 py-2 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {canEdit && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveOrder(grp.items, idx, -1)}
                              className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                              title="Đẩy lên"
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === grp.items.length - 1}
                              onClick={() => handleMoveOrder(grp.items, idx, 1)}
                              className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                              title="Đẩy xuống"
                            >
                              <ArrowDown size={12} />
                            </button>
                          </div>
                        )}

                        {/* Icon-only Work Type */}
                        <span
                          title={`Work type: ${wt}`}
                          className="w-5 h-5 inline-flex items-center justify-center shrink-0"
                        >
                          <TIcon size={14} className={tMeta.iconColor} />
                        </span>

                        <button
                          type="button"
                          onClick={() => onSelectIssue(item)}
                          className="font-mono text-[11.5px] font-bold text-slate-500 dark:text-slate-400 hover:text-blue-600 shrink-0 cursor-pointer"
                        >
                          {item.key}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectIssue(item)}
                          className="font-semibold text-slate-800 dark:text-slate-100 hover:text-blue-600 truncate text-left cursor-pointer"
                        >
                          {item.summary}
                        </button>

                        {(item.labels || []).slice(0, 2).map((lb) => (
                          <span
                            key={lb}
                            className={`hidden sm:inline-flex px-1.5 py-0.2 rounded border text-[9.5px] font-semibold ${getLabelBadgeClass(
                              lb
                            )}`}
                          >
                            {lb}
                          </span>
                        ))}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {/* Plain Neutral '+' Button */}
                        {canEdit && (
                          <div className="w-6 h-6 flex items-center justify-center shrink-0">
                            {allowedChild ? (
                              <button
                                type="button"
                                onClick={() => onCreateChildItem(item)}
                                title={`Create child item (${allowedChild})`}
                                className="w-6 h-6 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 opacity-0 group-hover/brow:opacity-100 transition-opacity cursor-pointer"
                              >
                                <Plus size={14} />
                              </button>
                            ) : null}
                          </div>
                        )}

                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${pMeta.badgeCls}`}
                        >
                          {pMeta.label}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-black ${sMeta.badgeCls}`}
                        >
                          {sMeta.shortLabel}
                        </span>
                        <span className="w-28 truncate text-[11px] text-slate-500 text-right">
                          {mem?.full_name || item.assignee_name || 'Chưa giao'}
                        </span>

                        {canEdit && sprints.length > 0 && (
                          <select
                            value={item.sprint_id || ''}
                            title="Chuyển Sprint hoặc Backlog"
                            onChange={(e) => handleAssignSprint(item, e.target.value)}
                            className="w-32 shrink-0 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold truncate cursor-pointer"
                          >
                            <option value="">Backlog</option>
                            {sprints
                              .filter((s) => s.status !== 'CLOSED')
                              .map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                          </select>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
