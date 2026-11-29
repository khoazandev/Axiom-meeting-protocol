'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Kanban,
  Plus,
  Clock,
  CheckCircle2,
  Sparkles,
  Search,
  AlertCircle,
  Video,
  User,
  CheckSquare,
  Square,
  Trash2,
  ArrowRight,
  ShieldAlert,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  ExternalLink,
  Paperclip,
  Download,
  FileText,
  Upload,
  Calendar,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  jiraApi,
  meetingApi,
  organizationAdminApi,
  Issue,
  JiraProject,
  OrgMemberDetail,
} from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { getErrorMessage } from '@/lib/errors';

export type TaskStatusKey = 'TODO' | 'IN_PROGRESS' | 'IN_PREVIEW' | 'DONE';
export type TaskPriorityKey = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface TaskAttachmentItem {
  id: string;
  name: string;
  size: number;
  type: string;
  uploadedAt: string;
  uploaderName: string;
  dataUrl?: string;
  downloadUrl?: string;
}

export interface SubtaskItem {
  id: string;
  title: string;
  isCompleted: boolean;
}

export interface EnrichedKanbanTask {
  id: string;
  key: string;
  title: string;
  description?: string;
  status: TaskStatusKey;
  priority: TaskPriorityKey;
  assigneeId?: string | null;
  assigneeName: string;
  assigneeAvatar: string;
  assigneeRole: string;
  meetingId?: string;
  meetingTitle?: string;
  subtasks: SubtaskItem[];
  dueDate?: string;
}

