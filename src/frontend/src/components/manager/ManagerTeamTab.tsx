'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Users,
  UserPlus,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Mail,
  Search,
  Sparkles,
  Plus,
  Loader2,
  Phone,
  Briefcase,
  Check,
  Building2,
  Calendar,
  X,
} from 'lucide-react';
import { MatIcon } from '@/components/ui/MatIcon';
import { organizationAdminApi, invitationApi, jiraApi, OrgMemberDetail, Issue } from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { getErrorMessage } from '@/lib/errors';
import {
  TabPageHeader,
  TAB_ACTION_INPUT,
  TAB_ACTION_PRIMARY,
  TAB_SEGMENT_WRAP,
  TAB_SEGMENT_ITEM_ACTIVE,
  TAB_SEGMENT_ITEM_IDLE,
} from '@/components/ui/TabPageHeader';

interface ManagerTeamTabProps {
  onNotify: (msg: string) => void;
}

export interface EnrichedTeamMember extends OrgMemberDetail {
  workloadStatus: 'OVERLOADED' | 'OPTIMAL' | 'ZERO_TASK';
  activeTasks: number;
  completedTasks: number;
  committedHours: number;
  capacityPercent: number;
  tasksList: string[];
}

export function ManagerTeamTab({ onNotify }: ManagerTeamTabProps) {
  const { user, activeOrganization, updateUser } = useAuthStore();
  const resolvedOrgId =
    activeOrganization?.id ||
    (user as { organization_id?: string } | null)?.organization_id ||
    null;

  const [members, setMembers] = useState<EnrichedTeamMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [capacityFilter, setCapacityFilter] = useState<
    'ALL' | 'OVERLOADED' | 'OPTIMAL' | 'ZERO_TASK'
  >('ALL');

  // Invite Modal State
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteJobTitle, setInviteJobTitle] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [isSubmittingInvite, setIsSubmittingInvite] = useState(false);

  // Quick Task Assignment Modal State
  const [selectedMemberForAssign, setSelectedMemberForAssign] = useState<EnrichedTeamMember | null>(
    null
  );
  const [taskToAssignTitle, setTaskToAssignTitle] = useState('');
  const [taskToAssignDesc, setTaskToAssignDesc] = useState('');
  const [taskToAssignPriority, setTaskToAssignPriority] = useState<
    'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
  >('HIGH');
  const [taskToAssignDueDate, setTaskToAssignDueDate] = useState('');
  const [isSubmittingAssign, setIsSubmittingAssign] = useState(false);

  // Member Detailed View Modal State
  const [selectedMemberForDetails, setSelectedMemberForDetails] =
    useState<EnrichedTeamMember | null>(null);
  const [allDepartmentIssues, setAllDepartmentIssues] = useState<Issue[]>([]);
  const [selectedTaskForDetail, setSelectedTaskForDetail] = useState<Issue | null>(null);

  const loadTeamData = useCallback(async () => {
    setIsLoading(true);
    if (!resolvedOrgId) {
      setIsLoading(false);
      setMembers([]);
      return;
    }
    try {
      const [membersRes, projectsRes] = await Promise.allSettled([
        organizationAdminApi.getMembers(resolvedOrgId),
        jiraApi.getProjects({
          department_id: user?.department_id || undefined,
          organization_id: resolvedOrgId,
        }),
      ]);

      const rawMembers: OrgMemberDetail[] =
        membersRes.status === 'fulfilled' && Array.isArray(membersRes.value)
          ? membersRes.value
          : [];

      // 1. Resolve manager's exact department ID and Name
      const myDeptId =
        user?.department_id ||
        rawMembers.find(
          (m) =>
            (m.user_id === user?.id || m.email === user?.email) &&
            (m.role || '').toUpperCase() === 'MANAGER'
        )?.department_id ||
        rawMembers.find((m) => m.user_id === user?.id || m.email === user?.email)?.department_id ||
        null;

      const myDeptName =
        user?.department_name ||
        rawMembers.find((m) => m.department_id === myDeptId)?.department_name ||
        'Bá»™ Pháº­n Ká»¹ Thuáº­t & CÃ´ng Nghá»‡';

      // Keep AuthStore synchronized if department was unset
      if (myDeptId && (!user?.department_id || !user?.department_name)) {
        updateUser({ department_id: myDeptId, department_name: myDeptName });
      }

      // 2. Strictly isolate subordinate members for manager's department only:
      // Exclude OWNER, ADMIN, other MANAGER, and self. NEVER leak members from other departments!
      const effectiveMembers = rawMembers.filter((m) => {
        const role = (m.role || '').toUpperCase();
        if (role === 'OWNER' || role === 'ADMIN' || role === 'MANAGER') return false;
        if (m.user_id === user?.id || m.email === user?.email) return false;
        if (myDeptId) {
          return m.department_id === myDeptId;
        }
        return false; // Zero leakage if department unresolved
      });

      // Fetch issues from relevant projects to calculate member capacity
      let issues: Issue[] = [];
      if (
        projectsRes.status === 'fulfilled' &&
        Array.isArray(projectsRes.value) &&
        projectsRes.value.length > 0
      ) {
        try {
          const targetProjects = projectsRes.value.filter(
            (p) => p.department_id === myDeptId || p.key === 'ENG' || !p.department_id
          );
          const projectsToQuery = targetProjects.length > 0 ? targetProjects : projectsRes.value;
          const issueLists = await Promise.all(
            projectsToQuery.map((p) => jiraApi.getIssues(p.id).catch(() => []))
          );
          issues = issueLists.flat();
        } catch {
          // ignore
        }
      }
      setAllDepartmentIssues(issues);

      // Enrich members with real active/completed tasks count and capacity percentage
      const enriched: EnrichedTeamMember[] = effectiveMembers.map((m) => {
        const memberIssues = issues.filter((i) => i.assignee_id === m.user_id);
        const activeCount = memberIssues.filter(
          (i) => (i.status || '').toUpperCase() !== 'DONE'
        ).length;
        const completedCount = memberIssues.filter(
          (i) => (i.status || '').toUpperCase() === 'DONE'
        ).length;

        // Fallback to m.tasks_count if issues list is empty
        const effectiveActive = memberIssues.length > 0 ? activeCount : m.tasks_count || 0;

        const committedHours = effectiveActive * 6 + (m.meetings_count || 1) * 2;
        const capPct = Math.min(140, Math.round((committedHours / 40) * 100));

        let status: 'OVERLOADED' | 'OPTIMAL' | 'ZERO_TASK' = 'OPTIMAL';
        if (effectiveActive === 0) status = 'ZERO_TASK';
        else if (capPct > 100 || effectiveActive >= 5) status = 'OVERLOADED';

        const tasksList = memberIssues.map((i) => i.summary).slice(0, 3);

        return {
          ...m,
          workloadStatus: status,
          activeTasks: effectiveActive,
          completedTasks: completedCount,
          committedHours,
          capacityPercent: capPct,
          tasksList,
        };
      });

      setMembers(enriched);
    } catch (err) {
      console.error('Failed to load department team data:', err);
    } finally {
      setIsLoading(false);
    }
  }, [resolvedOrgId, user, updateUser]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (!cancelled) await loadTeamData();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [loadTeamData]);

  // Filtered members by search and capacity filter
  const filtered = useMemo(() => {
    return members.filter((m) => {
      const matchSearch =
        m.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        m.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (m.role || '').toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchSearch) return false;

      if (capacityFilter === 'OVERLOADED') return m.workloadStatus === 'OVERLOADED';
      if (capacityFilter === 'OPTIMAL') return m.workloadStatus === 'OPTIMAL';
      if (capacityFilter === 'ZERO_TASK') return m.workloadStatus === 'ZERO_TASK';
      return true;
    });
  }, [members, searchQuery, capacityFilter]);

  // Team Stats
  const totalActiveTasks = members.reduce((acc, m) => acc + m.activeTasks, 0);
  const zeroTaskCount = members.filter((m) => m.workloadStatus === 'ZERO_TASK').length;
  const optimalCount = members.filter((m) => m.workloadStatus === 'OPTIMAL').length;
  const overloadedCount = members.filter((m) => m.workloadStatus === 'OVERLOADED').length;

  // Invite Member Handler
  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim() || !inviteName.trim()) return;
    if (!resolvedOrgId) {
      onNotify('ChÆ°a chá»n tá»• chá»©c Ä‘ang hoáº¡t Ä‘á»™ng.');
      return;
    }

    setIsSubmittingInvite(true);
    try {
      await invitationApi.create(resolvedOrgId, {
        full_name: inviteName.trim(),
        email: inviteEmail.trim(),
        role_id: 'MEMBER',
        department_id: user?.department_id || undefined,
        job_title: inviteJobTitle.trim() || undefined,
        phone: invitePhone.trim() || undefined,
      });

      onNotify(`ÄÃ£ gá»­i lá»i má»i tham gia phÃ²ng ban tá»›i email: ${inviteEmail}`);
      setIsInviteOpen(false);
      setInviteEmail('');
      setInviteName('');
      setInviteJobTitle('');
      setInvitePhone('');
      await loadTeamData();
    } catch (err: unknown) {
      console.error('Failed to invite department member:', err);
      alert(
        (err as Error)?.message ||
          'KhÃ´ng thá»ƒ gá»­i lá»i má»i. Vui lÃ²ng kiá»ƒm tra láº¡i Ä‘á»‹a chá»‰ email.'
      );
    } finally {
      setIsSubmittingInvite(false);
    }
  };

  // Quick Assign Task Handler
  const handleConfirmAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberForAssign || !taskToAssignTitle.trim()) return;
    if (!resolvedOrgId) {
      onNotify('ChÆ°a chá»n tá»• chá»©c Ä‘ang hoáº¡t Ä‘á»™ng.');
      return;
    }

    setIsSubmittingAssign(true);
    try {
      // Find or get project
      const projects = await jiraApi.getProjects({
        department_id: user?.department_id || undefined,
        organization_id: resolvedOrgId,
      });
      let targetProj =
        projects?.find(
          (p) =>
            p.department_id === user?.department_id ||
            p.key === 'AXM' ||
            p.key === 'AIE' ||
            p.key === 'ENG' ||
            p.key === 'SMA'
        ) || (projects && projects[0] ? projects[0] : null);

      if (!targetProj) {
        // Fallback: create dynamic project key from department name
        const prefix =
          (user?.department_name || 'DEPT')
            .split(' ')
            .map((w) => w[0])
            .join('')
            .replace(/[^A-Za-z0-9]/g, '')
            .slice(0, 3)
            .toUpperCase() || 'AXM';
        const uniqueKey = `${prefix}${Math.floor(10 + Math.random() * 89)}`;

        targetProj = await jiraApi.createProject({
          key: uniqueKey,
          name: user?.department_name || 'Bá»™ Pháº­n Ká»¹ Thuáº­t & CÃ´ng Nghá»‡',
          description:
            'Dá»± Ã¡n quáº£n lÃ½ cÃ´ng viá»‡c vÃ  phÃ¢n bá»• nhiá»‡m vá»¥ cá»§a phÃ²ng ban',
          department_id: user?.department_id || undefined,
          organization_id: resolvedOrgId,
        });
      }

      const assigneeId = selectedMemberForAssign.user_id || selectedMemberForAssign.id;

      await jiraApi.createIssue({
        project_id: targetProj.id,
        summary: taskToAssignTitle.trim(),
        description: taskToAssignDesc.trim() || undefined,
        assignee_id: assigneeId,
        priority: taskToAssignPriority,
        due_date: taskToAssignDueDate ? new Date(taskToAssignDueDate).toISOString() : undefined,
        status: 'TODO',
      });

      onNotify(
        `ÄÃ£ giao nhiá»‡m vá»¥ "${taskToAssignTitle}" cho ${selectedMemberForAssign.full_name} thÃ nh cÃ´ng!`
      );
      setSelectedMemberForAssign(null);
      setTaskToAssignTitle('');
      setTaskToAssignDesc('');
      setTaskToAssignPriority('HIGH');
      setTaskToAssignDueDate('');
      await loadTeamData();
    } catch (err: unknown) {
      console.error('Failed to assign task:', err);
      onNotify(getErrorMessage(err, 'KhÃ´ng thá»ƒ giao viá»‡c. Vui lÃ²ng kiá»ƒm tra láº¡i.'));
    } finally {
      setIsSubmittingAssign(false);
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      <TabPageHeader
        title="NhÃ¢n sá»± phÃ²ng ban"
        subtitle={
          <>
            {members.length} thÃ nh viÃªn Â· {optimalCount} tá»‘i Æ°u Â· {zeroTaskCount} ráº£nh Â·{' '}
            {overloadedCount} quÃ¡ táº£i
          </>
        }
        actions={
          <>
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="TÃ¬m theo tÃªn, email..."
                className={`${TAB_ACTION_INPUT} w-48 sm:w-56`}
              />
            </div>

            <button
              type="button"
              onClick={() => setIsInviteOpen(true)}
              className={TAB_ACTION_PRIMARY}
            >
              <UserPlus size={14} />
              <span>Má»i nhÃ¢n sá»±</span>
            </button>
          </>
        }
        bottomBar={
          <div className="flex items-center overflow-x-auto scrollbar-none">
            <div className={TAB_SEGMENT_WRAP}>
              <button
                type="button"
                onClick={() => setCapacityFilter('ALL')}
                className={`w-28 truncate tabular-nums ${
                  capacityFilter === 'ALL' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                }`}
              >
                Táº¥t cáº£ ({members.length})
              </button>

              <button
                type="button"
                onClick={() => setCapacityFilter('OPTIMAL')}
                className={`w-28 truncate tabular-nums ${
                  capacityFilter === 'OPTIMAL' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                }`}
              >
                Tá»‘i Æ°u ({optimalCount})
              </button>

              <button
                type="button"
                onClick={() => setCapacityFilter('ZERO_TASK')}
                className={`w-28 truncate tabular-nums ${
                  capacityFilter === 'ZERO_TASK' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                }`}
              >
                0 task ({zeroTaskCount})
              </button>

              <button
                type="button"
                onClick={() => setCapacityFilter('OVERLOADED')}
                className={`w-28 truncate tabular-nums ${
                  capacityFilter === 'OVERLOADED' ? TAB_SEGMENT_ITEM_ACTIVE : TAB_SEGMENT_ITEM_IDLE
                }`}
              >
                QuÃ¡ táº£i ({overloadedCount})
              </button>
            </div>
          </div>
        }
      />

      {/* â”€â”€ MEMBER CARDS GRID â”€â”€ */}
      {isLoading ? (
        <div className="p-16 text-center bg-card rounded-2xl border border-border">
          <Loader2 className="w-5 h-5 animate-spin text-primary mx-auto mb-2" />
          <p className="text-xs text-muted-foreground">Äang táº£i danh sÃ¡ch nhÃ¢n sá»±...</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-12 text-center bg-card rounded-2xl border border-border">
          <p className="text-sm font-medium text-muted-foreground">
            KhÃ´ng tÃ¬m tháº¥y nhÃ¢n sá»± phÃ¹ há»£p
          </p>
        </div>
      ) : (
        <div className="axiom-grid-cards">
          {filtered.map((mem) => {
            const isOverloaded = mem.workloadStatus === 'OVERLOADED';
            const isZeroTask = mem.workloadStatus === 'ZERO_TASK';

            return (
              <div
                key={mem.id}
                className={`min-w-0 bg-card rounded-xl border p-3 transition-all hover:border-slate-300 dark:hover:border-slate-700 flex flex-col justify-between ${
                  isOverloaded ? 'border-rose-300/70 dark:border-rose-900/70' : 'border-border'
                }`}
              >
                <div className="min-w-0 space-y-2.5">
                  {/* Top: Avatar, Name & Status */}
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <img
                        src={mem.avatar_url || generateInitialsAvatar(mem.full_name)}
                        alt={mem.full_name}
                        className="w-8 h-8 rounded-lg object-cover border border-border shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <h3
                          className="text-xs font-semibold text-foreground truncate"
                          title={mem.full_name}
                        >
                          {mem.full_name}
                        </h3>
                        <p
                          className="text-[11px] text-muted-foreground truncate"
                          title={mem.job_title || mem.role}
                        >
                          {mem.job_title || (mem.role === 'MEMBER' ? 'ThÃ nh viÃªn' : mem.role)}
                        </p>
                        <p
                          className="text-[10.5px] text-muted-foreground/80 truncate"
                          title={mem.email}
                        >
                          {mem.email}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`w-14 text-center text-[10px] font-semibold py-0.5 rounded-md shrink-0 truncate ${
                        isOverloaded
                          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          : isZeroTask
                            ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                            : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {isOverloaded ? 'QuÃ¡ táº£i' : isZeroTask ? '0 task' : 'Tá»‘i Æ°u'}
                    </span>
                  </div>

                  {/* Minimal Workload Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-muted-foreground">
                        {mem.activeTasks} viá»‡c Â· {mem.meetings_count || 0} há»p
                      </span>
                      <span className="font-mono font-medium text-foreground">
                        {mem.committedHours}h/40h ({mem.capacityPercent}%)
                      </span>
                    </div>

                    <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isOverloaded ? 'bg-rose-500' : isZeroTask ? 'bg-amber-500' : 'bg-primary'
                        }`}
                        style={{ width: `${Math.min(100, mem.capacityPercent)}%` }}
                      />
                    </div>
                  </div>

                  {/* Recent Assigned Tasks (Max 2, ultra-clean) */}
                  <div className="pt-2 border-t border-border/60 min-w-0">
                    {mem.tasksList && mem.tasksList.length > 0 ? (
                      <ul className="space-y-1">
                        {mem.tasksList.slice(0, 2).map((t, idx) => (
                          <li
                            key={idx}
                            className="flex items-center gap-1.5 text-[11px] text-muted-foreground min-w-0"
                          >
                            <span className="w-1 h-1 rounded-full bg-primary shrink-0" />
                            <span className="truncate" title={t}>
                              {t}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[11px] text-muted-foreground/70">
                        ChÆ°a cÃ³ nhiá»‡m vá»¥ Ä‘ang xá»­ lÃ½
                      </p>
                    )}
                  </div>
                </div>

                {/* Bottom Action Buttons (Pinned & Balanced) */}
                <div className="pt-2.5 mt-2.5 border-t border-border/60 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedMemberForDetails(mem)}
                    className="flex-1 py-1.5 rounded-lg text-[11px] font-medium text-foreground bg-muted hover:bg-muted/80 transition-colors cursor-pointer text-center truncate"
                  >
                    Chi tiáº¿t
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMemberForAssign(mem);
                      setTaskToAssignTitle('');
                      setTaskToAssignDesc('');
                      setTaskToAssignPriority('HIGH');
                      setTaskToAssignDueDate('');
                    }}
                    className="flex-1 py-1.5 rounded-lg text-[11px] font-semibold text-primary-foreground bg-primary hover:bg-primary/90 transition-colors cursor-pointer text-center truncate active:scale-[0.98]"
                  >
                    Giao viá»‡c
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* â”€â”€ MODAL CHI TIáº¾T & QUáº¢N LÃ NHÃ‚N Sá»° â”€â”€ */}
      {selectedMemberForDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-[min(calc(100vw-1.5rem),32rem)] p-4 sm:p-5 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-3.5">
                <img
                  src={
                    selectedMemberForDetails.avatar_url ||
                    generateInitialsAvatar(selectedMemberForDetails.full_name)
                  }
                  alt={selectedMemberForDetails.full_name}
                  className="w-14 h-14 rounded-full object-cover ring-2 ring-blue-500/20"
                />
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    {selectedMemberForDetails.full_name}
                  </h3>
                  <p className="text-xs text-blue-600 dark:text-blue-400 font-semibold">
                    {selectedMemberForDetails.job_title ||
                      'Ká»¹ sÆ° Ká»¹ thuáº­t (Software Engineer)'}
                  </p>
                  <p className="text-xs text-slate-400">{selectedMemberForDetails.email}</p>
                  {selectedMemberForDetails.phone && (
                    <p className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
                      <Phone size={11} /> {selectedMemberForDetails.phone}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMemberForDetails(null)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                âœ•
              </button>
            </div>

            {/* Workload Stats */}
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                <div className="text-sm font-extrabold text-blue-600 dark:text-blue-400">
                  {selectedMemberForDetails.activeTasks}
                </div>
                <div className="text-[11px] text-slate-500">Äang Thá»±c Hiá»‡n</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                <div className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                  {selectedMemberForDetails.completedTasks}
                </div>
                <div className="text-[11px] text-slate-500">ÄÃ£ HoÃ n ThÃ nh</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {selectedMemberForDetails.capacityPercent}%
                </div>
                <div className="text-[11px] text-slate-500">Táº£i CÃ´ng Viá»‡c</div>
              </div>
            </div>

            {/* List of Tasks */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Danh SÃ¡ch Nhiá»‡m Vá»¥ ÄÆ°á»£c Giao
                </h4>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMemberForAssign(selectedMemberForDetails);
                    setTaskToAssignTitle('');
                    setTaskToAssignDesc('');
                    setTaskToAssignPriority('HIGH');
                    setTaskToAssignDueDate('');
                    setSelectedMemberForDetails(null);
                  }}
                  className="text-xs font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={12} /> Giao viá»‡c má»›i
                </button>
              </div>

              {allDepartmentIssues.filter((i) => i.assignee_id === selectedMemberForDetails.user_id)
                .length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-center text-xs text-slate-400 italic">
                  NhÃ¢n sá»± nÃ y hiá»‡n chÆ°a cÃ³ nhiá»‡m vá»¥ nÃ o Ä‘Æ°á»£c phÃ¢n bá»•.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {allDepartmentIssues
                    .filter((i) => i.assignee_id === selectedMemberForDetails.user_id)
                    .map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => setSelectedTaskForDetail(task)}
                        className="w-full text-left p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800/80 hover:border-blue-400 dark:hover:border-blue-600 hover:bg-blue-50/40 dark:hover:bg-blue-950/20 flex items-center justify-between gap-3 text-xs cursor-pointer transition-all"
                        title="Nháº¥n Ä‘á»ƒ xem chi tiáº¿t cÃ´ng viá»‡c"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-[10px] font-bold text-blue-600 dark:text-blue-400 mr-2">
                            {task.key}
                          </span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {task.summary}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            task.status === 'DONE'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : task.status === 'IN_PROGRESS'
                                ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {task.status}
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedMemberForDetails(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                ÄÃ³ng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ MODAL CHI TIáº¾T CÃ”NG VIá»†C â”€â”€ */}
      {selectedTaskForDetail && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">
                    {selectedTaskForDetail.key}
                  </span>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {selectedTaskForDetail.status}
                  </span>
                  {selectedTaskForDetail.priority && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300">
                      {selectedTaskForDetail.priority}
                    </span>
                  )}
                </div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                  {selectedTaskForDetail.summary}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTaskForDetail(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="text-[11px] font-bold uppercase text-slate-400 mb-1">MÃ´ táº£</div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                  {selectedTaskForDetail.description?.trim() || 'ChÆ°a cÃ³ mÃ´ táº£ chi tiáº¿t.'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] font-bold uppercase text-slate-400">Dá»± toÃ¡n</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                    {selectedTaskForDetail.estimated_hours
                      ? `${selectedTaskForDetail.estimated_hours}h`
                      : 'â€”'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Háº¡n hoÃ n thÃ nh
                  </div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                    {selectedTaskForDetail.due_date
                      ? new Date(selectedTaskForDetail.due_date).toLocaleDateString('vi-VN')
                      : 'â€”'}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedTaskForDetail(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                ÄÃ³ng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ MODAL GIAO VIá»†C TRá»°C TIáº¾P â”€â”€ */}
      {selectedMemberForAssign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Giao Nhiá»‡m Vá»¥ Cho NhÃ¢n Sá»±
                </h3>
                <p
                  className="text-xs text-blue-600 dark:text-blue-400 font-bold truncate max-w-xs"
                  title={selectedMemberForAssign.email}
                >
                  {selectedMemberForAssign.full_name} ({selectedMemberForAssign.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMemberForAssign(null)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                âœ•
              </button>
            </div>

            <form onSubmit={handleConfirmAssign} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  TÃªn nhiá»‡m vá»¥ cáº§n giao *
                </label>
                <input
                  type="text"
                  required
                  placeholder="VD: NghiÃªn cá»©u phÆ°Æ¡ng Ã¡n tá»‘i Æ°u nÃ©n Ã¢m thanh WebRTC Opus"
                  value={taskToAssignTitle}
                  onChange={(e) => setTaskToAssignTitle(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Má»©c Ä‘á»™ Æ°u tiÃªn
                  </label>
                  <select
                    value={taskToAssignPriority}
                    onChange={(e) =>
                      setTaskToAssignPriority(
                        e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
                      )
                    }
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="CRITICAL">Kháº©n cáº¥p (Critical)</option>
                    <option value="HIGH">Cao (High)</option>
                    <option value="MEDIUM">Trung bÃ¬nh (Medium)</option>
                    <option value="LOW">Tháº¥p (Low)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Háº¡n hoÃ n thÃ nh
                  </label>
                  <input
                    type="date"
                    value={taskToAssignDueDate}
                    onChange={(e) => setTaskToAssignDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  MÃ´ táº£ chi tiáº¿t / HÆ°á»›ng dáº«n
                </label>
                <textarea
                  rows={3}
                  placeholder="Ghi chÃº yÃªu cáº§u ká»¹ thuáº­t hoáº·c káº¿t quáº£ Ä‘áº§u ra cáº§n Ä‘áº¡t Ä‘Æ°á»£c..."
                  value={taskToAssignDesc}
                  onChange={(e) => setTaskToAssignDesc(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedMemberForAssign(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Há»§y Bá»
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAssign}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSubmittingAssign ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Äang giao viá»‡c...</span>
                    </>
                  ) : (
                    <span>XÃ¡c Nháº­n Giao Viá»‡c</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* â”€â”€ MODAL Má»œI NHÃ‚N Sá»° VÃ€O PHÃ’NG BAN â”€â”€ */}
      {isInviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Má»i NhÃ¢n Sá»± VÃ o PhÃ²ng Ban
              </h3>
              <button
                type="button"
                onClick={() => setIsInviteOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                âœ•
              </button>
            </div>

            <form onSubmit={handleInvite} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Há» vÃ  tÃªn nhÃ¢n sá»± *
                </label>
                <input
                  type="text"
                  required
                  placeholder="VD: Nguyá»…n VÄƒn A"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Äá»‹a chá»‰ Email doanh nghiá»‡p *
                </label>
                <input
                  type="email"
                  required
                  placeholder="VD: a.nguyen@axiom.internal"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Vá»‹ trÃ­ chuyÃªn mÃ´n
                  </label>
                  <input
                    type="text"
                    placeholder="VD: AI Engineer"
                    value={inviteJobTitle}
                    onChange={(e) => setInviteJobTitle(e.target.value)}
                    className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Sá»‘ Ä‘iá»‡n thoáº¡i
                  </label>
                  <input
                    type="tel"
                    placeholder="VD: 0912345678"
                    value={invitePhone}
                    onChange={(e) => setInvitePhone(e.target.value)}
                    className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsInviteOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Há»§y Bá»
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingInvite}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSubmittingInvite ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Äang gá»­i lá»i má»i...</span>
                    </>
                  ) : (
                    <span>Gá»­i Lá»i Má»i</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
