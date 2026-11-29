'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Search,
  CheckCircle2,
  Sparkles,
  CheckSquare,
  Square,
  Trash2,
  Loader2,
  Calendar,
  Building2,
  Paperclip,
  FileText,
  Download,
} from 'lucide-react';
import { jiraApi, JiraProject, OrgMemberDetail, Department, IssueAttachment } from '@/lib/api';
import { generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { getErrorMessage } from '@/lib/errors';

type OwnerTaskStatusKey = 'TODO' | 'IN_PROGRESS' | 'IN_PREVIEW' | 'DONE';
type OwnerTaskPriorityKey = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

interface SubtaskItem {
  id: string;
  title: string;
  isCompleted: boolean;
}

interface OwnerKanbanTask {
  id: string;
  projectId: string;
  projectKey: string;
  key: string;
  title: string;
  description: string;
  status: OwnerTaskStatusKey;
  priority: OwnerTaskPriorityKey;
  departmentId: string | null;
  departmentName: string;
  assigneeId: string | null;
  assigneeName: string;
  assigneeAvatar: string;
  assigneeRole: string;
  dueDate?: string | null;
  subtasks: SubtaskItem[];
}

const KANBAN_COLUMNS: {
  key: OwnerTaskStatusKey;
  label: string;
  dotColor: string;
  headerBg: string;
}[] = [
  {
    key: 'TODO',
    label: 'Todo',
    dotColor: 'bg-slate-400',
    headerBg: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
  },
  {
    key: 'IN_PROGRESS',
    label: 'In Progress',
    dotColor: 'bg-blue-500',
    headerBg: 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300',
  },
  {
    key: 'IN_PREVIEW',
    label: 'Review',
    dotColor: 'bg-amber-500',
    headerBg: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
  },
  {
    key: 'DONE',
    label: 'Done',
    dotColor: 'bg-emerald-500',
    headerBg: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
  },
];

interface OwnerJiraWorkspaceTabProps {
  orgId: string;
  departments: Department[];
  members: OrgMemberDetail[];
  onNotify: (msg: string) => void;
  onRefresh?: () => void;
}

export function OwnerJiraWorkspaceTab({
  orgId,
  departments,
  members,
  onNotify,
  onRefresh,
}: OwnerJiraWorkspaceTabProps) {
  const [projects, setProjects] = useState<JiraProject[]>([]);
  const [tasks, setTasks] = useState<OwnerKanbanTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('ALL');
  const [selectedAssigneeFilter, setSelectedAssigneeFilter] = useState('ALL');

  // Drag State
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [draggedOverCol, setDraggedOverCol] = useState<OwnerTaskStatusKey | null>(null);

  // Selected Task Details Modal
  const [selectedTask, setSelectedTask] = useState<OwnerKanbanTask | null>(null);
  const [newSubtaskInput, setNewSubtaskInput] = useState('');
  const [taskAttachments, setTaskAttachments] = useState<IssueAttachment[]>([]);

  // Create / Assign Task Modal for Owner
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskDeptId, setNewTaskDeptId] = useState(departments[0]?.id || '');
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<OwnerTaskPriorityKey>('HIGH');
  const [newTaskDueDate, setNewTaskDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 5);
    return d.toISOString().slice(0, 10);
  });
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  useEffect(() => {
    if (orgId) {
      void loadAllOrgTasks(true);
    }
  }, [orgId, departments.length, members.length]);

  useEffect(() => {
    if (!selectedTask?.id) {
      setTaskAttachments([]);
      return;
    }
    jiraApi
      .getAttachments(selectedTask.id)
      .then((list) => setTaskAttachments(list || []))
      .catch(() => setTaskAttachments([]));
  }, [selectedTask?.id]);

  const parseSubtasks = (
    taskId: string,
    desc?: string | null,
    serverSubs?: any[]
  ): SubtaskItem[] => {
    if (Array.isArray(serverSubs) && serverSubs.length > 0) {
      return serverSubs.map((st) => ({
        id: st.id,
        title: st.summary || st.title || 'Subtask',
        isCompleted: (st.status || '').toUpperCase() === 'DONE',
      }));
    }
    if (desc && desc.includes('- [')) {
      const items: SubtaskItem[] = [];
      desc.split('\n').forEach((line, idx) => {
        const m = line.match(/^-\s*\[([ xX])\]\s*(.+)$/);
        if (m) {
          items.push({
            id: `sub-${taskId}-${idx}`,
            title: m[2].trim(),
            isCompleted: m[1].toLowerCase() === 'x',
          });
        }
      });
      return items;
    }
    return [];
  };

  const loadAllOrgTasks = async (showSpinner = true) => {
    if (showSpinner) setIsLoading(true);
    try {
      const orgProjects = await jiraApi.getProjects({ organization_id: orgId });
      const nonMeetingProjects = (orgProjects || []).filter((p) => !p.meeting_id);
      const effectiveProjects =
        nonMeetingProjects.length > 0 ? nonMeetingProjects : orgProjects || [];
      setProjects(effectiveProjects);

      const issueLists = await Promise.all(
        effectiveProjects.map(async (proj) => {
          try {
            const list = await jiraApi.getIssues(proj.id);
            return (list || []).map((iss) => ({ iss, proj }));
          } catch {
            return [];
          }
        })
      );

      const flat = issueLists
        .flat()
        .filter(({ iss }) => !iss.parent_id && (iss.type || '').toUpperCase() !== 'SUBTASK');

      const mapped: OwnerKanbanTask[] = flat.map(({ iss, proj }) => {
        const rawSt = (iss.status || 'TODO').toUpperCase();
        const st: OwnerTaskStatusKey =
          rawSt === 'DONE'
            ? 'DONE'
            : rawSt === 'IN_REVIEW' || rawSt === 'IN_PREVIEW'
              ? 'IN_PREVIEW'
              : rawSt === 'IN_PROGRESS'
                ? 'IN_PROGRESS'
                : 'TODO';

        const member = members.find((m) => m.user_id === iss.assignee_id);
        const deptId = iss.department_id || proj.department_id || member?.department_id || null;
        const deptObj = departments.find((d) => d.id === deptId);
        const deptName = deptObj?.name || member?.department_name || proj.name;

        const assigneeName = member?.full_name || iss.assignee_name || 'Chưa phân công';
        const assigneeAvatar = member?.avatar_url || generateInitialsAvatar(assigneeName);
        const assigneeRole = member?.role || 'Thành viên';

        return {
          id: iss.id,
          projectId: proj.id,
          projectKey: proj.key,
          key: iss.key,
          title: iss.summary,
          description: iss.description || '',
          status: st,
          priority: (iss.priority || 'MEDIUM').toUpperCase() as OwnerTaskPriorityKey,
          departmentId: deptId,
          departmentName: deptName,
          assigneeId: iss.assignee_id || null,
          assigneeName,
          assigneeAvatar,
          assigneeRole,
          dueDate: iss.due_date,
          subtasks: parseSubtasks(iss.id, iss.description, iss.subtasks),
        };
      });

      setTasks(mapped);
    } catch (err) {
      console.error('Failed to load Owner Jira workspace:', err);
    } finally {
      if (showSpinner) setIsLoading(false);
    }
  };

  // Filtered members for the top filter bar
  const filterableMembers = useMemo(() => {
    if (selectedDeptFilter === 'ALL') return members;
    return members.filter((m) => m.department_id === selectedDeptFilter);
  }, [members, selectedDeptFilter]);

  // Filtered members inside the Create Task modal
  const createModalMembers = useMemo(() => {
    if (!newTaskDeptId) return members;
    const byDept = members.filter((m) => m.department_id === newTaskDeptId);
    return byDept.length > 0 ? byDept : members;
  }, [members, newTaskDeptId]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (
          !t.title.toLowerCase().includes(q) &&
          !t.key.toLowerCase().includes(q) &&
          !t.assigneeName.toLowerCase().includes(q) &&
          !t.departmentName.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      if (selectedDeptFilter !== 'ALL' && t.departmentId !== selectedDeptFilter) {
        return false;
      }
      if (selectedAssigneeFilter !== 'ALL' && t.assigneeId !== selectedAssigneeFilter) {
        return false;
      }
      return true;
    });
  }, [tasks, searchQuery, selectedDeptFilter, selectedAssigneeFilter]);

  // Drag & Drop handlers
  const handleDrop = async (e: React.DragEvent, targetCol: OwnerTaskStatusKey) => {
    e.preventDefault();
    setDraggedOverCol(null);
    const taskId = draggedTaskId || e.dataTransfer.getData('text/plain');
    setDraggedTaskId(null);
    if (!taskId) return;

    const target = tasks.find((t) => t.id === taskId);
    if (!target || target.status === targetCol) return;

    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: targetCol } : t)));
    try {
      const backendSt = targetCol === 'IN_PREVIEW' ? 'IN_REVIEW' : targetCol;
      await jiraApi.updateIssue(taskId, { status: backendSt });
      onNotify(`Đã chuyển nhiệm vụ "${target.key}" sang ${targetCol}!`);
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật trạng thái nhiệm vụ.'));
      await loadAllOrgTasks(false);
    }
  };

  // Owner Create & Assign Task across any department
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;

    setIsCreatingTask(true);
    try {
      const targetProj = projects.find((p) => p.department_id === newTaskDeptId) || projects[0];

      const dueIso = newTaskDueDate
        ? new Date(`${newTaskDueDate}T17:30:00Z`).toISOString()
        : undefined;

      const created = await jiraApi.createIssue({
        project_id: targetProj ? targetProj.id : '',
        summary: newTaskTitle.trim(),
        description: newTaskDesc.trim() || undefined,
        priority: newTaskPriority,
        status: 'TODO',
        department_id: newTaskDeptId || undefined,
        assignee_id: newTaskAssigneeId || undefined,
        due_date: dueIso,
      });

      onNotify(`Đã giao nhiệm vụ mới "${created.key}: ${created.summary}"!`);
      setIsCreateModalOpen(false);
      setNewTaskTitle('');
      setNewTaskDesc('');
      setNewTaskAssigneeId('');
      await loadAllOrgTasks(false);
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể tạo và giao nhiệm vụ.'));
    } finally {
      setIsCreatingTask(false);
    }
  };

  // Owner Reassign Task to ANY member in the organization
  const handleOwnerReassign = async (taskId: string, newAssigneeId: string) => {
    const member = members.find((m) => m.user_id === newAssigneeId);
    const assigneeName = member?.full_name || 'Chưa phân công';
    const assigneeAvatar = member?.avatar_url || generateInitialsAvatar(assigneeName);
    const assigneeRole = member?.role || 'Thành viên';

    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              assigneeId: newAssigneeId || null,
              assigneeName,
              assigneeAvatar,
              assigneeRole,
            }
          : t
      )
    );
    if (selectedTask && selectedTask.id === taskId) {
      setSelectedTask({
        ...selectedTask,
        assigneeId: newAssigneeId || null,
        assigneeName,
        assigneeAvatar,
        assigneeRole,
      });
    }

    try {
      await jiraApi.updateIssue(taskId, { assignee_id: newAssigneeId || '' });
      onNotify(`Chủ tịch đã phân công nhiệm vụ cho ${assigneeName}!`);
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể chuyển giao nhiệm vụ.'));
      await loadAllOrgTasks(false);
    }
  };

  const handleOwnerUpdateDeadline = async (taskId: string, newDateStr: string) => {
    const isoDue = newDateStr ? new Date(`${newDateStr}T17:30:00Z`).toISOString() : undefined;
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, dueDate: isoDue } : t)));
    if (selectedTask && selectedTask.id === taskId) {
      setSelectedTask({ ...selectedTask, dueDate: isoDue });
    }
    try {
      await jiraApi.updateIssue(taskId, { due_date: isoDue });
      onNotify('Đã cập nhật hạn chót (Deadline) nhiệm vụ!');
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật hạn chót.'));
    }
  };

  const getPriorityBadge = (p: OwnerTaskPriorityKey) => {
    switch (p) {
      case 'CRITICAL':
        return 'bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border-rose-300 dark:border-rose-800';
      case 'HIGH':
        return 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-800';
      case 'MEDIUM':
        return 'bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400 border-blue-300 dark:border-blue-800';
      default:
        return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700';
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* ── Top Executive Action Bar ── */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
              Bảng Điều Phối Nhiệm Vụ Toàn Công Ty (Owner Mini Jira)
            </h2>
            <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 flex items-center gap-1 shrink-0">
              <Sparkles size={11} />
              <span>OWNER COMMAND</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Chủ tịch (Owner) có toàn quyền tạo, phân công, chuyển giao và nghiệm thu nhiệm vụ cho
            mọi nhân sự trên toàn bộ {departments.length} phòng ban.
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
              placeholder="Tìm task, mã số, nhân sự..."
              className="pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 w-44 sm:w-52 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Department Filter (Fixed Width) */}
          <div className="shrink-0 w-48">
            <select
              value={selectedDeptFilter}
              onChange={(e) => {
                setSelectedDeptFilter(e.target.value);
                setSelectedAssigneeFilter('ALL');
              }}
              className="w-full px-2.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200 truncate"
            >
              <option value="ALL">Tất cả phòng ban ({departments.length})</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          {/* Assignee Filter (Fixed Width) */}
          <div className="shrink-0 w-40">
            <select
              value={selectedAssigneeFilter}
              onChange={(e) => setSelectedAssigneeFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200 truncate"
            >
              <option value="ALL">Tất cả nhân sự</option>
              {filterableMembers.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name}
                </option>
              ))}
            </select>
          </div>

          {/* Owner Assign Task Button */}
          <button
            type="button"
            onClick={() => {
              if (selectedDeptFilter !== 'ALL') {
                setNewTaskDeptId(selectedDeptFilter);
              } else if (!newTaskDeptId && departments[0]) {
                setNewTaskDeptId(departments[0].id);
              }
              setIsCreateModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-xs cursor-pointer shrink-0 active:scale-95"
          >
            <Plus size={14} />
            <span>Giao Nhiệm Vụ</span>
          </button>
        </div>
      </div>

      {/* ── 4-Column Kanban Grid (Todo - In Progress - Review - Done) ── */}
      {isLoading ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500">Đang đồng bộ nhiệm vụ toàn công ty...</p>
        </div>
      ) : (
        <div className="w-full overflow-x-auto pb-3 pt-1">
          <div className="grid grid-cols-4 gap-3 items-stretch h-[calc(100vh-250px)] min-h-[580px] w-full min-w-[780px]">
            {KANBAN_COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => t.status === col.key);
              const isColTargeted = draggedOverCol === col.key;

              return (
                <div
                  key={col.key}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (draggedOverCol !== col.key) setDraggedOverCol(col.key);
                  }}
                  onDragLeave={() => setDraggedOverCol(null)}
                  onDrop={(e) => handleDrop(e, col.key)}
                  className={`flex flex-col min-w-0 h-full rounded-2xl border p-2.5 transition-all ${
                    isColTargeted
                      ? 'bg-blue-500/10 dark:bg-blue-950/30 border-blue-500 ring-2 ring-blue-500/30'
                      : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800/80'
                  }`}
                >
                  <div
                    className={`shrink-0 flex items-center justify-between px-2.5 py-2 rounded-xl mb-2.5 ${col.headerBg}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotColor}`} />
                      <span className="text-[11px] font-extrabold tracking-wide uppercase truncate">
                        {col.label}
                      </span>
                    </div>
                    <span className="text-xs font-mono font-black px-1.5 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 shadow-2xs shrink-0">
                      {colTasks.length}
                    </span>
                  </div>

                  <div className="flex-1 overflow-y-auto pr-1 space-y-2.5 scrollbar-thin">
                    {colTasks.length === 0 ? (
                      <div className="h-32 border-2 border-dashed rounded-xl flex items-center justify-center text-xs italic border-slate-200 dark:border-slate-800 text-slate-400">
                        Kéo thả task vào đây
                      </div>
                    ) : (
                      colTasks.map((task) => {
                        const isDone = task.status === 'DONE';
                        return (
                          <div
                            key={task.id}
                            draggable
                            onDragStart={(e) => {
                              setDraggedTaskId(task.id);
                              e.dataTransfer.setData('text/plain', task.id);
                            }}
                            onDragEnd={() => {
                              setDraggedTaskId(null);
                              setDraggedOverCol(null);
                            }}
                            onClick={() => setSelectedTask(task)}
                            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 p-3.5 shadow-2xs space-y-2 cursor-grab active:cursor-grabbing transition-all"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10.5px] font-mono font-black text-blue-600 dark:text-blue-400">
                                {task.key}
                              </span>
                              <span
                                className={`text-[9.5px] font-bold px-2 py-0.5 rounded border uppercase ${getPriorityBadge(
                                  task.priority
                                )}`}
                              >
                                {task.priority}
                              </span>
                            </div>

                            <h4
                              className={`text-xs font-bold line-clamp-2 leading-relaxed ${
                                isDone
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {task.title}
                            </h4>

                            <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              <Building2 size={11} className="text-indigo-500 shrink-0" />
                              <span className="truncate" title={task.departmentName}>
                                {task.departmentName}
                              </span>
                            </div>

                            {task.dueDate && (
                              <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-slate-400 font-mono">
                                <Calendar size={11} className="text-amber-500 shrink-0" />
                                <span>
                                  Hạn chót: {new Date(task.dueDate).toLocaleDateString('vi-VN')}
                                </span>
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
                              <div className="flex items-center gap-1.5 truncate">
                                <img
                                  src={task.assigneeAvatar}
                                  alt={task.assigneeName}
                                  className="w-5 h-5 rounded-full object-cover shrink-0"
                                />
                                <span
                                  className="text-slate-700 dark:text-slate-300 font-semibold truncate max-w-[120px]"
                                  title={task.assigneeName}
                                >
                                  {task.assigneeName}
                                </span>
                              </div>
                              {isDone && (
                                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-0.5 shrink-0">
                                  <CheckCircle2 size={12} />
                                  <span>DONE</span>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── MODAL CHI TIẾT & CHUYỂN GIAO NHIỆM VỤ (OWNER) ── */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-xl p-6 shadow-2xl space-y-5 my-8">
            <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-mono font-black text-blue-600 dark:text-blue-400">
                    {selectedTask.key}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase ${getPriorityBadge(
                      selectedTask.priority
                    )}`}
                  >
                    {selectedTask.priority}
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 truncate max-w-[180px]">
                    {selectedTask.departmentName}
                  </span>
                </div>
                <h3 className="text-base font-black text-slate-900 dark:text-white leading-snug">
                  {selectedTask.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {selectedTask.description && (
              <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-100 dark:border-slate-800 whitespace-pre-wrap">
                {selectedTask.description}
              </div>
            )}

            {/* Owner Reassign to ANY Member & Update Deadline */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold mb-1">
                  Phân Công / Chuyển Giao Nhân Sự:
                </span>
                <select
                  value={selectedTask.assigneeId || ''}
                  onChange={(e) => handleOwnerReassign(selectedTask.id, e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 truncate"
                >
                  <option value="">-- Chưa phân công --</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name} ({m.department_name || m.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold mb-1">
                  Hạn Chót (Deadline):
                </span>
                <input
                  type="date"
                  value={selectedTask.dueDate ? selectedTask.dueDate.slice(0, 10) : ''}
                  onChange={(e) => handleOwnerUpdateDeadline(selectedTask.id, e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
                />
              </div>
            </div>

            {/* Attachments Section */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Paperclip size={14} className="text-blue-600" />
                <span>Tài Liệu & Báo Cáo Đính Kèm ({taskAttachments.length})</span>
              </h4>
              {taskAttachments.length === 0 ? (
                <div className="py-3 text-center border border-dashed rounded-xl border-slate-200 dark:border-slate-800 text-[11px] text-slate-400">
                  Chưa có tệp báo cáo đính kèm.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {taskAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <FileText size={14} className="text-blue-500 shrink-0" />
                        <span className="font-bold truncate" title={att.filename}>
                          {att.filename}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          window.open(jiraApi.getAttachmentDownloadUrl(att.id), '_blank')
                        }
                        className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 cursor-pointer"
                        title="Tải xuống"
                      >
                        <Download size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL GIAO NHIỆM VỤ MỚI (OWNER) ── */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Giao Nhiệm Vụ Mới (Chủ Tịch / Owner)
              </h3>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Phòng ban tiếp nhận *
                </label>
                <select
                  value={newTaskDeptId}
                  onChange={(e) => {
                    setNewTaskDeptId(e.target.value);
                    setNewTaskAssigneeId('');
                  }}
                  className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Giao cho nhân sự phụ trách
                </label>
                <select
                  value={newTaskAssigneeId}
                  onChange={(e) => setNewTaskAssigneeId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200"
                >
                  <option value="">-- Chọn nhân sự nhận việc --</option>
                  {createModalMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Tên nhiệm vụ *
                </label>
                <input
                  type="text"
                  required
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="VD: Báo cáo chiến lược vận hành và tối ưu ngân sách Q4"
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
                  placeholder="Mô tả mục tiêu và kết quả cần bàn giao..."
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Mức độ ưu tiên
                  </label>
                  <select
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as OwnerTaskPriorityKey)}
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

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Hủy Bỏ
                </button>
                <button
                  type="submit"
                  disabled={isCreatingTask}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isCreatingTask ? 'Đang giao việc...' : 'Giao Nhiệm Vụ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
