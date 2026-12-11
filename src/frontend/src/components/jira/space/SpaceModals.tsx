'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Plus,
  Shield,
  Trash2,
  Loader2,
  Paperclip,
  Download,
  Send,
  Link2,
  Check,
  UserPlus,
  ArrowRight,
  GitBranchPlus,
  Tag,
  Clock,
  Scissors,
  AlertTriangle,
} from 'lucide-react';
import {
  Department,
  Issue,
  IssueAttachment,
  IssueComment,
  JiraProject,
  OrgMemberDetail,
  SpaceCapacityResponse,
  SpaceMember,
  Sprint,
  jiraApi,
} from '@/lib/api';
import { generateSpaceKeyFromName } from '@/lib/localJqlParser';
import { getErrorMessage } from '@/lib/errors';
import {
  CanonicalPriorityKey,
  CanonicalStatusKey,
  CanonicalWorkItemType,
  SPACE_STATUS_COLUMNS,
  SPACE_VISIBILITY_META,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_TYPES,
  evaluateAssigneeOptionsForTask,
  getAllowedChildWorkType,
  getLabelBadgeClass,
  getPriorityMeta,
  getRequiredParentWorkType,
  getStatusMeta,
  getTypeMeta,
  toDateInputStr,
} from './spaceConstants';

