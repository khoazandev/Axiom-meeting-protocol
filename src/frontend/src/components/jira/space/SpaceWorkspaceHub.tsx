'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PieChart,
  ListFilter,
  Kanban,
  BarChart3,
  Calendar,
  FileText,
  Layers,
  Plus,
  Shield,
  RefreshCw,
  Loader2,
  FolderKanban,
  Star,
} from 'lucide-react';
import {
  Department,
  Issue,
  JiraProject,
  OrgMemberDetail,
  SpaceCapacityResponse,
  Sprint,
  UnscheduledItem,
  departmentApi,
  jiraApi,
  organizationAdminApi,
} from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { getErrorMessage } from '@/lib/errors';
import { CanonicalStatusKey, SPACE_VISIBILITY_META, SpaceSubTabKey } from './spaceConstants';
import {
  CreateSpaceModal,
  CreateWorkItemModal,
  SpacePermissionsModal,
  WorkItemDetailModal,
} from './SpaceModals';
import { SpaceBoardView, SpaceSummaryView } from './SpaceSummaryAndBoardViews';
import { SpaceBacklogView, SpaceListView } from './SpaceListAndBacklogViews';
import {
  SpaceCalendarView,
  SpaceDocsView,
  SpaceTimelineView,
} from './SpaceTimelineCalendarDocsViews';
import {
  TabPageHeader,
  TAB_ACTION_ICON,
  TAB_ACTION_PRIMARY,
  TAB_ACTION_SECONDARY,
  TAB_ACTION_SELECT,
  TAB_SEGMENT_WRAP,
  TAB_SEGMENT_ITEM_ACTIVE,
  TAB_SEGMENT_ITEM_IDLE,
} from '@/components/ui/TabPageHeader';

export interface SpaceWorkspaceHubProps {
  orgId?: string | null;
  initialSubTab?: SpaceSubTabKey;
  preloadedDepartments?: Department[];
  preloadedMembers?: OrgMemberDetail[];
  onNotify: (msg: string) => void;
  onRefreshExternal?: () => void;
}

const SPACE_SUB_TABS: {
  id: SpaceSubTabKey;
  label: string;
  icon: React.ElementType;
}[] = [
  { id: 'summary', label: 'Summary', icon: PieChart },
  { id: 'list', label: 'List', icon: ListFilter },
  { id: 'board', label: 'Kanban Board', icon: Kanban },
  { id: 'timeline', label: 'Timeline', icon: BarChart3 },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'docs', label: 'Docs', icon: FileText },
  { id: 'backlog', label: 'Backlog', icon: Layers },
];