const KANBAN_COLUMNS: {
  key: TaskStatusKey;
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

interface ManagerKanbanTaskTabProps {
  onNotify: (msg: string) => void;
}

export function ManagerKanbanTaskTab({ onNotify }: ManagerKanbanTaskTabProps) {
  const { user, activeOrganization } = useAuthStore();
  const resolvedOrgId =
    activeOrganization?.id ||
    (user as { organization_id?: string } | null)?.organization_id ||
    null;

  const isManagerOrAdmin =
    user?.role === 'MANAGER' || user?.role === 'OWNER' || user?.role === 'ADMIN';

  // Data States
  const [activeProject, setActiveProject] = useState<JiraProject | null>(null);
  const [tasks, setTasks] = useState<EnrichedKanbanTask[]>([]);
  const [deptMembers, setDeptMembers] = useState<OrgMemberDetail[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAssigneeFilter, setSelectedAssigneeFilter] = useState('ALL');

  // Drag State
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const draggedTaskIdRef = useRef<string | null>(null);
  draggedTaskIdRef.current = draggedTaskId;
  const [draggedOverCol, setDraggedOverCol] = useState<TaskStatusKey | null>(null);

  // Task Details Modal State
  const [selectedTask, setSelectedTask] = useState<EnrichedKanbanTask | null>(null);
  const [newSubtaskInput, setNewSubtaskInput] = useState('');

  // Task Attachments State
  const [taskAttachments, setTaskAttachments] = useState<TaskAttachmentItem[]>([]);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const attachmentFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let ignore = false;
    if (selectedTask?.id) {
      jiraApi
        .getAttachments(selectedTask.id)
        .then((atts) => {
          if (ignore) return;
          setTaskAttachments(
            atts.map((a) => ({
              id: a.id,
              name: a.filename,
              size: a.file_size,
              type: a.content_type || 'application/octet-stream',
              uploadedAt: new Date(a.created_at).toLocaleString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                day: '2-digit',
                month: '2-digit',
              }),
              uploaderName: a.uploader_name || 'Thành viên',
              downloadUrl: jiraApi.getAttachmentDownloadUrl(a.id),
            }))
          );
        })
        .catch((err) => {
          console.error('Failed to load attachments via API:', err);
          setTaskAttachments([]);
        });
    } else {
      setTaskAttachments([]);
    }
    return () => {
      ignore = true;
    };
  }, [selectedTask?.id]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedTask) return;
    setIsUploadingAttachment(true);
    try {
      const att = await jiraApi.uploadAttachment(selectedTask.id, file);
      const newAtt: TaskAttachmentItem = {
        id: att.id,
        name: att.filename,
        size: att.file_size,
        type: att.content_type || 'application/octet-stream',
        uploadedAt: new Date(att.created_at).toLocaleString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          day: '2-digit',
          month: '2-digit',
        }),
        uploaderName: att.uploader_name || user?.full_name || 'Thành viên',
        downloadUrl: jiraApi.getAttachmentDownloadUrl(att.id),
      };
      setTaskAttachments((prev) => [newAtt, ...prev]);
      onNotify(`Đã tải lên tệp "${file.name}" cho nhiệm vụ.`);
    } catch (err) {
      console.error('File upload error:', err);
      onNotify('Không thể tải tệp lên máy chủ.');
    } finally {
      setIsUploadingAttachment(false);
      if (attachmentFileInputRef.current) attachmentFileInputRef.current.value = '';
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    if (!selectedTask) return;
    try {
      await jiraApi.deleteAttachment(attId);
      setTaskAttachments((prev) => prev.filter((a) => a.id !== attId));
      onNotify('Đã gỡ tệp đính kèm.');
    } catch (err) {
      console.error('Failed to delete attachment:', err);
      onNotify('Không thể gỡ tệp đính kèm.');
    }
  };

  const handleDownloadAttachment = (att: TaskAttachmentItem) => {
    if (att.downloadUrl) {
      window.open(att.downloadUrl, '_blank');
      return;
    }
    if (att.dataUrl) {
      const a = document.createElement('a');
      a.href = att.dataUrl;
      a.download = att.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  // Add Task Modal State
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDescription, setNewTaskDescription] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriorityKey>('HIGH');
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState('');
  const [newTaskDueDate, setNewTaskDueDate] = useState('');
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  // Subtasks helper
  const loadSubtasksForTask = (
    taskId: string,
    description?: string,
    serverSubtasks?: any[]
  ): SubtaskItem[] => {
    if (Array.isArray(serverSubtasks) && serverSubtasks.length > 0) {
      return serverSubtasks.map((st) => ({
        id: st.id,
        title: st.summary || st.title || 'Việc con',
        isCompleted: (st.status || '').toUpperCase() === 'DONE',
      }));
    }

    // If description has subtask lines e.g. "- [ ] item" or "- [x] item"
    if (description && description.includes('- [')) {
      const lines = description.split('\n');
      const items: SubtaskItem[] = [];
      lines.forEach((l, idx) => {
        const match = l.match(/^-\s*\[([ xX])\]\s*(.+)$/);
        if (match) {
          items.push({
            id: `sub-${taskId}-${idx}`,
            title: match[2].trim(),
            isCompleted: match[1].toLowerCase() === 'x',
          });
        }
      });
      if (items.length > 0) return items;
    }

    return [];
  };

  // 1. Initial Load: Projects, Issues & Members
  useEffect(() => {
    loadKanbanData(true);
    const interval = setInterval(() => {
      loadKanbanData(false);
    }, 4000);
    const handleFocus = () => {
      loadKanbanData(false);
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [user?.department_id, resolvedOrgId]);

  const loadKanbanData = async (showLoading = true) => {
    if (draggedTaskIdRef.current) return;
    if (showLoading) setIsLoading(true);
    if (!resolvedOrgId) {
      setIsLoading(false);
      setDeptMembers([]);
      setTasks([]);
      return;
    }
    try {
      // Load department members
      const membersRes = await organizationAdminApi.getMembers(resolvedOrgId);
      const members = Array.isArray(membersRes) ? membersRes : [];

      // 1. Resolve manager's exact department ID
      const myDeptId =
        user?.department_id ||
        members.find(
          (m) =>
            (m.user_id === user?.id || m.email === user?.email) &&
            (m.role || '').toUpperCase() === 'MANAGER'
        )?.department_id ||
        members.find((m) => m.user_id === user?.id || m.email === user?.email)?.department_id ||
        null;

      // Strictly isolate members for manager's department only:
      // Exclude OWNER, ADMIN, other MANAGER, and self. Zero leakage across departments!
      const effectiveMembers = members.filter((m) => {
        const role = (m.role || '').toUpperCase();
        if (role === 'OWNER' || role === 'ADMIN' || role === 'MANAGER') return false;
        if (m.user_id === user?.id || m.email === user?.email) return false;
        if (myDeptId) {
          return m.department_id === myDeptId;
        }
        return true;
      });
      setDeptMembers(effectiveMembers);

      // Load Jira Projects
      let projects = await jiraApi.getProjects({
        department_id: myDeptId || user?.department_id || undefined,
        organization_id: resolvedOrgId,
      });

      let proj: JiraProject | null = null;
      if (projects && projects.length > 0) {
        proj =
          projects.find((p) => p.department_id === myDeptId && !p.meeting_id) ||
          projects.find(
            (p) => p.department_id === myDeptId || p.key === 'ENG' || p.key === 'SMA'
          ) ||
          projects[0];
      } else {
        // Auto-create initial project for this department
        try {
          proj = await jiraApi.createProject({
            key: 'ENG',
            name: user?.department_name || 'Bộ Phận Kỹ Thuật',
            description: 'Dự án quản lý công việc và phân bổ nhiệm vụ sau cuộc họp',
            department_id: user?.department_id || undefined,
            organization_id: resolvedOrgId,
          });
        } catch {
          // If already exists or error, fetch all
          const allProj = await jiraApi.getProjects();
          if (allProj && allProj.length > 0) proj = allProj[0];
        }
      }

      setActiveProject(proj);

      if (proj) {
        await fetchIssuesForProject(proj.id, effectiveMembers);
      }
    } catch (err) {
      console.error('Failed to load Jira Kanban data:', err);
    } finally {
      if (showLoading) setIsLoading(false);
    }
  };

  const fetchIssuesForProject = async (projectId: string, membersList: OrgMemberDetail[]) => {
    try {
      const rawIssues = await jiraApi.getIssues(projectId);

      // Strictly isolate tasks for this department's members (plus manager self)
      const memberIds = new Set(membersList.map((m) => m.user_id));
      if (user?.id) memberIds.add(user.id);
      const relevantIssues = (rawIssues || []).filter((issue: any) => {
        if (!issue.assignee_id) return true;
        return memberIds.has(issue.assignee_id);
      });

      // Map raw issues to EnrichedKanbanTask
      const enriched: EnrichedKanbanTask[] = relevantIssues.map((issue: any) => {
        let mappedStatus: TaskStatusKey = 'TODO';
        const st = (issue.status || '').toUpperCase();
        if (st === 'IN_PROGRESS') mappedStatus = 'IN_PROGRESS';
        else if (st === 'IN_REVIEW' || st === 'IN_PREVIEW') mappedStatus = 'IN_PREVIEW';
        else if (st === 'DONE' || st === 'RESOLVED') mappedStatus = 'DONE';

        const assignee = membersList.find((m) => m.user_id === issue.assignee_id);
        const assigneeName = assignee?.full_name || issue.assignee_name || 'Chưa phân công';
        const assigneeAvatar = assignee?.avatar_url || generateInitialsAvatar(assigneeName);
        const assigneeRole = assignee?.role || 'Thành viên';

        return {
          id: issue.id,
          key: issue.key || `TASK-${issue.id.slice(0, 4)}`,
          title: issue.summary || 'Nhiệm vụ không tên',
          description: issue.description || '',
          status: mappedStatus,
          priority: (issue.priority || 'MEDIUM').toUpperCase() as TaskPriorityKey,
          assigneeId: issue.assignee_id,
          assigneeName,
          assigneeAvatar,
          assigneeRole,
          meetingId: issue.meeting_id,
          subtasks: loadSubtasksForTask(issue.id, issue.description, issue.subtasks),
          dueDate: issue.due_date,
        };
      });

      setTasks(enriched);
    } catch (err) {
      console.error('Failed to fetch issues:', err);
    }
  };

  // Sync tasks from completed meetings into this project
  const handleSyncMeetingTasks = async () => {
    if (!activeProject) return;
    setIsSyncing(true);
    try {
      // Find latest completed meeting
      const meetings = await meetingApi.listWithFilters({
        department_id: user?.department_id || undefined,
      });
      const completed = (meetings || []).filter((m) => {
        const s = (m.status || '').toUpperCase();
        return s === 'ENDED' || s === 'COMPLETED';
      });

      if (completed.length === 0) {
        onNotify('Không tìm thấy cuộc họp đã kết thúc nào để đồng bộ Action Items.');
        return;
      }

      let syncedCount = 0;
      for (const mtg of completed.slice(0, 3)) {
        try {
          const synced = await jiraApi.syncMeetingTasksToJira(mtg.id, {
            target_project_id: activeProject.id,
          });
          syncedCount += (synced || []).length;
        } catch {
          // ignore
        }
      }

      await fetchIssuesForProject(activeProject.id, deptMembers);
      onNotify(`Đã đồng bộ ${syncedCount} Action Items từ các cuộc họp về Bảng Kanban!`);
    } catch (err) {
      console.error('Failed to sync tasks from meetings:', err);
    } finally {
      setIsSyncing(false);
    }
  };

  // Create new task
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !activeProject) return;

    setIsCreatingTask(true);
    try {
      const formattedDueDate = newTaskDueDate
        ? new Date(`${newTaskDueDate}T17:30:00Z`).toISOString()
        : undefined;
      const created = await jiraApi.createIssue({
        project_id: activeProject.id,
        summary: newTaskTitle.trim(),
        description: newTaskDescription.trim() || undefined,
        priority: newTaskPriority,
        status: 'TODO',
        assignee_id: newTaskAssigneeId || undefined,
        due_date: formattedDueDate,
      });

      const assignee = deptMembers.find((m) => m.user_id === created.assignee_id);
      const assigneeName =
        created.assignee_id === user?.id
          ? user?.full_name || 'Quản lý'
          : assignee?.full_name || 'Chưa phân công';

      const enrichedItem: EnrichedKanbanTask = {
        id: created.id,
        key: created.key || `TASK-${Date.now().toString().slice(-4)}`,
        title: created.summary,
        description: created.description || '',
        status: 'TODO',
        priority: (created.priority || 'HIGH').toUpperCase() as TaskPriorityKey,
        assigneeId: created.assignee_id,
        assigneeName,
        assigneeAvatar: assignee?.avatar_url || generateInitialsAvatar(assigneeName),
        assigneeRole: assignee?.role || 'Thành viên',
        dueDate: created.due_date || formattedDueDate,
        subtasks: [
          {
            id: `sub-${created.id}-1`,
            title: 'Nghiên cứu và phân rã công việc',
            isCompleted: false,
          },
          { id: `sub-${created.id}-2`, title: 'Triển khai và báo cáo kết quả', isCompleted: false },
        ],
      };

      setTasks((prev) => [enrichedItem, ...prev]);
      setIsAddTaskOpen(false);
      setNewTaskTitle('');
      setNewTaskDescription('');
      setNewTaskAssigneeId('');
      setNewTaskDueDate('');
      onNotify(`Đã thêm nhiệm vụ mới: "${enrichedItem.title}"`);
    } catch (err: unknown) {
      console.error('Failed to create issue:', err);
      onNotify(getErrorMessage(err, 'Không thể tạo nhiệm vụ. Vui lòng thử lại.'));
    } finally {
      setIsCreatingTask(false);
    }
  };

  // Reassign Task to Department Member (Manager only within own department)
  const handleReassignTask = async (taskId: string, newAssigneeId: string) => {
    const member = deptMembers.find((m) => m.user_id === newAssigneeId);
    const assigneeName =
      newAssigneeId === user?.id
        ? user?.full_name || 'Quản lý'
        : member?.full_name || 'Chưa phân công';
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
      onNotify(`Đã phân công nhiệm vụ cho ${assigneeName}!`);
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể giao nhiệm vụ cho nhân sự này.'));
      await loadKanbanData(false);
    }
  };

  // Update Task Deadline (Due Date)
  const handleUpdateTaskDeadline = async (taskId: string, newDateStr: string) => {
    const isoDue = newDateStr ? new Date(`${newDateStr}T17:30:00Z`).toISOString() : undefined;
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, dueDate: isoDue } : t)));
    if (selectedTask && selectedTask.id === taskId) {
      setSelectedTask({ ...selectedTask, dueDate: isoDue });
    }
    try {
      await jiraApi.updateIssue(taskId, { due_date: isoDue });
      onNotify('Đã cập nhật hạn chót (Deadline) nhiệm vụ!');
    } catch (err: unknown) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật hạn chót.'));
    }
  };

  // ── Drag & Drop Permission Enforcer ──
  const handleDragStart = (e: React.DragEvent, taskId: string) => {
    const target = tasks.find((t) => t.id === taskId);
    // If task is already DONE, lock and forbid dragging!
    if (target?.status === 'DONE') {
      e.preventDefault();
      onNotify('Nhiệm vụ đã Hoàn Thành (DONE) không thể chuyển ngược lại!');
      return;
    }
    setDraggedTaskId(taskId);
    e.dataTransfer.setData('text/plain', taskId);
  };

  const handleDragOver = (e: React.DragEvent, colKey: TaskStatusKey) => {
    e.preventDefault();
    if (draggedOverCol !== colKey) {
      setDraggedOverCol(colKey);
    }
  };

  const handleDragLeave = () => {
    setDraggedOverCol(null);
  };

  const handleDrop = async (e: React.DragEvent, targetColumn: TaskStatusKey) => {
    e.preventDefault();
    setDraggedOverCol(null);
    const taskId = draggedTaskId || e.dataTransfer.getData('text/plain');
    setDraggedTaskId(null);
    if (!taskId) return;

    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    // RULE 1: If current status is DONE, CANNOT be dragged out!
    if (task.status === 'DONE') {
      onNotify('Nhiệm vụ đã Hoàn Thành (DONE) không thể chuyển ngược lại!');
      return;
    }

    // Same column - do nothing
    if (task.status === targetColumn) return;

    // RULE 2: ONLY MANAGER (or ADMIN/OWNER) can drag to DONE!
    if (targetColumn === 'DONE' && !isManagerOrAdmin) {
      onNotify('Chỉ Quản lý (Manager) mới có quyền phê duyệt Hoàn Thành (DONE)!');
      return;
    }

    // Optimistic Update
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: targetColumn } : t)));

    try {
      // Backend status mapping: IN_PREVIEW -> IN_REVIEW
      const backendStatus = targetColumn === 'IN_PREVIEW' ? 'IN_REVIEW' : targetColumn;
      await jiraApi.updateIssue(taskId, { status: backendStatus });

      if (targetColumn === 'DONE') {
        onNotify(`Quản lý đã nghiệm thu & HOÀN THÀNH nhiệm vụ "${task.key}"!`);
      } else if (targetColumn === 'IN_PREVIEW') {
        onNotify(`Đã chuyển "${task.key}" sang Chờ Duyệt (IN PREVIEW) để Quản lý nghiệm thu.`);
      } else {
        onNotify(`Đã chuyển trạng thái "${task.key}" sang ${targetColumn}.`);
      }
    } catch (err) {
      console.error('Failed to update issue status on server:', err);
    }
  };

  // Subtask Handlers
  const handleToggleSubtask = async (subtaskId: string) => {
    if (!selectedTask) return;

    const targetSub = selectedTask.subtasks.find((st) => st.id === subtaskId);
    const nextCompleted = targetSub ? !targetSub.isCompleted : true;

    const updatedSubtasks = selectedTask.subtasks.map((st) =>
      st.id === subtaskId ? { ...st, isCompleted: nextCompleted } : st
    );

    const updatedTask = { ...selectedTask, subtasks: updatedSubtasks };
    setSelectedTask(updatedTask);
    setTasks((prev) => prev.map((t) => (t.id === selectedTask.id ? updatedTask : t)));

    if (!subtaskId.startsWith('sub-')) {
      try {
        await jiraApi.updateIssue(subtaskId, {
          status: nextCompleted ? 'DONE' : 'TODO',
        });
      } catch (err) {
        console.error('Failed to update subtask status on server:', err);
      }
    }
  };

  const handleAddSubtask = async () => {
    if (!selectedTask || !newSubtaskInput.trim()) return;
    const summary = newSubtaskInput.trim();
    setNewSubtaskInput('');

    try {
      if (activeProject?.id) {
        const created = await jiraApi.createIssue({
          project_id: activeProject.id,
          summary,
          type: 'SUBTASK',
          parent_id: selectedTask.id,
        });
        const newSub: SubtaskItem = {
          id: created.id,
          title: created.summary,
          isCompleted: false,
        };
        const updatedSubtasks = [...selectedTask.subtasks, newSub];
        const updatedTask = { ...selectedTask, subtasks: updatedSubtasks };
        setSelectedTask(updatedTask);
        setTasks((prev) => prev.map((t) => (t.id === selectedTask.id ? updatedTask : t)));
      } else {
        const newSub: SubtaskItem = {
          id: `sub-${selectedTask.id}-${Date.now()}`,
          title: summary,
          isCompleted: false,
        };
        const updatedSubtasks = [...selectedTask.subtasks, newSub];
        const updatedTask = { ...selectedTask, subtasks: updatedSubtasks };
        setSelectedTask(updatedTask);
        setTasks((prev) => prev.map((t) => (t.id === selectedTask.id ? updatedTask : t)));
      }
    } catch (err) {
      console.error('Failed to create subtask via API:', err);
    }
  };

  const handleDeleteSubtask = async (subtaskId: string) => {
    if (!selectedTask) return;

    const updatedSubtasks = selectedTask.subtasks.filter((st) => st.id !== subtaskId);
    const updatedTask = { ...selectedTask, subtasks: updatedSubtasks };
    setSelectedTask(updatedTask);
    setTasks((prev) => prev.map((t) => (t.id === selectedTask.id ? updatedTask : t)));

    if (!subtaskId.startsWith('sub-')) {
      try {
        await jiraApi.deleteIssue(subtaskId);
      } catch (err) {
        console.error('Failed to delete subtask via API:', err);
      }
    }
  };

  // Priority Styles
  const getPriorityBadge = (p: TaskPriorityKey) => {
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

  // Filtered Tasks
  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const inTitle = t.title.toLowerCase().includes(q);
        const inKey = t.key.toLowerCase().includes(q);
        const inAssignee = t.assigneeName.toLowerCase().includes(q);
        if (!inTitle && !inKey && !inAssignee) return false;
      }
      if (selectedAssigneeFilter !== 'ALL') {
        if (t.assigneeId !== selectedAssigneeFilter) return false;
      }
      return true;
    });
  }, [tasks, searchQuery, selectedAssigneeFilter]);

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* ── Top Header & Action Bar ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
              Bảng Nhiệm Vụ Mini Jira (Kanban Board)
            </h2>
            <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 flex items-center gap-1">
              <Sparkles size={11} />
              <span>{activeProject?.key || 'ENG'} SPRINT</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Theo dõi tiến độ đầu việc sau cuộc họp. Thành viên kéo task tới Chờ Duyệt (IN PREVIEW)
            để Quản lý nghiệm thu sang Hoàn Thành (DONE).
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
              className="pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 w-44 sm:w-56 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Member Filter Dropdown (Fixed Width) */}
          <div className="shrink-0 w-36">
            <select
              value={selectedAssigneeFilter}
              onChange={(e) => setSelectedAssigneeFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 truncate"
            >
              <option value="ALL">Tất cả nhân sự</option>
              {deptMembers.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name}
                </option>
              ))}
            </select>
          </div>

          {/* Add Task Button (Thêm Task) */}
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

      {/* ── Kanban Columns Grid ── */}
      {isLoading ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500">Đang tải bảng nhiệm vụ Kanban...</p>
        </div>
      ) : (
        <div className="w-full overflow-x-auto pb-3 pt-1 scrollbar-thin scrollbar-thumb-slate-300 dark:scrollbar-thumb-slate-700">
          <div className="grid grid-cols-4 gap-3 items-stretch h-[calc(100vh-235px)] min-h-[580px] w-full min-w-[760px] pb-1">
            {KANBAN_COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => t.status === col.key);
              const isColTargeted = draggedOverCol === col.key;

              return (
                <div
                  key={col.key}
                  onDragOver={(e) => handleDragOver(e, col.key)}
                  onDragLeave={handleDragLeave}
                  onDrop={(e) => handleDrop(e, col.key)}
                  className={`flex flex-col min-w-0 h-full rounded-2xl border p-2.5 transition-all duration-200 ${
                    isColTargeted
                      ? 'bg-blue-500/10 dark:bg-blue-950/30 border-blue-500 ring-2 ring-blue-500/30 shadow-md scale-[1.01]'
                      : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {/* Column Header */}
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

                  {/* Column Cards List */}
                  <div className="flex-1 overflow-y-auto pr-1 space-y-2.5 scrollbar-thin">
                    {colTasks.length === 0 ? (
                      <div
                        className={`h-32 border-2 border-dashed rounded-xl flex items-center justify-center text-xs italic transition-all ${
                          isColTargeted
                            ? 'border-blue-500 text-blue-500 bg-blue-50/50 dark:bg-blue-950/40 scale-102'
                            : 'border-slate-200 dark:border-slate-800 text-slate-400'
                        }`}
                      >
                        Kéo thả task vào đây
                      </div>
                    ) : (
                      <AnimatePresence mode="popLayout">
                        {colTasks.map((task) => {
                          const isDone = task.status === 'DONE';
                          const isBeingDragged = draggedTaskId === task.id;
                          const completedSubtasks = task.subtasks.filter(
                            (st) => st.isCompleted
                          ).length;
                          const totalSubtasks = task.subtasks.length;
                          const progressPct =
                            totalSubtasks > 0
                              ? Math.round((completedSubtasks / totalSubtasks) * 100)
                              : isDone
                                ? 100
                                : 0;

                          return (
                            <motion.div
                              layout
                              layoutId={task.id}
                              key={task.id}
                              initial={{ opacity: 0, scale: 0.96 }}
                              animate={{
                                opacity: isBeingDragged ? 0.35 : 1,
                                scale: isBeingDragged ? 0.96 : 1,
                              }}
                              exit={{ opacity: 0, scale: 0.95 }}
                              transition={{ type: 'spring', damping: 25, stiffness: 350 }}
                              whileHover={
                                !isDone
                                  ? {
                                      y: -2,
                                      boxShadow:
                                        '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
                                    }
                                  : {}
                              }
                              whileTap={!isDone ? { scale: 0.98 } : {}}
                              draggable={!isDone}
                              onDragStart={(e) => handleDragStart(e as any, task.id)}
                              onDragEnd={() => {
                                setDraggedTaskId(null);
                                setDraggedOverCol(null);
                              }}
                              onClick={() => setSelectedTask(task)}
                              className={`bg-white dark:bg-slate-900 rounded-xl border p-3.5 shadow-2xs space-y-2.5 select-none transition-colors ${
                                isDone
                                  ? 'border-emerald-200/80 dark:border-emerald-900/40 opacity-90 cursor-pointer'
                                  : isBeingDragged
                                    ? 'border-blue-500 border-dashed ring-2 ring-blue-400/40 cursor-grabbing'
                                    : 'border-slate-200/80 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 cursor-grab active:cursor-grabbing'
                              }`}
                            >
                              {/* Task Top: Key & Priority */}
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10.5px] font-mono font-black text-slate-500 dark:text-slate-400">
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

                              {/* Task Title */}
                              <h4
                                className={`text-xs font-bold line-clamp-2 leading-relaxed ${
                                  isDone
                                    ? 'line-through text-slate-400 dark:text-slate-500'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {task.title}
                              </h4>

                              {/* Subtasks Progress Bar */}
                              {totalSubtasks > 0 && (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-semibold">
                                    <span className="flex items-center gap-1">
                                      <CheckSquare size={11} className="text-blue-500" />
                                      <span>Tiến độ subtask</span>
                                    </span>
                                    <span>
                                      {completedSubtasks}/{totalSubtasks} ({progressPct}%)
                                    </span>
                                  </div>
                                  <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                    <div
                                      className={`h-full transition-all duration-300 ${
                                        progressPct === 100 ? 'bg-emerald-500' : 'bg-blue-600'
                                      }`}
                                      style={{ width: `${progressPct}%` }}
                                    />
                                  </div>
                                </div>
                              )}

                              {/* Due Date Indicator */}
                              {task.dueDate && (
                                <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-slate-400 font-mono">
                                  <Calendar size={11} className="text-amber-500 shrink-0" />
                                  <span>
                                    Hạn chót: {new Date(task.dueDate).toLocaleDateString('vi-VN')}
                                  </span>
                                </div>
                              )}

                              {/* Footer: Assignee Avatar & Done Lock Indicator */}
                              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
                                <div className="flex items-center gap-1.5 truncate">
                                  <img
                                    src={task.assigneeAvatar}
                                    alt={task.assigneeName}
                                    className="w-5 h-5 rounded-full object-cover shrink-0"
                                  />
                                  <span className="text-slate-700 dark:text-slate-300 font-semibold truncate max-w-[110px]">
                                    {task.assigneeName}
                                  </span>
                                </div>

                                {isDone ? (
                                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-0.5">
                                    <CheckCircle2 size={12} />
                                    <span>DONE</span>
                                  </span>
                                ) : task.status === 'IN_PREVIEW' ? (
                                  <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                    Chờ duyệt
                                  </span>
                                ) : null}
                              </div>
                            </motion.div>
                          );
                        })}
                      </AnimatePresence>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── MODAL CHI TIẾT NHIỆM VỤ & QUẢN LÝ SUBTASK ── */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-xl p-6 shadow-2xl space-y-5 my-8">
            {/* Header */}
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
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    Cột: {selectedTask.status}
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

            {/* Description */}
            {selectedTask.description && (
              <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-100 dark:border-slate-800">
                {selectedTask.description}
              </div>
            )}

            {/* Assignee, Deadline & Status Row (Manager can reassign within own department & change deadline) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold mb-1">
                  Giao Cho Nhân Sự (Phòng Ban):
                </span>
                <select
                  value={selectedTask.assigneeId || ''}
                  onChange={(e) => handleReassignTask(selectedTask.id, e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 truncate"
                >
                  <option value="">-- Chưa phân công --</option>
                  {user?.id && <option value={user.id}>Tôi ({user.full_name || 'Quản lý'})</option>}
                  {deptMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name}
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
                  onChange={(e) => handleUpdateTaskDeadline(selectedTask.id, e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold mb-1">
                  Trạng Thái Duyệt:
                </span>
                <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 pt-1.5">
                  {selectedTask.status === 'DONE' ? (
                    <span className="text-emerald-600 flex items-center gap-1">
                      <CheckCircle2 size={14} /> Done (Đã Khóa)
                    </span>
                  ) : selectedTask.status === 'IN_PREVIEW' ? (
                    <span className="text-amber-600">Review (Chờ Duyệt)</span>
                  ) : selectedTask.status === 'IN_PROGRESS' ? (
                    <span className="text-blue-600">In Progress</span>
                  ) : (
                    <span className="text-slate-600 dark:text-slate-300">Todo</span>
                  )}
                </div>
              </div>
            </div>

            {/* Subtasks Section */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <CheckSquare size={14} className="text-blue-600" />
                  <span>
                    Danh Sách Subtask Nhỏ (
                    {selectedTask.subtasks.filter((s) => s.isCompleted).length}/
                    {selectedTask.subtasks.length})
                  </span>
                </h4>
                <span className="text-[11px] font-mono text-slate-400">
                  Click để tích chọn hoàn thành
                </span>
              </div>

              {/* Subtasks Checklist */}
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {selectedTask.subtasks.map((st) => (
                  <div
                    key={st.id}
                    className={`flex items-center justify-between p-2.5 rounded-xl border transition-all text-xs ${
                      st.isCompleted
                        ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-slate-500 dark:text-slate-400 line-through'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div
                      onClick={() => handleToggleSubtask(st.id)}
                      className="flex items-center gap-2.5 flex-1 cursor-pointer"
                    >
                      {st.isCompleted ? (
                        <CheckSquare size={16} className="text-emerald-600 shrink-0" />
                      ) : (
                        <Square size={16} className="text-slate-400 shrink-0" />
                      )}
                      <span>{st.title}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteSubtask(st.id)}
                      className="text-slate-400 hover:text-rose-500 p-1 cursor-pointer"
                      title="Xóa subtask"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>

              {/* Add Subtask Input */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  placeholder="Thêm subtask mới..."
                  value={newSubtaskInput}
                  onChange={(e) => setNewSubtaskInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSubtask();
                    }
                  }}
                  className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
                />
                <button
                  type="button"
                  onClick={handleAddSubtask}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors cursor-pointer shrink-0"
                >
                  Thêm
                </button>
              </div>
            </div>

            {/* File Attachments Section (Import tệp báo cáo / tài liệu nghiệm thu) */}
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Paperclip size={14} className="text-blue-600" />
                  <span>Tài Liệu & Báo Cáo Đính Kèm ({taskAttachments.length})</span>
                </h4>

                {/* Upload Trigger Button */}
                <div>
                  <input
                    type="file"
                    ref={attachmentFileInputRef}
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => attachmentFileInputRef.current?.click()}
                    disabled={isUploadingAttachment}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-blue-600 bg-blue-50 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isUploadingAttachment ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Upload size={12} />
                    )}
                    <span>{isUploadingAttachment ? 'Đang tải...' : 'Tải lên tệp'}</span>
                  </button>
                </div>
              </div>

              {/* Attachments List */}
              {taskAttachments.length === 0 ? (
                <div className="py-4 text-center border border-dashed rounded-xl border-slate-200 dark:border-slate-800 text-[11px] text-slate-400">
                  Chưa có tệp đính kèm nào. Nhân sự có thể tải lên tài liệu kết quả hoặc báo cáo để
                  quản lý xem.
                </div>
              ) : (
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {taskAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 text-xs gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <FileText size={16} className="text-blue-500 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p
                            className="font-bold text-slate-800 dark:text-slate-200 truncate"
                            title={att.name}
                          >
                            {att.name}
                          </p>
                          <p className="text-[10px] text-slate-400">
                            {(att.size / 1024).toFixed(1)} KB • {att.uploaderName} •{' '}
                            {att.uploadedAt}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDownloadAttachment(att)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950 transition-colors cursor-pointer"
                          title="Tải xuống tệp"
                        >
                          <Download size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteAttachment(att.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950 transition-colors cursor-pointer"
                          title="Gỡ tệp"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Status Action for Manager */}
            {isManagerOrAdmin && selectedTask.status !== 'DONE' && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-3">
                <div className="text-xs text-emerald-800 dark:text-emerald-300 font-semibold">
                  Quyền Quản Lý: Nghiệm thu và đưa nhiệm vụ sang Hoàn Thành (DONE).
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await handleDrop({ preventDefault: () => {} } as any, 'DONE');
                    setSelectedTask(null);
                  }}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer shrink-0"
                >
                  Duyệt DONE
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MODAL TẠO NHIỆM VỤ MỚI ── */}
      {isAddTaskOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Tạo Nhiệm Vụ Mini Jira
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
                  Tên nhiệm vụ *
                </label>
                <input
                  type="text"
                  required
                  placeholder="VD: Cập nhật giao thức WebSocket STT sub-second"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Mô tả chi tiết
                </label>
                <textarea
                  rows={3}
                  placeholder="Mô tả tiêu chí nghiệm thu (Acceptance criteria)..."
                  value={newTaskDescription}
                  onChange={(e) => setNewTaskDescription(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Mức độ ưu tiên
                  </label>
                  <select
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as TaskPriorityKey)}
                    className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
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
                    className="w-full px-3 py-2 text-xs font-mono font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Giao cho thành viên phòng ban
                </label>
                <select
                  value={newTaskAssigneeId}
                  onChange={(e) => setNewTaskAssigneeId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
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

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAddTaskOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Hủy Bỏ
                </button>
                <button
                  type="submit"
                  disabled={isCreatingTask}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isCreatingTask ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Đang lưu...</span>
                    </>
                  ) : (
                    <span>Tạo Task Mới</span>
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