// ── SHARED LABELS TAG PICKER & CREATOR ──────────────────────────────────────
interface SpaceLabelsInputProps {
  selectedLabels: string[];
  spaceLabels: string[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}

export function SpaceLabelsInput({
  selectedLabels,
  spaceLabels,
  disabled = false,
  onChange,
}: SpaceLabelsInputProps) {
  const [draft, setDraft] = useState('');

  const addLabel = (raw: string) => {
    const clean = raw.trim().replace(/,/g, '');
    if (!clean) return;
    if (!selectedLabels.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      onChange([...selectedLabels, clean]);
    }
    setDraft('');
  };

  const removeLabel = (target: string) => {
    onChange(selectedLabels.filter((x) => x !== target));
  };

  const suggestions = useMemo(
    () =>
      spaceLabels.filter((lb) => !selectedLabels.some((s) => s.toLowerCase() === lb.toLowerCase())),
    [spaceLabels, selectedLabels]
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 min-h-[34px] p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
        {selectedLabels.map((lb) => (
          <span
            key={lb}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-bold ${getLabelBadgeClass(lb)}`}
          >
            <Tag size={10} />
            <span>{lb}</span>
            {!disabled && (
              <button
                type="button"
                onClick={() => removeLabel(lb)}
                className="hover:opacity-75 cursor-pointer"
              >
                <X size={11} />
              </button>
            )}
          </span>
        ))}

        {!disabled && (
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                addLabel(draft);
              }
            }}
            onBlur={() => {
              if (draft.trim()) addLabel(draft);
            }}
            placeholder={
              selectedLabels.length === 0
                ? 'Gõ tên Label rồi nhấn Enter (vd: frontend, api, urgent)...'
                : 'Thêm label...'
            }
            className="flex-1 min-w-[140px] px-1.5 py-0.5 text-xs bg-transparent focus:outline-hidden text-slate-900 dark:text-white"
          />
        )}
      </div>

      {!disabled && suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
          <span className="text-slate-400 font-semibold mr-1">Labels có sẵn trong Space:</span>
          {suggestions.slice(0, 12).map((lb) => (
            <button
              key={lb}
              type="button"
              onClick={() => addLabel(lb)}
              className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-400 text-slate-600 dark:text-slate-300 font-semibold cursor-pointer transition-colors"
            >
              + {lb}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── 1. CREATE SPACE MODAL ────────────────────────────────────────────────────
interface CreateSpaceModalProps {
  orgId: string | null;
  defaultDepartmentId?: string | null;
  departments: Department[];
  orgMembers: OrgMemberDetail[];
  currentUserId?: string | null;
  onClose: () => void;
  onCreated: (space: JiraProject) => void;
  onNotify: (msg: string) => void;
}

export function CreateSpaceModal({
  orgId,
  defaultDepartmentId,
  departments,
  orgMembers,
  currentUserId,
  onClose,
  onCreated,
  onNotify,
}: CreateSpaceModalProps) {
  const [name, setName] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [keyManuallyEdited, setKeyManuallyEdited] = useState(false);
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'PRIVATE' | 'DEPARTMENT' | 'ORGANIZATION'>(
    defaultDepartmentId ? 'DEPARTMENT' : 'ORGANIZATION'
  );
  const [departmentId, setDepartmentId] = useState<string>(
    defaultDepartmentId || departments[0]?.id || ''
  );
  const [defaultAccessRole, setDefaultAccessRole] = useState<'EDITOR' | 'VIEWER'>('EDITOR');
  const [selectedMembers, setSelectedMembers] = useState<
    { user_id: string; space_role: 'SPACE_ADMIN' | 'EDITOR' | 'VIEWER' }[]
  >([]);
  const [pickUserId, setPickUserId] = useState('');
  const [pickRole, setPickRole] = useState<'SPACE_ADMIN' | 'EDITOR' | 'VIEWER'>('EDITOR');
  const [submitting, setSubmitting] = useState(false);

  const derivedKey = useMemo(() => generateSpaceKeyFromName(name) || 'SPC', [name]);
  const effectiveKey = (keyManuallyEdited ? customKey : derivedKey).toUpperCase();

  const availableMembers = useMemo(
    () =>
      orgMembers.filter(
        (m) =>
          m.user_id !== currentUserId && !selectedMembers.some((sm) => sm.user_id === m.user_id)
      ),
    [orgMembers, currentUserId, selectedMembers]
  );

  const handleAddInitialMember = () => {
    if (!pickUserId) return;
    setSelectedMembers((prev) => [...prev, { user_id: pickUserId, space_role: pickRole }]);
    setPickUserId('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotify('Vui lòng nhập tên Space.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await jiraApi.createProject({
        name: name.trim(),
        key: effectiveKey || undefined,
        description: description.trim() || undefined,
        organization_id: orgId || undefined,
        department_id: visibility === 'DEPARTMENT' ? departmentId || undefined : undefined,
        visibility,
        default_access_role: visibility === 'PRIVATE' ? 'VIEWER' : defaultAccessRole,
        statuses: ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'],
        work_types: ['EPIC', 'STORY', 'TASK', 'BUG'],
        strict_hierarchy: true,
        initial_members: selectedMembers,
        auto_deduplicate_key: true,
      });
      onNotify(`Đã khởi tạo Space "${created.name}" (${created.key}) thành công!`);
      onCreated(created);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể khởi tạo Space.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-[min(calc(100vw-1.5rem),36rem)] max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              Khởi Tạo Space Làm Việc Mới
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Thiết lập tên, mã Key, phân quyền Space, chuỗi Work Types và cột trạng thái.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto flex-1">
          {/* Name & Initials Key */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_170px] gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Name (Tên Space) <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Phát Triển Hệ Thống AI"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Key (Chữ cái đầu)
              </label>
              <input
                type="text"
                maxLength={12}
                value={effectiveKey}
                onChange={(e) => {
                  setKeyManuallyEdited(true);
                  setCustomKey(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase());
                }}
                className="w-full px-3 py-2 text-xs font-mono font-black uppercase rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-blue-600 dark:text-blue-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="px-3 py-2 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-800/70 text-[11px] text-blue-800 dark:text-blue-300 flex items-center justify-between gap-2">
            <span>
              Mã Work Item tự tăng tuần tự:{' '}
              <strong className="font-mono">{effectiveKey || 'KEY'}-1</strong>,{' '}
              <strong className="font-mono">{effectiveKey || 'KEY'}-2</strong>... (i++)
            </span>
            {keyManuallyEdited && (
              <button
                type="button"
                onClick={() => {
                  setKeyManuallyEdited(false);
                  setCustomKey('');
                }}
                className="text-[10px] font-bold underline cursor-pointer shrink-0"
              >
                Lấy lại theo tên
              </button>
            )}
          </div>

          {/* Space Work Types Hierarchy: EPIC -> STORY -> TASK -> BUG */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Work Types thuộc Space (Chuỗi phân cấp 4 tầng chặt chẽ)
            </label>
            <div className="flex flex-wrap items-center gap-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
              {WORK_ITEM_TYPES.map((wt, idx) => {
                const Icon = wt.icon;
                return (
                  <React.Fragment key={wt.key}>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-black ${wt.badgeCls}`}
                    >
                      <Icon size={12} className={wt.iconColor} />
                      <span>{wt.key}</span>
                    </span>
                    {idx < WORK_ITEM_TYPES.length - 1 && (
                      <ArrowRight size={13} className="text-slate-400 shrink-0" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Mô tả mục tiêu Space
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Mô tả phạm vi dự án, nhóm làm việc hoặc quy chuẩn trong Space..."
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Space Permissions */}
          <div className="space-y-2.5">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Space Permissions (Phân quyền truy cập Space)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {SPACE_VISIBILITY_META.map((opt) => {
                const Icon = opt.icon;
                const active = visibility === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setVisibility(opt.key)}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/50 ring-2 ring-blue-500/15'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                      <Icon size={14} className={active ? 'text-blue-600' : 'text-slate-400'} />
                      <span className="truncate">{opt.shortLabel}</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>

            {visibility === 'DEPARTMENT' && departments.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Phòng ban sở hữu
                  </label>
                  <select
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Quyền mặc định trong phòng ban
                  </label>
                  <select
                    value={defaultAccessRole}
                    onChange={(e) => setDefaultAccessRole(e.target.value as 'EDITOR' | 'VIEWER')}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    <option value="EDITOR">Editor (Tạo & cập nhật Work Items)</option>
                    <option value="VIEWER">Viewer (Chỉ xem)</option>
                  </select>
                </div>
              </div>
            )}

            {visibility === 'ORGANIZATION' && (
              <div className="pt-1">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Quyền mặc định cho thành viên tổ chức
                </label>
                <select
                  value={defaultAccessRole}
                  onChange={(e) => setDefaultAccessRole(e.target.value as 'EDITOR' | 'VIEWER')}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                >
                  <option value="EDITOR">Editor (Cộng tác tạo & kéo thả Work Items)</option>
                  <option value="VIEWER">Viewer (Chỉ xem tiến độ, không chỉnh sửa)</option>
                </select>
              </div>
            )}

            {orgMembers.length > 0 && (
              <div className="pt-1 space-y-2">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Thêm thành viên cụ thể vào Space (Tùy chọn)
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={pickUserId}
                    onChange={(e) => setPickUserId(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    <option value="">-- Chọn nhân sự --</option>
                    {availableMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.full_name} ({m.email})
                      </option>
                    ))}
                  </select>
                  <select
                    value={pickRole}
                    onChange={(e) =>
                      setPickRole(e.target.value as 'SPACE_ADMIN' | 'EDITOR' | 'VIEWER')
                    }
                    className="w-32 shrink-0 px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    <option value="EDITOR">Editor</option>
                    <option value="VIEWER">Viewer</option>
                    <option value="SPACE_ADMIN">Space Admin</option>
                  </select>
                  <button
                    type="button"
                    disabled={!pickUserId}
                    onClick={handleAddInitialMember}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Thêm
                  </button>
                </div>

                {selectedMembers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {selectedMembers.map((sm) => {
                      const mem = orgMembers.find((m) => m.user_id === sm.user_id);
                      return (
                        <span
                          key={sm.user_id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                        >
                          <span className="truncate max-w-[140px]">
                            {mem?.full_name || sm.user_id}
                          </span>
                          <span className="text-[9.5px] font-mono px-1.5 py-0.2 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                            {sm.space_role}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedMembers((prev) =>
                                prev.filter((x) => x.user_id !== sm.user_id)
                              )
                            }
                            className="text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Default 4 Statuses */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Statuses (4 cột luồng công việc mặc định)
            </label>
            <div className="grid grid-cols-4 gap-2">
              {SPACE_STATUS_COLUMNS.map((col, idx) => (
                <div
                  key={col.key}
                  className={`px-2.5 py-2 rounded-xl border text-center text-[11px] font-black tracking-wide flex items-center justify-center gap-1.5 ${col.badgeCls}`}
                >
                  <span className={`w-2 h-2 rounded-full ${col.dotColor} shrink-0`} />
                  <span className="truncate">
                    {idx + 1}. {col.shortLabel}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              <span>Khởi tạo Space</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── 2. SPACE PERMISSIONS & SETTINGS MODAL ───────────────────────────────────
interface SpacePermissionsModalProps {
  space: JiraProject;
  departments: Department[];
  orgMembers: OrgMemberDetail[];
  canManage: boolean;
  onClose: () => void;
  onUpdated: (updated: JiraProject) => void;
  onDeleted: (deletedId: string) => void;
  onNotify: (msg: string) => void;
}

export function SpacePermissionsModal({
  space,
  departments,
  orgMembers,
  canManage,
  onClose,
  onUpdated,
  onDeleted,
  onNotify,
}: SpacePermissionsModalProps) {
  const [name, setName] = useState(space.name);
  const [description, setDescription] = useState(space.description || '');
  const [visibility, setVisibility] = useState<'PRIVATE' | 'DEPARTMENT' | 'ORGANIZATION'>(
    ((space.visibility || 'ORGANIZATION').toUpperCase() as
      'PRIVATE' | 'DEPARTMENT' | 'ORGANIZATION') || 'ORGANIZATION'
  );
  const [departmentId, setDepartmentId] = useState(space.department_id || departments[0]?.id || '');
  const [defaultAccessRole, setDefaultAccessRole] = useState<string>(
    space.default_access_role || 'EDITOR'
  );
  const [members, setMembers] = useState<SpaceMember[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [pickUserId, setPickUserId] = useState('');
  const [pickRole, setPickRole] = useState<'SPACE_ADMIN' | 'EDITOR' | 'VIEWER'>('EDITOR');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let ignore = false;
    jiraApi
      .getSpaceMembers(space.id)
      .then((list) => {
        if (!ignore) setMembers(list || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!ignore) setLoadingMembers(false);
      });
    return () => {
      ignore = true;
    };
  }, [space.id]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    try {
      const updated = await jiraApi.updateProject(space.id, {
        name: name.trim(),
        description,
        visibility,
        department_id: visibility === 'DEPARTMENT' ? departmentId || null : null,
        default_access_role: visibility === 'PRIVATE' ? 'VIEWER' : defaultAccessRole,
      });
      onNotify('Đã cập nhật cấu hình & quyền truy cập Space.');
      onUpdated(updated);
      onClose();
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật Space.'));
    } finally {
      setSaving(false);
    }
  };

  const handleAddOrUpdateMember = async (uid: string, role: string) => {
    if (!canManage || !uid) return;
    try {
      const saved = await jiraApi.upsertSpaceMember(space.id, {
        user_id: uid,
        space_role: role,
      });
      setMembers((prev) => {
        const exists = prev.some((m) => m.user_id === uid);
        return exists ? prev.map((m) => (m.user_id === uid ? saved : m)) : [...prev, saved];
      });
      setPickUserId('');
      onNotify('Đã cập nhật thành viên Space.');
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể phân quyền thành viên.'));
    }
  };

  const handleRemoveMember = async (uid: string) => {
    if (!canManage) return;
    try {
      await jiraApi.removeSpaceMember(space.id, uid);
      setMembers((prev) => prev.filter((m) => m.user_id !== uid));
      onNotify('Đã gỡ thành viên khỏi Space.');
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể gỡ thành viên.'));
    }
  };

  const handleDeleteSpace = async () => {
    if (!canManage) return;
    if (
      !window.confirm(
        `Xóa Space "${space.name}" (${space.key}) và toàn bộ Work Items bên trong? Hành động này không thể hoàn tác.`
      )
    ) {
      return;
    }
    try {
      await jiraApi.deleteProject(space.id);
      onNotify(`Đã xóa Space "${space.name}".`);
      onDeleted(space.id);
      onClose();
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể xóa Space.'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-[min(calc(100vw-1.5rem),36rem)] max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Shield size={18} className="text-blue-600" />
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Space Permissions & Cài Đặt ({space.key})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Quản lý mức hiển thị và vai trò thành viên trong Space.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSaveSettings} className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Tên Space
              </label>
              <input
                type="text"
                disabled={!canManage}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Mã Key
              </label>
              <input
                type="text"
                disabled
                value={space.key}
                className="w-full px-3 py-2 text-xs font-mono font-black rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 text-slate-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Mô tả
            </label>
            <textarea
              rows={2}
              disabled={!canManage}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Mức độ truy cập (Visibility)
              </label>
              <select
                disabled={!canManage}
                value={visibility}
                onChange={(e) =>
                  setVisibility(e.target.value as 'PRIVATE' | 'DEPARTMENT' | 'ORGANIZATION')
                }
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              >
                <option value="PRIVATE">Private (Chỉ thành viên Space)</option>
                <option value="DEPARTMENT">Department (Theo phòng ban)</option>
                <option value="ORGANIZATION">Organization (Toàn tổ chức)</option>
              </select>
            </div>

            {visibility === 'DEPARTMENT' ? (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Phòng ban áp dụng
                </label>
                <select
                  disabled={!canManage}
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : visibility === 'ORGANIZATION' ? (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Quyền mặc định toàn tổ chức
                </label>
                <select
                  disabled={!canManage}
                  value={defaultAccessRole}
                  onChange={(e) => setDefaultAccessRole(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                >
                  <option value="EDITOR">Editor (Được sửa)</option>
                  <option value="VIEWER">Viewer (Chỉ xem)</option>
                </select>
              </div>
            ) : null}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Danh sách thành viên Space ({members.length})
            </label>

            {canManage && orgMembers.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={pickUserId}
                  onChange={(e) => setPickUserId(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">-- Mời thêm thành viên vào Space --</option>
                  {orgMembers
                    .filter((om) => !members.some((m) => m.user_id === om.user_id))
                    .map((om) => (
                      <option key={om.user_id} value={om.user_id}>
                        {om.full_name} ({om.email})
                      </option>
                    ))}
                </select>
                <select
                  value={pickRole}
                  onChange={(e) =>
                    setPickRole(e.target.value as 'SPACE_ADMIN' | 'EDITOR' | 'VIEWER')
                  }
                  className="w-32 shrink-0 px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="EDITOR">Editor</option>
                  <option value="VIEWER">Viewer</option>
                  <option value="SPACE_ADMIN">Space Admin</option>
                </select>
                <button
                  type="button"
                  disabled={!pickUserId}
                  onClick={() => handleAddOrUpdateMember(pickUserId, pickRole)}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer flex items-center gap-1 shrink-0"
                >
                  <UserPlus size={13} />
                  <span>Thêm</span>
                </button>
              </div>
            )}

            <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800">
              {loadingMembers ? (
                <div className="p-4 text-center text-xs text-slate-400">Đang tải...</div>
              ) : members.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400">
                  Space đang áp dụng phân quyền mặc định theo phòng ban/tổ chức.
                </div>
              ) : (
                members.map((m) => (
                  <div
                    key={m.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800 dark:text-slate-200 truncate">
                        {m.full_name || m.email || m.user_id}
                      </p>
                      {m.email && (
                        <p className="text-[10.5px] text-slate-400 truncate">{m.email}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        disabled={!canManage}
                        value={m.space_role}
                        onChange={(e) => handleAddOrUpdateMember(m.user_id, e.target.value)}
                        className="w-32 px-2 py-1 text-[11px] font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                      >
                        <option value="SPACE_ADMIN">Space Admin</option>
                        <option value="EDITOR">Editor</option>
                        <option value="VIEWER">Viewer</option>
                      </select>
                      {canManage && m.user_id !== space.created_by_id && (
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(m.user_id)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Gỡ khỏi Space"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-3 flex items-center justify-between border-t border-slate-100 dark:border-slate-800">
            {canManage ? (
              <button
                type="button"
                onClick={handleDeleteSpace}
                className="px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={14} />
                <span>Xóa Space</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Đóng
              </button>
              {canManage && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── 3. CREATE WORK ITEM MODAL (STRICT 4-TIER: EPIC -> STORY -> TASK -> BUG) ──
interface CreateWorkItemModalProps {
  space: JiraProject;
  existingIssues: Issue[];
  sprints: Sprint[];
  members: OrgMemberDetail[];
  capacity?: SpaceCapacityResponse | null;
  parentIssue?: Issue | null;
  defaultStatus?: CanonicalStatusKey;
  defaultDateStr?: string;
  onClose: () => void;
  onCreated: (issue: Issue, newLabels: string[]) => void;
  onNotify: (msg: string) => void;
}

export function CreateWorkItemModal({
  space,
  existingIssues,
  sprints,
  members,
  capacity,
  parentIssue,
  defaultStatus = 'TODO',
  defaultDateStr,
  onClose,
  onCreated,
  onNotify,
}: CreateWorkItemModalProps) {
  const todayStr = toDateInputStr(new Date());
  const defaultDue = useMemo(() => {
    const base = defaultDateStr ? new Date(defaultDateStr) : new Date();
    base.setDate(base.getDate() + 4);
    return toDateInputStr(base);
  }, [defaultDateStr]);

  const byWorkType = useMemo(() => {
    const getItems = (wt: CanonicalWorkItemType) =>
      existingIssues.filter((i) => (i.work_type || i.type || 'TASK').toUpperCase() === wt);
    return {
      EPIC: getItems('EPIC'),
      STORY: getItems('STORY'),
      TASK: getItems('TASK'),
      BUG: getItems('BUG'),
    };
  }, [existingIssues]);

  // If opened from '+' Create Child Item on a parent row/card, lock child work_type strictly!
  const suggestedChildType = useMemo(
    () => (parentIssue ? getAllowedChildWorkType(parentIssue.work_type || parentIssue.type) : null),
    [parentIssue]
  );

  const initialWorkType: CanonicalWorkItemType = useMemo(() => {
    if (suggestedChildType) return suggestedChildType;
    if (byWorkType.STORY.length > 0) return 'TASK';
    if (byWorkType.EPIC.length > 0) return 'STORY';
    return 'EPIC';
  }, [suggestedChildType, byWorkType]);

  const [workType, setWorkType] = useState<CanonicalWorkItemType>(initialWorkType);
  const [parentId, setParentId] = useState<string>(() => {
    if (parentIssue) return parentIssue.id;
    const reqParent = getRequiredParentWorkType(initialWorkType);
    return reqParent ? byWorkType[reqParent][0]?.id || '' : '';
  });

  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<CanonicalPriorityKey>('MEDIUM');
  const [status, setStatus] = useState<CanonicalStatusKey>(defaultStatus);
  const [labels, setLabels] = useState<string[]>([]);
  const [dependsOnId, setDependsOnId] = useState('');
  const [sprintId, setSprintId] = useState(
    parentIssue?.sprint_id || sprints.find((s) => s.status === 'ACTIVE')?.id || ''
  );
  const [estimatedHours, setEstimatedHours] = useState<string>(
    initialWorkType === 'TASK' || initialWorkType === 'BUG' ? '4' : ''
  );
  const [assigneeId, setAssigneeId] = useState('');
  const [startDate, setStartDate] = useState(defaultDateStr || todayStr);
  const [dueDate, setDueDate] = useState(
    initialWorkType === 'TASK' || initialWorkType === 'BUG'
      ? defaultDateStr || todayStr
      : defaultDue
  );
  const [submitting, setSubmitting] = useState(false);

  const parsedEst = useMemo(() => {
    const num = parseFloat(estimatedHours);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [estimatedHours]);

  const needsBreakdownOnCreate =
    (workType === 'TASK' || workType === 'BUG') && parsedEst !== null && parsedEst >= 8;

  const evaluatedAssignees = useMemo(
    () =>
      evaluateAssigneeOptionsForTask(members, capacity, {
        estimatedHours: parsedEst,
        startDateStr: startDate,
        dueDateStr: dueDate,
        workType,
        currentAssigneeId: assigneeId,
      }),
    [members, capacity, parsedEst, startDate, dueDate, workType, assigneeId]
  );

  const requiredParentType = getRequiredParentWorkType(workType);
  const validParents = requiredParentType ? byWorkType[requiredParentType] : [];

  const spaceLabelsCatalog = useMemo(() => {
    const s = new Set<string>(space.labels || []);
    for (const it of existingIssues) {
      for (const lb of it.labels || []) s.add(lb);
    }
    return Array.from(s);
  }, [space.labels, existingIssues]);

  const nextKeyNumber = useMemo(() => {
    let maxNum = space.issue_counter || 0;
    for (const item of existingIssues) {
      const parts = item.key.split('-');
      const n = Number(parts[parts.length - 1]);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
    return maxNum + 1;
  }, [space.issue_counter, existingIssues]);

  const handleSwitchWorkType = (nextWt: CanonicalWorkItemType) => {
    if (parentIssue) return; // Locked when creating child from specific parent
    setWorkType(nextWt);
    if ((nextWt === 'TASK' || nextWt === 'BUG') && !estimatedHours) {
      setEstimatedHours('4');
    }
    const reqP = getRequiredParentWorkType(nextWt);
    if (!reqP) {
      setParentId('');
    } else {
      setParentId(byWorkType[reqP][0]?.id || '');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!summary.trim()) {
      onNotify('Vui lòng nhập tiêu đề Work Item.');
      return;
    }
    if (requiredParentType && !parentId) {
      onNotify(
        `Theo phân cấp EPIC -> STORY -> TASK -> BUG, ${workType} bắt buộc phải chọn mục cha (${requiredParentType}).`
      );
      return;
    }
    setSubmitting(true);
    try {
      const created = await jiraApi.createIssue({
        project_id: space.id,
        summary: summary.trim(),
        description: description.trim() || undefined,
        type: workType,
        work_type: workType,
        status,
        priority,
        labels,
        estimated_hours: parsedEst,
        parent_id: requiredParentType ? parentId : undefined,
        depends_on_id: dependsOnId || undefined,
        sprint_id: sprintId || undefined,
        assignee_id: needsBreakdownOnCreate ? undefined : assigneeId || undefined,
        start_date: startDate ? new Date(`${startDate}T08:00:00Z`).toISOString() : undefined,
        due_date: dueDate ? new Date(`${dueDate}T17:30:00Z`).toISOString() : undefined,
      });
      if (needsBreakdownOnCreate) {
        onNotify(
          `Đã tạo ${created.key} (${parsedEst}h >= 8h) và gửi thông báo cho Manager để Work Breakdown (< 8h).`
        );
      } else {
        onNotify(`Đã tạo [${created.work_type || workType}] ${created.key}: ${created.summary}`);
      }
      onCreated(created, labels);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể tạo Work Item.'));
    } finally {
      setSubmitting(false);
    }
  };

  const parentMeta = parentIssue ? getTypeMeta(parentIssue.work_type || parentIssue.type) : null;
  const childMeta = getTypeMeta(workType);
  const ParentIcon = parentMeta?.icon;
  const ChildIcon = childMeta.icon;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-[min(calc(100vw-1.5rem),42rem)] max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-mono text-xs font-black border border-blue-200 dark:border-blue-800">
              {space.key}-{nextKeyNumber}
            </span>
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                {parentIssue ? 'Create Child Item (Tạo Mục Con)' : 'Tạo Work Item Mới'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Chuỗi phân cấp chuẩn của Space: EPIC → STORY → TASK → BUG
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto flex-1">
          {/* Mode A: Create Child Item Suggestion Banner */}
          {parentIssue && parentMeta && ParentIcon ? (
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-blue-50/90 to-indigo-50/90 dark:from-blue-950/40 dark:to-indigo-950/40 border border-blue-200 dark:border-blue-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-black uppercase tracking-wider text-blue-700 dark:text-blue-300 flex items-center gap-1.5">
                  <GitBranchPlus size={14} />
                  <span>Gợi ý Work Type mục con hợp lệ</span>
                </span>
                <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                  Quy tắc: {parentMeta.key} chỉ có thể tạo {childMeta.key}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border font-bold ${parentMeta.badgeCls}`}
                >
                  <ParentIcon size={13} className={parentMeta.iconColor} />
                  <span className="font-mono">{parentIssue.key}</span>
                  <span className="truncate max-w-[180px]">{parentIssue.summary}</span>
                </span>

                <ArrowRight size={15} className="text-blue-600 shrink-0" />

                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border font-black ring-2 ring-blue-500/20 ${childMeta.badgeCls}`}
                >
                  <ChildIcon size={13} className={childMeta.iconColor} />
                  <span>Tạo {childMeta.key}</span>
                </span>
              </div>
            </div>
          ) : (
            /* Mode B: General Work Type Selector enforcing EPIC -> STORY -> TASK -> BUG */
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Work Type thuộc Space (EPIC → STORY → TASK → BUG)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {WORK_ITEM_TYPES.map((t) => {
                  const Icon = t.icon;
                  const active = workType === t.key;
                  const reqP = t.requiredParent;
                  const canCreateThisType = !reqP || byWorkType[reqP].length > 0;

                  return (
                    <button
                      key={t.key}
                      type="button"
                      disabled={!canCreateThisType}
                      onClick={() => handleSwitchWorkType(t.key)}
                      title={
                        canCreateThisType
                          ? `${t.levelLabel} (${t.childHint})`
                          : `Cần có ít nhất 1 ${reqP} trong Space để tạo ${t.key}`
                      }
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        !canCreateThisType
                          ? 'opacity-45 cursor-not-allowed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900'
                          : active
                            ? `${t.badgeCls} ring-2 ring-blue-500/20 cursor-pointer`
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-xs font-black">
                        <span className="flex items-center gap-1.5">
                          <Icon size={14} className={t.iconColor} />
                          <span>{t.key}</span>
                        </span>
                        <span className="text-[9.5px] font-mono opacity-65">L{t.tier}</span>
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {canCreateThisType ? t.levelLabel : `Cần tạo ${reqP} trước`}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Required Parent Selector when workType is STORY / TASK / BUG (and not locked by parentIssue) */}
          {!parentIssue && requiredParentType && (
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Parent ({requiredParentType} cha bắt buộc) <span className="text-rose-500">*</span>
              </label>
              <select
                required
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              >
                {validParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.key}] {p.summary}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Summary */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Tiêu đề {workType} (Summary) <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={`Nhập tiêu đề ${workType} ngắn gọn, rõ mục tiêu...`}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Priority Tag Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Tag Priority (Mức độ ưu tiên) <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {WORK_ITEM_PRIORITIES.slice()
                .reverse()
                .map((p) => {
                  const active = priority === p.key;
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setPriority(p.key)}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? `${p.badgeCls} ring-2 ring-blue-500/20 shadow-2xs`
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${p.dotCls} shrink-0`} />
                      <span>{p.label}</span>
                      {active && <Check size={12} className="shrink-0" />}
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Labels */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Labels (Nhãn phân loại thuộc Space)
            </label>
            <SpaceLabelsInput
              selectedLabels={labels}
              spaceLabels={spaceLabelsCatalog}
              onChange={setLabels}
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Description (Mô tả chi tiết & Tiêu chí nghiệm thu)
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Nhập mô tả chi tiết yêu cầu kỹ thuật, bối cảnh hoặc bước tái hiện lỗi..."
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Status, Assignee, Dates, Sprint & Dependency */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Cột trạng thái (Status)
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as CanonicalStatusKey)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {SPACE_STATUS_COLUMNS.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Estimate Time (giờ • tối ưu &lt; 8h)
              </label>
              <input
                type="number"
                min="0.5"
                max="200"
                step="0.5"
                value={estimatedHours}
                onChange={(e) => {
                  const val = e.target.value;
                  setEstimatedHours(val);
                  if (
                    (workType === 'TASK' || workType === 'BUG') &&
                    parseFloat(val) >= 8 &&
                    assigneeId
                  ) {
                    setAssigneeId('');
                  }
                }}
                placeholder="VD: 4 (giờ)"
                className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Người phụ trách (Ưu tiên người đang trống lịch)
              </label>
              <select
                value={needsBreakdownOnCreate ? '' : assigneeId}
                disabled={needsBreakdownOnCreate}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
              >
                <option value="">
                  {needsBreakdownOnCreate
                    ? 'Cần Work Breakdown < 8h trước khi giao'
                    : 'Chưa phân công'}
                </option>
                {evaluatedAssignees.map((opt) => (
                  <option key={opt.user_id} value={opt.user_id} disabled={opt.disabled}>
                    {opt.detailedLabel}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Ngày bắt đầu (Start Date)
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Ngày kết thúc (Due Date)
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Sprint / Backlog
              </label>
              <select
                value={sprintId}
                onChange={(e) => setSprintId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Backlog</option>
                {sprints
                  .filter((s) => s.status !== 'CLOSED')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.status})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Phụ thuộc vào (Dependency)
              </label>
              <select
                value={dependsOnId}
                onChange={(e) => setDependsOnId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Không phụ thuộc</option>
                {existingIssues.map((it) => (
                  <option key={it.id} value={it.id}>
                    [{it.key}] {it.summary}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {needsBreakdownOnCreate && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
              <div>
                <strong>Estimate {parsedEst}h vượt ngưỡng 1 ngày công (&lt; 8h):</strong> Hệ thống
                sẽ lưu công việc ở trạng thái chưa giao và gửi thông báo tới Manager để thực hiện{' '}
                <strong>Work Breakdown</strong> chia nhỏ về tối ưu &lt; 8h.
              </div>
            </div>
          )}

          <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting || !summary.trim()}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              <span>
                Tạo {workType} ({space.key}-{nextKeyNumber})
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── 4. WORK ITEM DETAIL & EDIT MODAL ────────────────────────────────────────
interface WorkItemDetailModalProps {
  issue: Issue;
  spaceLabels?: string[];
  allIssues: Issue[];
  sprints: Sprint[];
  members: OrgMemberDetail[];
  capacity?: SpaceCapacityResponse | null;
  canEdit: boolean;
  canManageRoster?: boolean;
  onClose: () => void;
  onUpdated: (updated: Issue) => void;
  onBreakdownCompleted?: (originalId: string, splitIssues: Issue[]) => void;
  onDeleted: (deletedId: string) => void;
  onCreateChild?: (parent: Issue) => void;
  onSelectIssue?: (issue: Issue) => void;
  onNotify: (msg: string) => void;
}

export function WorkItemDetailModal({
  issue,
  spaceLabels = [],
  allIssues,
  sprints,
  members,
  capacity,
  canEdit,
  canManageRoster = false,
  onClose,
  onUpdated,
  onBreakdownCompleted,
  onDeleted,
  onCreateChild,
  onSelectIssue,
  onNotify,
}: WorkItemDetailModalProps) {
  const currentWorkType = (issue.work_type || issue.type || 'TASK').toUpperCase();
  const [summary, setSummary] = useState(issue.summary);
  const [description, setDescription] = useState(issue.description || '');
  const [status, setStatus] = useState(getStatusMeta(issue.status).key);
  const [priority, setPriority] = useState(getPriorityMeta(issue.priority).key);
  const [labels, setLabels] = useState<string[]>(issue.labels || []);
  const [estimatedHours, setEstimatedHours] = useState<string>(
    issue.estimated_hours != null ? String(issue.estimated_hours) : ''
  );
  const [assigneeId, setAssigneeId] = useState(issue.assignee_id || '');
  const [parentId, setParentId] = useState(issue.parent_id || '');
  const [dependsOnId, setDependsOnId] = useState(issue.depends_on_id || '');
  const [sprintId, setSprintId] = useState(issue.sprint_id || '');
  const [startDate, setStartDate] = useState(toDateInputStr(issue.start_date || issue.created_at));
  const [dueDate, setDueDate] = useState(toDateInputStr(issue.due_date));

  // Work Breakdown (< 8h) split builder state
  const isExecutableItem = currentWorkType === 'TASK' || currentWorkType === 'BUG';
  const parsedDetailEst = useMemo(() => {
    const num = parseFloat(estimatedHours);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [estimatedHours]);
  const detailNeedsBreakdown = isExecutableItem && parsedDetailEst !== null && parsedDetailEst >= 8;

  const [showBreakdownPanel, setShowBreakdownPanel] = useState(
    Boolean(isExecutableItem && (issue.estimated_hours || 0) >= 8)
  );
  const [breakdownParts, setBreakdownParts] = useState<
    { summary: string; estimated_hours: string; assignee_id: string }[]
  >(() => {
    const totalH = Math.max(8, Number(issue.estimated_hours || 8));
    const numParts = Math.max(2, Math.ceil(totalH / 6));
    const eachH = Math.min(7.5, Math.round((totalH / numParts) * 2) / 2);
    return Array.from({ length: numParts }, (_, idx) => ({
      summary: `${issue.summary} (Phần ${idx + 1})`,
      estimated_hours: String(eachH),
      assignee_id: '',
    }));
  });
  const [submittingBreakdown, setSubmittingBreakdown] = useState(false);

  const detailAssigneeOptions = useMemo(
    () =>
      evaluateAssigneeOptionsForTask(members, capacity, {
        estimatedHours: parsedDetailEst,
        startDateStr: startDate,
        dueDateStr: dueDate,
        workType: currentWorkType,
        currentAssigneeId: assigneeId,
        editingIssue: issue,
      }),
    [members, capacity, parsedDetailEst, startDate, dueDate, currentWorkType, assigneeId, issue]
  );

  const [comments, setComments] = useState<IssueComment[]>([]);
  const [attachments, setAttachments] = useState<IssueAttachment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let ignore = false;
    jiraApi
      .getIssue(issue.id)
      .then((detail) => {
        if (ignore) return;
        setComments(detail.comments || []);
        setAttachments(detail.attachments || []);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [issue.id]);

  const requiredParentType = getRequiredParentWorkType(currentWorkType);
  const allowedChildType = getAllowedChildWorkType(currentWorkType);

  const validParentCandidates = useMemo(
    () =>
      requiredParentType
        ? allIssues.filter(
            (i) =>
              i.id !== issue.id &&
              (i.work_type || i.type || 'TASK').toUpperCase() === requiredParentType
          )
        : [],
    [allIssues, issue.id, requiredParentType]
  );

  const childItems = useMemo(
    () => allIssues.filter((i) => i.parent_id === issue.id),
    [allIssues, issue.id]
  );

  const mergedLabelsCatalog = useMemo(() => {
    const s = new Set<string>(spaceLabels);
    for (const it of allIssues) {
      for (const lb of it.labels || []) s.add(lb);
    }
    return Array.from(s);
  }, [spaceLabels, allIssues]);

  const handleSave = async () => {
    if (!canEdit) return;
    setSaving(true);
    try {
      const updated = await jiraApi.updateIssue(issue.id, {
        summary: summary.trim(),
        description,
        status,
        priority,
        labels,
        estimated_hours: parsedDetailEst,
        assignee_id: detailNeedsBreakdown ? '' : assigneeId || '',
        parent_id: requiredParentType ? parentId : '',
        depends_on_id: dependsOnId,
        sprint_id: sprintId,
        start_date: startDate ? new Date(`${startDate}T08:00:00Z`).toISOString() : undefined,
        due_date: dueDate ? new Date(`${dueDate}T17:30:00Z`).toISOString() : undefined,
      });
      onNotify(`Đã lưu cập nhật ${updated.key}.`);
      onUpdated(updated);
      onClose();
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể cập nhật Work Item.'));
    } finally {
      setSaving(false);
    }
  };

  const handleRunBreakdown = async () => {
    if (!canEdit) return;
    const validPayload = [];
    for (let i = 0; i < breakdownParts.length; i += 1) {
      const p = breakdownParts[i];
      const hrs = parseFloat(p.estimated_hours);
      if (!p.summary.trim()) {
        onNotify(`Vui lòng nhập tiêu đề cho Phần #${i + 1}.`);
        return;
      }
      if (!Number.isFinite(hrs) || hrs <= 0 || hrs >= 8) {
        onNotify(`Phần #${i + 1} phải có Estimate > 0h và < 8h (hiện tại: ${p.estimated_hours}h).`);
        return;
      }
      validPayload.push({
        summary: p.summary.trim(),
        estimated_hours: hrs,
        assignee_id: p.assignee_id || null,
        start_date: startDate ? new Date(`${startDate}T08:00:00Z`).toISOString() : undefined,
        due_date: dueDate ? new Date(`${dueDate}T17:30:00Z`).toISOString() : undefined,
      });
    }

    setSubmittingBreakdown(true);
    try {
      const splitList = await jiraApi.breakdownIssue(issue.id, validPayload);
      onNotify(`Đã Work Breakdown ${issue.key} thành ${splitList.length} công việc < 8h!`);
      onBreakdownCompleted?.(issue.id, splitList);
      onClose();
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể tách nhỏ công việc.'));
    } finally {
      setSubmittingBreakdown(false);
    }
  };

  const handleDelete = async () => {
    if (!canEdit) return;
    if (!window.confirm(`Xóa Work Item ${issue.key}: "${issue.summary}"?`)) return;
    try {
      await jiraApi.deleteIssue(issue.id);
      onNotify(`Đã xóa ${issue.key}.`);
      onDeleted(issue.id);
      onClose();
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể xóa Work Item.'));
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    try {
      const added = await jiraApi.addComment(issue.id, commentText.trim());
      setComments((prev) => [...prev, added]);
      setCommentText('');
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể gửi bình luận.'));
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const att = await jiraApi.uploadAttachment(issue.id, file);
      setAttachments((prev) => [att, ...prev]);
      onNotify(`Đã đính kèm tệp "${att.filename}".`);
    } catch (err) {
      onNotify(getErrorMessage(err, 'Không thể tải tệp đính kèm.'));
    } finally {
      setUploading(false);
    }
  };

  const typeMeta = getTypeMeta(currentWorkType);
  const TypeIcon = typeMeta.icon;
  const childTypeMeta = allowedChildType ? getTypeMeta(allowedChildType) : null;
  const ChildTypeIcon = childTypeMeta?.icon;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-[min(calc(100vw-1.5rem),56rem)] max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-black shrink-0 ${typeMeta.badgeCls}`}
            >
              <TypeIcon size={13} />
              <span>
                {typeMeta.key} • {issue.key}
              </span>
            </span>

            {canEdit && allowedChildType && childTypeMeta && ChildTypeIcon && onCreateChild && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCreateChild(issue);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer hover:shadow-xs transition-all ${childTypeMeta.badgeCls}`}
                title={`Theo phân cấp ${typeMeta.key} -> ${allowedChildType}`}
              >
                <Plus size={13} />
                <ChildTypeIcon size={12} />
                <span>Create child: {allowedChildType}</span>
              </button>
            )}

            {issue.depends_on_key && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold">
                <Link2 size={11} />
                <span>Phụ thuộc {issue.depends_on_key}</span>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto overflow-x-hidden flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_270px] gap-6">
          <div className="space-y-4 min-w-0">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Tiêu đề
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                className="w-full px-3 py-2 text-sm font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Labels
              </label>
              <SpaceLabelsInput
                selectedLabels={labels}
                spaceLabels={mergedLabelsCatalog}
                disabled={!canEdit}
                onChange={setLabels}
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Description
              </label>
              <textarea
                rows={4}
                disabled={!canEdit}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Chưa có mô tả chi tiết..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white leading-relaxed"
              />
            </div>

            {/* Work Breakdown (< 8h) Section for Oversized Tasks or Manager Split */}
            {canEdit && isExecutableItem && (detailNeedsBreakdown || canManageRoster) && (
              <div
                className={`p-3.5 rounded-2xl border space-y-3 ${
                  detailNeedsBreakdown
                    ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                    : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-black text-slate-900 dark:text-white">
                    <Scissors size={14} className="text-amber-600" />
                    <span>
                      {detailNeedsBreakdown
                        ? `Cần Work Breakdown (${parsedDetailEst}h → các task < 8h)`
                        : 'Work Breakdown (Chia nhỏ task < 8h)'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowBreakdownPanel((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    {showBreakdownPanel ? 'Ẩn' : 'Mở tách task'}
                  </button>
                </div>

                {showBreakdownPanel && (
                  <div className="space-y-2.5 pt-1">
                    {breakdownParts.map((part, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-1 sm:grid-cols-[1fr_76px_150px_28px] gap-1.5 items-center"
                      >
                        <input
                          type="text"
                          value={part.summary}
                          onChange={(e) =>
                            setBreakdownParts((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, summary: e.target.value } : x
                              )
                            )
                          }
                          placeholder={`Phần #${idx + 1}`}
                          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-semibold"
                        />
                        <input
                          type="number"
                          min="0.5"
                          max="7.5"
                          step="0.5"
                          value={part.estimated_hours}
                          onChange={(e) =>
                            setBreakdownParts((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, estimated_hours: e.target.value } : x
                              )
                            )
                          }
                          title="Số giờ (< 8h)"
                          className="px-2 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <select
                          value={part.assignee_id}
                          onChange={(e) =>
                            setBreakdownParts((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, assignee_id: e.target.value } : x
                              )
                            )
                          }
                          className="px-2 py-1.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 truncate"
                        >
                          <option value="">Chưa giao</option>
                          {evaluateAssigneeOptionsForTask(members, capacity, {
                            estimatedHours: parseFloat(part.estimated_hours) || 4,
                            startDateStr: startDate,
                            dueDateStr: dueDate,
                            workType: 'TASK',
                            currentAssigneeId: part.assignee_id,
                            editingIssue: issue,
                          }).map((opt) => (
                            <option key={opt.user_id} value={opt.user_id} disabled={opt.disabled}>
                              {opt.compactLabel}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={breakdownParts.length <= 2}
                          onClick={() =>
                            setBreakdownParts((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                          title="Xóa phần này"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setBreakdownParts((prev) => [
                            ...prev,
                            {
                              summary: `${summary} (Phần ${prev.length + 1})`,
                              estimated_hours: '4',
                              assignee_id: '',
                            },
                          ])
                        }
                        className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                      >
                        + Thêm phần nhỏ (&lt; 8h)
                      </button>

                      <button
                        type="button"
                        disabled={submittingBreakdown}
                        onClick={handleRunBreakdown}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {submittingBreakdown
                          ? 'Đang tách...'
                          : `Xác nhận tách ${breakdownParts.length} tasks (< 8h)`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Direct Child Items List */}
            {allowedChildType && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Mục con trực tiếp ({allowedChildType}: {childItems.length})
                  </span>
                  {canEdit && onCreateChild && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onCreateChild(issue);
                      }}
                      className="text-[11px] font-bold text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>Tạo {allowedChildType} con</span>
                    </button>
                  )}
                </div>
                {childItems.length > 0 && (
                  <div className="space-y-1">
                    {childItems.map((ch) => {
                      const chStatus = getStatusMeta(ch.status);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onSelectIssue?.(ch)}
                          className="w-full text-left px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-blue-300 dark:hover:border-blue-700 flex items-center justify-between text-xs cursor-pointer transition-colors"
                          title={`Mở chi tiết ${ch.key}`}
                        >
                          <span className="truncate font-semibold">
                            <strong className="font-mono text-blue-600 mr-1.5">{ch.key}</strong>
                            {ch.summary}
                          </span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-black border shrink-0 ml-2 ${chStatus.badgeCls}`}
                          >
                            {chStatus.shortLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Attachments */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Paperclip size={13} />
                  <span>Tệp đính kèm ({attachments.length})</span>
                </span>
                {canEdit && (
                  <>
                    <input
                      ref={fileRef}
                      type="file"
                      className="hidden"
                      onChange={handleUploadFile}
                    />
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      {uploading ? 'Đang tải...' : '+ Đính kèm'}
                    </button>
                  </>
                )}
              </div>
              {attachments.length > 0 && (
                <div className="space-y-1">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between text-xs"
                    >
                      <span className="truncate font-medium">{att.filename}</span>
                      <a
                        href={jiraApi.getAttachmentDownloadUrl(att.id)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 hover:underline inline-flex items-center gap-1 shrink-0 ml-2"
                      >
                        <Download size={12} />
                        <span>Tải</span>
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Comments */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Thảo luận ({comments.length})
              </span>
              <div className="space-y-2 max-h-36 overflow-y-auto">
                {comments.map((c) => (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs space-y-0.5"
                  >
                    <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        {c.author_name || 'Thành viên'}
                      </span>
                      <span>{new Date(c.created_at).toLocaleString('vi-VN')}</span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">{c.content}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddComment} className="flex items-center gap-2">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Viết bình luận..."
                  className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim()}
                  className="p-2 rounded-xl bg-blue-600 text-white disabled:opacity-40 cursor-pointer"
                >
                  <Send size={13} />
                </button>
              </form>
            </div>
          </div>

          {/* Right Metadata Controls */}
          <div className="space-y-3 bg-slate-50/70 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-200/70 dark:border-slate-800 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">Work Type</label>
              <div
                className={`px-2.5 py-1.5 rounded-lg border font-black flex items-center gap-1.5 ${typeMeta.badgeCls}`}
              >
                <TypeIcon size={13} />
                <span>{typeMeta.key}</span>
              </div>
            </div>

            {requiredParentType && (
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">
                  Parent ({requiredParentType})
                </label>
                <select
                  disabled={!canEdit}
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-semibold"
                >
                  <option value="">-- Chưa gắn --</option>
                  {validParentCandidates.map((p) => (
                    <option key={p.id} value={p.id}>
                      [{p.key}] {p.summary}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">
                Trạng thái (Status)
              </label>
              <select
                disabled={!canEdit}
                value={status}
                onChange={(e) => setStatus(e.target.value as CanonicalStatusKey)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold"
              >
                {SPACE_STATUS_COLUMNS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">
                Độ ưu tiên (Priority)
              </label>
              <select
                disabled={!canEdit}
                value={priority}
                onChange={(e) => setPriority(e.target.value as CanonicalPriorityKey)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold"
              >
                {WORK_ITEM_PRIORITIES.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                <Clock size={11} />
                <span>Estimate (giờ • tối ưu &lt; 8h)</span>
              </label>
              <input
                type="number"
                min="0.5"
                max="200"
                step="0.5"
                disabled={!canEdit}
                value={estimatedHours}
                onChange={(e) => {
                  const v = e.target.value;
                  setEstimatedHours(v);
                  if (isExecutableItem && parseFloat(v) >= 8) {
                    setShowBreakdownPanel(true);
                  }
                }}
                placeholder="VD: 4"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">
                Assignee (Ưu tiên trống lịch)
              </label>
              <select
                disabled={!canEdit || detailNeedsBreakdown}
                value={detailNeedsBreakdown ? '' : assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
              >
                <option value="">
                  {detailNeedsBreakdown ? 'Cần tách < 8h trước khi giao' : 'Chưa phân công'}
                </option>
                {detailAssigneeOptions.map((opt) => (
                  <option key={opt.user_id} value={opt.user_id} disabled={opt.disabled}>
                    {opt.detailedLabel}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">
                Phụ thuộc vào
              </label>
              <select
                disabled={!canEdit}
                value={dependsOnId}
                onChange={(e) => setDependsOnId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Không phụ thuộc</option>
                {allIssues
                  .filter((i) => i.id !== issue.id)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      [{i.key}] {i.summary}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">Sprint</label>
              <select
                disabled={!canEdit}
                value={sprintId}
                onChange={(e) => setSprintId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Backlog</option>
                {sprints.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">Start Date</label>
              <input
                type="date"
                disabled={!canEdit}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">Due Date</label>
              <input
                type="date"
                disabled={!canEdit}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/60 dark:bg-slate-900">
          {canEdit ? (
            <button
              type="button"
              onClick={handleDelete}
              className="px-3 py-1.5 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 size={14} />
              <span>Xóa</span>
            </button>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
            >
              Đóng
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={saving || !summary.trim()}
                onClick={handleSave}
                className="px-5 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