export function SpaceWorkspaceHub({
  orgId: explicitOrgId,
  initialSubTab,
  preloadedDepartments,
  preloadedMembers,
  onNotify,
  onRefreshExternal,
}: SpaceWorkspaceHubProps) {
  const { user, activeOrganization } = useAuthStore();
  const resolvedOrgId =
    explicitOrgId ||
    activeOrganization?.id ||
    (user as { organization_id?: string } | null)?.organization_id ||
    null;

  const userDepartmentId = (user as { department_id?: string } | null)?.department_id || null;

  // Organization Context
  const [fetchedDepartments, setFetchedDepartments] = useState<Department[]>([]);
  const [fetchedMembers, setFetchedMembers] = useState<OrgMemberDetail[]>([]);
  const hasPreloadedDepts = Boolean(preloadedDepartments && preloadedDepartments.length > 0);
  const hasPreloadedMembers = Boolean(preloadedMembers && preloadedMembers.length > 0);
  const departments: Department[] = hasPreloadedDepts
    ? (preloadedDepartments as Department[])
    : fetchedDepartments;
  const members: OrgMemberDetail[] = hasPreloadedMembers
    ? (preloadedMembers as OrgMemberDetail[])
    : fetchedMembers;

  // Spaces & Active Space Data
  const [spaces, setSpaces] = useState<JiraProject[]>([]);
  const [starredIds, setStarredIds] = useState<string[]>([]);
  const [activeSpaceId, setActiveSpaceId] = useState<string>('');
  const [activeSubTab, setActiveSubTab] = useState<SpaceSubTabKey>(initialSubTab || 'board');

  // Sync with the initialSubTab prop (adjust during render, no effect)
  const [prevInitialSubTab, setPrevInitialSubTab] = useState(initialSubTab);
  if (initialSubTab !== prevInitialSubTab) {
    setPrevInitialSubTab(initialSubTab);
    if (initialSubTab) setActiveSubTab(initialSubTab);
  }

  // Restore the sub tab from the URL after mount (browser-only, avoids hydration mismatch)
  useEffect(() => {
    if (initialSubTab) return;
    const timer = setTimeout(() => {
      const urlSubTab = new URLSearchParams(window.location.search).get('spaceTab');
      if (urlSubTab && SPACE_SUB_TABS.some((t) => t.id === urlSubTab)) {
        setActiveSubTab(urlSubTab as SpaceSubTabKey);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [initialSubTab]);

  const [issues, setIssues] = useState<Issue[]>([]);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [spaceCapacity, setSpaceCapacity] = useState<SpaceCapacityResponse | null>(null);
  const [unscheduledItems, setUnscheduledItems] = useState<UnscheduledItem[]>([]);
  const [loadingUnscheduled, setLoadingUnscheduled] = useState(false);
  const [loadingSpaces, setLoadingSpaces] = useState(true);
  const [loadingSpaceData, setLoadingSpaceData] = useState(false);

  // Modals
  const [showCreateSpace, setShowCreateSpace] = useState(false);
  const [showPermissions, setShowPermissions] = useState(false);
  const [createItemModalState, setCreateItemModalState] = useState<{
    open: boolean;
    parentIssue?: Issue | null;
    defaultStatus?: CanonicalStatusKey;
    defaultDateStr?: string;
  }>({ open: false });
  const [selectedIssue, setSelectedIssue] = useState<Issue | null>(null);

  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  });

  // Load org departments & members once per orgId if not preloaded
  useEffect(() => {
    if (!resolvedOrgId) return;
    let ignore = false;
    if (!hasPreloadedDepts) {
      departmentApi
        .list(resolvedOrgId)
        .then((d) => {
          if (!ignore) setFetchedDepartments(d || []);
        })
        .catch(() => {});
    }
    if (!hasPreloadedMembers) {
      organizationAdminApi
        .getMembers(resolvedOrgId)
        .then((m) => {
          if (!ignore) setFetchedMembers(m || []);
        })
        .catch(() => {});
    }
    return () => {
      ignore = true;
    };
  }, [resolvedOrgId, hasPreloadedDepts, hasPreloadedMembers]);

  const loadSpacesList = useCallback(
    async (preferredSpaceId?: string, showSpinner = true) => {
      if (showSpinner) setLoadingSpaces(true);
      try {
        const [projList, starredRes] = await Promise.all([
          jiraApi.getProjects(resolvedOrgId ? { organization_id: resolvedOrgId } : undefined),
          jiraApi.getStarredProjects().catch(() => ({ starred_project_ids: [] })),
        ]);
        const list = projList || [];
        setSpaces(list);
        setStarredIds(starredRes?.starred_project_ids || []);

        setActiveSpaceId((prev) => {
          if (preferredSpaceId && list.some((s) => s.id === preferredSpaceId)) {
            return preferredSpaceId;
          }
          if (prev && list.some((s) => s.id === prev)) {
            return prev;
          }
          return list[0]?.id || '';
        });
      } catch (err) {
        onNotifyRef.current(getErrorMessage(err, 'Không thể tải danh sách Spaces.'));
      } finally {
        if (showSpinner) setLoadingSpaces(false);
      }
    },
    [resolvedOrgId]
  );

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      await loadSpacesList();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [loadSpacesList]);

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === activeSpaceId) || null,
    [spaces, activeSpaceId]
  );

  const loadUnscheduledItems = useCallback(async () => {
    setLoadingUnscheduled(true);
    try {
      const list = await jiraApi.getUnscheduledItems({
        organization_id: resolvedOrgId || undefined,
        project_id: activeSpaceId || undefined,
      });
      setUnscheduledItems(list || []);
    } catch {
      // Non-blocking if user has no meetings yet
    } finally {
      setLoadingUnscheduled(false);
    }
  }, [resolvedOrgId, activeSpaceId]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      await loadUnscheduledItems();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [loadUnscheduledItems]);

  const refreshSpaceCapacity = useCallback(async (spaceId: string) => {
    if (!spaceId) {
      setSpaceCapacity(null);
      return;
    }
    try {
      const cap = await jiraApi.getProjectCapacity(spaceId);
      setSpaceCapacity(cap);
    } catch {
      // Non-blocking fallback
    }
  }, []);

  const loadActiveSpaceItems = useCallback(async (spaceId: string) => {
    if (!spaceId) {
      setIssues([]);
      setSprints([]);
      setSpaceCapacity(null);
      return;
    }
    setLoadingSpaceData(true);
    try {
      const [issueList, sprintList, capRes] = await Promise.all([
        jiraApi.getIssues(spaceId),
        jiraApi.getSprints(spaceId).catch(() => []),
        jiraApi.getProjectCapacity(spaceId).catch(() => null),
      ]);
      setIssues(issueList || []);
      setSprints(sprintList || []);
      setSpaceCapacity(capRes);
    } catch (err) {
      console.error('Failed to load space items:', err);
    } finally {
      setLoadingSpaceData(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (activeSpace?.id) {
        await loadActiveSpaceItems(activeSpace.id);
      } else {
        setIssues([]);
        setSprints([]);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeSpace?.id, loadActiveSpaceItems]);

  // Effective edit & admin rights inside active Space
  const spaceRole = (activeSpace?.current_user_space_role || '').toUpperCase();
  const isOrgUpper = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const canManageSpace =
    Boolean(activeSpace) &&
    (spaceRole === 'SPACE_ADMIN' || isOrgUpper || activeSpace?.created_by_id === user?.id);
  const canManageRoster = canManageSpace || (Boolean(activeSpace) && user?.role === 'MANAGER');
  const canEditItems =
    Boolean(activeSpace) &&
    spaceRole !== 'VIEWER' &&
    (spaceRole === 'SPACE_ADMIN' ||
      spaceRole === 'EDITOR' ||
      isOrgUpper ||
      user?.role === 'MANAGER');

  const toggleStar = async (spaceId: string) => {
    const isStarred = starredIds.includes(spaceId);
    try {
      if (isStarred) {
        const res = await jiraApi.unstarProject(spaceId);
        setStarredIds(res.starred_project_ids || []);
      } else {
        const res = await jiraApi.starProject(spaceId);
        setStarredIds(res.starred_project_ids || []);
      }
    } catch {
      // Ignore transient star error
    }
  };

  const mergeLabelsIntoSpace = useCallback((spaceId: string, incoming?: string[]) => {
    if (!spaceId || !incoming || incoming.length === 0) return;
    setSpaces((prev) =>
      prev.map((s) => {
        if (s.id !== spaceId) return s;
        const nextSet = new Set([...(s.labels || []), ...incoming.filter(Boolean)]);
        return { ...s, labels: Array.from(nextSet) };
      })
    );
  }, []);

  const handleOpenCreateChildItem = useCallback((parent: Issue) => {
    setSelectedIssue(null);
    setCreateItemModalState({ open: true, parentIssue: parent });
  }, []);

  const handleIssueUpdated = (updated: Issue) => {
    setIssues((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    if (activeSpace?.id) {
      if (updated.labels?.length) {
        mergeLabelsIntoSpace(activeSpace.id, updated.labels);
      }
      void refreshSpaceCapacity(activeSpace.id);
    }
    onRefreshExternal?.();
  };

  const handleIssuesBulkUpdated = (updatedList: Issue[]) => {
    const map = new Map(updatedList.map((u) => [u.id, u]));
    setIssues((prev) => prev.map((it) => map.get(it.id) || it));
    if (activeSpace?.id) {
      const collected = updatedList.flatMap((u) => u.labels || []);
      if (collected.length > 0) {
        mergeLabelsIntoSpace(activeSpace.id, collected);
      }
      void refreshSpaceCapacity(activeSpace.id);
    }
    onRefreshExternal?.();
  };

  const visibilityInfo = useMemo(() => {
    const vis = (activeSpace?.visibility || 'ORGANIZATION').toUpperCase();
    return SPACE_VISIBILITY_META.find((v) => v.key === vis) || SPACE_VISIBILITY_META[2];
  }, [activeSpace?.visibility]);

  const VisIcon = visibilityInfo.icon;

  return (
    <div className="space-y-4">
      {/* ── UNIFIED SPACE HEADER & SUB-TABS ── */}
      <TabPageHeader
        title="Không gian công việc"
        subtitle={
          activeSpace ? `${visibilityInfo.shortLabel} · ${spaceRole || 'MEMBER'}` : 'Chưa có Space'
        }
        actions={
          <>
            <select
              value={activeSpaceId}
              onChange={(e) => setActiveSpaceId(e.target.value)}
              disabled={spaces.length === 0}
              title={activeSpace ? `${activeSpace.key} — ${activeSpace.name}` : 'Chọn Space'}
              className={`${TAB_ACTION_SELECT} w-full sm:w-52 shrink-0 truncate font-semibold`}
            >
              {spaces.length === 0 ? (
                <option value="">Chưa có Space nào</option>
              ) : (
                spaces.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    [{sp.key}] {sp.name}
                  </option>
                ))
              )}
            </select>

            {activeSpace && (
              <button
                type="button"
                onClick={() => toggleStar(activeSpace.id)}
                title="Ghim Space yêu thích"
                className={`${TAB_ACTION_ICON} ${
                  starredIds.includes(activeSpace.id)
                    ? 'border-amber-500/40 text-amber-500 bg-amber-500/10'
                    : ''
                }`}
              >
                <Star
                  size={14}
                  className={starredIds.includes(activeSpace.id) ? 'fill-amber-400' : ''}
                />
              </button>
            )}

            {activeSpace && (
              <button
                type="button"
                onClick={() => {
                  void loadActiveSpaceItems(activeSpace.id);
                  void loadUnscheduledItems();
                }}
                className={TAB_ACTION_ICON}
                title="Làm mới Space"
              >
                <RefreshCw size={14} className={loadingSpaceData ? 'animate-spin' : ''} />
              </button>
            )}

            {activeSpace && (
              <button
                type="button"
                onClick={() => setShowPermissions(true)}
                className={TAB_ACTION_SECONDARY}
                title="Phân quyền Space"
              >
                Phân quyền
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowCreateSpace(true)}
              className={TAB_ACTION_SECONDARY}
            >
              + Space mới
            </button>

            {activeSpace && canEditItems && (
              <button
                type="button"
                onClick={() => setCreateItemModalState({ open: true })}
                className={TAB_ACTION_PRIMARY}
              >
                <Plus size={14} />
                <span>Tạo việc</span>
              </button>
            )}
          </>
        }
        bottomBar={
          activeSpace ? (
            <div className="flex items-center overflow-x-auto scrollbar-none">
              <div className={TAB_SEGMENT_WRAP}>
                {SPACE_SUB_TABS.map((tab) => {
                  const active = activeSubTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveSubTab(tab.id)}
                      className={active ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE}
                    >
                      <span>{tab.label}</span>
                      {tab.id === 'calendar' && unscheduledItems.length > 0 && (
                        <span
                          title={`${unscheduledItems.length} mục chờ lên lịch`}
                          className="font-mono text-[10px] opacity-85"
                        >
                          ({unscheduledItems.length})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : undefined
        }
      />

      {/* ── ACTIVE SPACE BODY ── */}
      {loadingSpaces ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 py-20 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 size={24} className="animate-spin text-blue-600" />
          <span className="text-xs font-semibold">Đang tải không gian làm việc Space...</span>
        </div>
      ) : !activeSpace ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 py-16 px-4 text-center space-y-3">
          <FolderKanban size={36} className="text-blue-600 mx-auto" />
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              Khởi Tạo Space Đầu Tiên Của Bạn
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tạo các Space dự án với mã Key tự động từ chữ cái đầu, phân quyền truy cập và quản lý
              trọn vẹn qua 7 góc nhìn: Summary, List (JQL/NL), Kanban Board, Timeline, Calendar,
              Docs và Backlog.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateSpace(true)}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Plus size={15} />
            <span>Khởi tạo Space ngay</span>
          </button>
        </div>
      ) : (
        <>
          {activeSubTab === 'summary' && (
            <SpaceSummaryView
              space={activeSpace}
              issues={issues}
              members={members}
              capacity={spaceCapacity}
              canManageRoster={canManageRoster}
              onSelectIssue={(it) => setSelectedIssue(it)}
              onJumpToBoard={() => setActiveSubTab('board')}
              onRosterChanged={() => {
                void loadActiveSpaceItems(activeSpace.id);
              }}
              onNotify={onNotify}
            />
          )}

          {activeSubTab === 'list' && (
            <SpaceListView
              space={activeSpace}
              issues={issues}
              sprints={sprints}
              members={members}
              capacity={spaceCapacity}
              currentUserId={user?.id}
              canEdit={canEditItems}
              onSelectIssue={(it) => setSelectedIssue(it)}
              onIssueUpdated={handleIssueUpdated}
              onIssuesBulkUpdated={handleIssuesBulkUpdated}
              onCreateClick={() => setCreateItemModalState({ open: true })}
              onCreateChildItem={handleOpenCreateChildItem}
              onSpaceLabelsAdded={(lbs) => mergeLabelsIntoSpace(activeSpace.id, lbs)}
              onNotify={onNotify}
            />
          )}

          {activeSubTab === 'board' && (
            <SpaceBoardView
              space={activeSpace}
              issues={issues}
              members={members}
              canEdit={canEditItems}
              onSelectIssue={(it) => setSelectedIssue(it)}
              onIssueUpdated={handleIssueUpdated}
              onOpenCreateForStatus={(st) =>
                setCreateItemModalState({ open: true, defaultStatus: st })
              }
              onCreateChildItem={handleOpenCreateChildItem}
              onNotify={onNotify}
            />
          )}

          {activeSubTab === 'timeline' && (
            <SpaceTimelineView
              space={activeSpace}
              issues={issues}
              members={members}
              capacity={spaceCapacity}
              canEdit={canEditItems}
              canManageRoster={canManageRoster}
              onSelectIssue={(it) => setSelectedIssue(it)}
              onIssueUpdated={handleIssueUpdated}
              onBaselineReset={(updatedSpace) => {
                setSpaces((prev) => prev.map((s) => (s.id === updatedSpace.id ? updatedSpace : s)));
                void refreshSpaceCapacity(updatedSpace.id);
              }}
              onCreateClick={() => setCreateItemModalState({ open: true })}
              onNotify={onNotify}
            />
          )}

          {activeSubTab === 'calendar' && (
            <SpaceCalendarView
              space={activeSpace}
              issues={issues}
              members={members}
              capacity={spaceCapacity}
              unscheduledItems={unscheduledItems}
              loadingUnscheduled={loadingUnscheduled}
              currentUserId={user?.id}
              canEdit={canEditItems}
              onSelectIssue={(it) => setSelectedIssue(it)}
              onCreateOnDate={(dateStr) =>
                setCreateItemModalState({ open: true, defaultDateStr: dateStr })
              }
              onScheduledIssuesCreated={(unscheduledId, createdList) => {
                setUnscheduledItems((prev) => prev.filter((u) => u.id !== unscheduledId));
                setIssues((prev) => {
                  const existingIds = new Set(prev.map((x) => x.id));
                  const appended = createdList.filter((c) => !existingIds.has(c.id));
                  return [...prev, ...appended];
                });
                void refreshSpaceCapacity(activeSpace.id);
                void loadSpacesList(activeSpace.id, false);
                onRefreshExternal?.();
              }}
              onDismissUnscheduledItem={(unscheduledId) => {
                setUnscheduledItems((prev) => prev.filter((u) => u.id !== unscheduledId));
              }}
              onRefreshUnscheduled={() => {
                void loadUnscheduledItems();
              }}
              onNotify={onNotify}
            />
          )}

          {activeSubTab === 'docs' && (
            <SpaceDocsView space={activeSpace} canEdit={canEditItems} onNotify={onNotify} />
          )}

          {activeSubTab === 'backlog' && (
            <SpaceBacklogView
              space={activeSpace}
              issues={issues}
              sprints={sprints}
              members={members}
              canEdit={canEditItems}
              onSelectIssue={(it) => setSelectedIssue(it)}
              onIssueUpdated={handleIssueUpdated}
              onSprintCreated={(sp) => setSprints((prev) => [...prev, sp])}
              onSprintUpdated={(sp) =>
                setSprints((prev) => prev.map((x) => (x.id === sp.id ? sp : x)))
              }
              onCreateClick={() => setCreateItemModalState({ open: true })}
              onCreateChildItem={handleOpenCreateChildItem}
              onNotify={onNotify}
            />
          )}
        </>
      )}

      {/* ── MODALS ── */}
      {showCreateSpace && (
        <CreateSpaceModal
          orgId={resolvedOrgId}
          defaultDepartmentId={userDepartmentId}
          departments={departments}
          orgMembers={members}
          currentUserId={user?.id}
          onClose={() => setShowCreateSpace(false)}
          onCreated={(created) => {
            setSpaces((prev) => [...prev, created]);
            setActiveSpaceId(created.id);
            setShowCreateSpace(false);
            onRefreshExternal?.();
          }}
          onNotify={onNotify}
        />
      )}

      {showPermissions && activeSpace && (
        <SpacePermissionsModal
          space={activeSpace}
          departments={departments}
          orgMembers={members}
          canManage={canManageRoster}
          onClose={() => setShowPermissions(false)}
          onUpdated={(updated) => {
            setSpaces((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
            void refreshSpaceCapacity(updated.id);
          }}
          onDeleted={(deletedId) => {
            const remaining = spaces.filter((s) => s.id !== deletedId);
            setSpaces(remaining);
            setActiveSpaceId(remaining[0]?.id || '');
            onRefreshExternal?.();
          }}
          onNotify={onNotify}
        />
      )}

      {createItemModalState.open && activeSpace && (
        <CreateWorkItemModal
          space={activeSpace}
          existingIssues={issues}
          sprints={sprints}
          members={members}
          capacity={spaceCapacity}
          parentIssue={createItemModalState.parentIssue}
          defaultStatus={createItemModalState.defaultStatus}
          defaultDateStr={createItemModalState.defaultDateStr}
          onClose={() => setCreateItemModalState({ open: false })}
          onCreated={(created, newLabels) => {
            setIssues((prev) => [...prev, created]);
            setSpaces((prev) =>
              prev.map((s) => {
                if (s.id !== activeSpace.id) return s;
                const mergedLabels = Array.from(
                  new Set([...(s.labels || []), ...(newLabels || []), ...(created.labels || [])])
                );
                return {
                  ...s,
                  labels: mergedLabels,
                  issue_counter: Math.max(s.issue_counter + 1, issues.length + 1),
                };
              })
            );
            setCreateItemModalState({ open: false });
            void refreshSpaceCapacity(activeSpace.id);
            void loadSpacesList(activeSpace.id, false);
            onRefreshExternal?.();
          }}
          onNotify={onNotify}
        />
      )}

      {selectedIssue && (
        <WorkItemDetailModal
          key={selectedIssue.id}
          issue={selectedIssue}
          onSelectIssue={(targetIssue) => setSelectedIssue(targetIssue)}
          spaceLabels={activeSpace?.labels || []}
          allIssues={issues}
          sprints={sprints}
          members={members}
          capacity={spaceCapacity}
          canEdit={canEditItems}
          canManageRoster={canManageRoster}
          onClose={() => setSelectedIssue(null)}
          onUpdated={(updated) => {
            handleIssueUpdated(updated);
            setSelectedIssue(null);
          }}
          onBreakdownCompleted={(originalId, splitList) => {
            setIssues((prev) => {
              const first = splitList[0];
              const extras = splitList.slice(1);
              return [...prev.map((x) => (x.id === originalId && first ? first : x)), ...extras];
            });
            setSelectedIssue(null);
            if (activeSpace?.id) {
              void refreshSpaceCapacity(activeSpace.id);
            }
            onRefreshExternal?.();
          }}
          onDeleted={(deletedId) => {
            setIssues((prev) => prev.filter((i) => i.id !== deletedId));
            setSelectedIssue(null);
            if (activeSpace?.id) {
              void refreshSpaceCapacity(activeSpace.id);
            }
            void loadUnscheduledItems();
            onRefreshExternal?.();
          }}
          onCreateChild={handleOpenCreateChildItem}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
