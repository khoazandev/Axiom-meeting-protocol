'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { ChartCard } from '@/components/charts/ChartCard';
import { CHART_COLORS } from '@/components/charts/chartTheme';
import { useSpaceAnalytics } from '@/hooks/useSpaceAnalytics';
import {
  ArrowRight,
  Plus,
  Search,
  TrendingUp,
  AlertTriangle,
  Link2,
  Calendar,
  Clock,
  Users,
  UserPlus,
  UserMinus,
  Scissors,
  Lock,
} from 'lucide-react';
import { Issue, JiraProject, OrgMemberDetail, SpaceCapacityResponse, jiraApi } from '@/lib/api';
import { generateInitialsAvatar } from '@/components/profile/UserProfileModal';
import { getErrorMessage } from '@/lib/errors';
import {
  CanonicalStatusKey,
  SPACE_STATUS_COLUMNS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_TYPES,
  getAllowedChildWorkType,
  getLabelBadgeClass,
  getPriorityMeta,
  getStatusMeta,
  getTypeMeta,
} from './spaceConstants';

const DonutChart = dynamic(() => import('@/components/charts/DonutChart'), { ssr: false });
const BarListChart = dynamic(() => import('@/components/charts/BarListChart'), { ssr: false });
const TrendChart = dynamic(() => import('@/components/charts/TrendChart'), { ssr: false });

const STATUS_CHART_COLORS: Record<CanonicalStatusKey, string> = {
  TODO: CHART_COLORS.muted,
  IN_PROGRESS: CHART_COLORS.primary,
  IN_REVIEW: CHART_COLORS.warning,
  DONE: CHART_COLORS.success,
};

// ── 1. SPACE SUMMARY VIEW (TO DO -> INPROGRESS -> REVIEW -> DONE) ────────────
interface SpaceSummaryViewProps {
  space: JiraProject;
  issues: Issue[];
  members: OrgMemberDetail[];
  capacity?: SpaceCapacityResponse | null;
  canManageRoster?: boolean;
  onSelectIssue: (issue: Issue) => void;
  onJumpToBoard?: (status?: CanonicalStatusKey) => void;
  onRosterChanged?: () => void;
  onNotify?: (msg: string) => void;
}

export function SpaceSummaryView({
  space,
  issues,
  members,
  capacity,
  canManageRoster = false,
  onSelectIssue,
  onJumpToBoard,
  onRosterChanged,
  onNotify,
}: SpaceSummaryViewProps) {
  const [updatingRosterUid, setUpdatingRosterUid] = useState<string | null>(null);
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);

  const handleAddMemberToProject = async (userId: string, fullName: string) => {
    setUpdatingRosterUid(userId);
    try {
      await jiraApi.upsertSpaceMember(space.id, { user_id: userId, space_role: 'EDITOR' });
      onNotify?.(`Đã thêm "${fullName}" vào dự án ${space.key}.`);
      onRosterChanged?.();
    } catch (err) {
      onNotify?.(getErrorMessage(err, 'Không thể thêm nhân sự vào dự án.'));
    } finally {
      setUpdatingRosterUid(null);
    }
  };

  const handleWithdrawMemberFromProject = async (userId: string, fullName: string) => {
    setUpdatingRosterUid(userId);
    try {
      await jiraApi.removeSpaceMember(space.id, userId);
      onNotify?.(`Đã rút "${fullName}" khỏi dự án ${space.key} (giải phóng lịch rảnh).`);
      onRosterChanged?.();
    } catch (err) {
      onNotify?.(getErrorMessage(err, 'Không thể rút nhân sự khỏi dự án.'));
    } finally {
      setUpdatingRosterUid(null);
    }
  };
  const total = issues.length;
  const countsByStatus = useMemo(() => {
    const map: Record<CanonicalStatusKey, number> = {
      TODO: 0,
      IN_PROGRESS: 0,
      IN_REVIEW: 0,
      DONE: 0,
    };
    for (const it of issues) {
      const k = getStatusMeta(it.status).key;
      map[k] += 1;
    }
    return map;
  }, [issues]);

  const analytics = useSpaceAnalytics(space.id, 30);
  const statusChartData = SPACE_STATUS_COLUMNS.map((c) => ({
    name: c.shortLabel,
    value: countsByStatus[c.key],
    color: STATUS_CHART_COLORS[c.key],
  })).filter((d) => d.value > 0);
  const priorityChartData = WORK_ITEM_PRIORITIES.map((p) => ({
    name: p.label,
    count: issues.filter((i) => getPriorityMeta(i.priority).key === p.key).length,
  }));
  const typeChartData = WORK_ITEM_TYPES.map((t) => ({
    name: t.key,
    count: issues.filter((i) => (i.type || 'TASK').toUpperCase() === t.key).length,
  }));
  const workloadData = (analytics.data?.workload ?? []).map((w) => ({
    name: w.name === 'unassigned' ? 'Chưa giao' : w.name,
    open: w.open,
    done: w.done,
  }));
  const burndownData = analytics.data?.burndown ?? [];
  const throughputData = analytics.data?.throughput ?? [];
  const trendNote = 'Số liệu ước lượng';

  const completionPct = total > 0 ? Math.round((countsByStatus.DONE / total) * 100) : 0;

  const overdueIssues = useMemo(() => {
    const todayTs = new Date().setHours(0, 0, 0, 0);
    return issues.filter(
      (i) =>
        i.due_date &&
        new Date(i.due_date).getTime() < todayTs &&
        getStatusMeta(i.status).key !== 'DONE'
    );
  }, [issues]);

  return (
    <div className="space-y-3.5">
      {/* Workflow Pipeline Banner: TO DO -> INPROGRESS -> REVIEW -> DONE */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 p-3.5 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Luồng Trạng Thái Space (TO DO → INPROGRESS → REVIEW → DONE)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tổng cộng {total} work items trong Space{' '}
              <span className="font-mono font-bold">{space.key}</span> • Hoàn thành {completionPct}%
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-600 dark:text-emerald-400">
            <TrendingUp size={15} />
            <span>
              {countsByStatus.DONE}/{total} DONE
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {SPACE_STATUS_COLUMNS.map((col, idx) => {
            const count = countsByStatus[col.key];
            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
            return (
              <div key={col.key} className="relative flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => onJumpToBoard?.(col.key)}
                  className={`flex-1 min-w-0 p-3 rounded-xl border text-left transition-all hover:shadow-sm cursor-pointer ${col.badgeCls}`}
                >
                  <div className="flex items-center justify-between text-[10.5px] font-black tracking-wider">
                    <span className="flex items-center gap-1.5 truncate">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotColor}`} />
                      <span className="truncate">{col.shortLabel}</span>
                    </span>
                    <span className="font-mono opacity-80 shrink-0">{pct}%</span>
                  </div>
                  <div className="text-xl font-black mt-1">{count}</div>
                  <div className="w-full h-1.5 rounded-full bg-black/5 dark:bg-white/10 mt-1.5 overflow-hidden">
                    <div className={`h-full ${col.dotColor}`} style={{ width: `${pct}%` }} />
                  </div>
                </button>
                {idx < SPACE_STATUS_COLUMNS.length - 1 && (
                  <ArrowRight
                    size={15}
                    className="hidden lg:block text-slate-300 dark:text-slate-600 shrink-0"
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        <ChartCard title="Phân bổ trạng thái" empty={statusChartData.length === 0}>
          <DonutChart
            data={statusChartData}
            ariaLabel="Biểu đồ tròn phân bổ trạng thái công việc"
          />
        </ChartCard>
        <ChartCard title="Theo mức độ ưu tiên" empty={total === 0}>
          <BarListChart
            data={priorityChartData}
            series={[{ key: 'count', label: 'Số việc' }]}
            colorByCategory
            ariaLabel="Biểu đồ cột số việc theo mức độ ưu tiên"
          />
        </ChartCard>
        <ChartCard title="Theo loại công việc" empty={total === 0}>
          <BarListChart
            data={typeChartData}
            series={[{ key: 'count', label: 'Số việc' }]}
            colorByCategory
            ariaLabel="Biểu đồ cột số việc theo loại công việc"
          />
        </ChartCard>
        <ChartCard
          title="Khối lượng theo thành viên"
          loading={analytics.loading}
          error={analytics.error}
          onRetry={analytics.reload}
          empty={workloadData.length === 0}
        >
          <BarListChart
            data={workloadData}
            layout="vertical"
            stacked
            series={[
              { key: 'open', label: 'Đang mở', color: CHART_COLORS.warning },
              { key: 'done', label: 'Hoàn thành', color: CHART_COLORS.success },
            ]}
            ariaLabel="Biểu đồ khối lượng công việc theo thành viên"
          />
        </ChartCard>
        <ChartCard
          title="Burndown 30 ngày"
          note={trendNote}
          loading={analytics.loading}
          error={analytics.error}
          onRetry={analytics.reload}
          empty={burndownData.length === 0}
        >
          <TrendChart
            data={burndownData}
            series={[
              { key: 'open', label: 'Còn mở', color: CHART_COLORS.primary },
              { key: 'ideal', label: 'Lý tưởng', color: CHART_COLORS.muted, dashed: true },
            ]}
            ariaLabel="Biểu đồ burndown 30 ngày"
          />
        </ChartCard>
        <ChartCard
          title="Tạo mới / hoàn thành"
          note={trendNote}
          loading={analytics.loading}
          error={analytics.error}
          onRetry={analytics.reload}
          empty={throughputData.length === 0}
        >
          <TrendChart
            data={throughputData}
            series={[
              { key: 'created', label: 'Tạo mới', color: CHART_COLORS.info },
              { key: 'completed', label: 'Hoàn thành', color: CHART_COLORS.success },
            ]}
            ariaLabel="Biểu đồ tạo mới và hoàn thành theo ngày"
          />
        </ChartCard>
      </div>

      {/* Hierarchy & Priority Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Work Item Hierarchy Breakdown */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
            Chuỗi Work Types (EPIC → STORY → TASK → BUG)
          </h4>
          <div className="space-y-2.5">
            {WORK_ITEM_TYPES.map((t) => {
              const Icon = t.icon;
              const cnt = issues.filter((i) => (i.type || 'TASK').toUpperCase() === t.key).length;
              return (
                <div
                  key={t.key}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Icon size={15} className={t.iconColor} />
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-100">{t.key}</span>
                      <span className="text-[10.5px] text-slate-400 ml-1.5">{t.levelLabel}</span>
                    </div>
                  </div>
                  <span className="font-mono font-black text-slate-700 dark:text-slate-200 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                    {cnt}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Priority Breakdown */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
            Phân Bổ Mức Độ Ưu Tiên (Priority)
          </h4>
          <div className="space-y-2.5">
            {WORK_ITEM_PRIORITIES.map((p) => {
              const cnt = issues.filter((i) => getPriorityMeta(i.priority).key === p.key).length;
              const pct = total > 0 ? Math.round((cnt / total) * 100) : 0;
              return (
                <div key={p.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                      <span className={`w-2 h-2 rounded-full ${p.dotCls}`} />
                      <span>{p.label}</span>
                    </span>
                    <span className="font-mono text-slate-500">
                      {cnt} ({pct}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className={`h-full ${p.dotCls}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Attention / Urgent & Overdue */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
              Cần Chú Ý / Ưu Tiên Cao
            </h4>
            {overdueIssues.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 text-[10.5px] font-bold">
                <AlertTriangle size={11} />
                <span>{overdueIssues.length} quá hạn</span>
              </span>
            )}
          </div>

          <div className="space-y-2 max-h-52 overflow-y-auto">
            {issues
              .filter(
                (i) =>
                  getStatusMeta(i.status).key !== 'DONE' &&
                  (getPriorityMeta(i.priority).key === 'HIGHEST' ||
                    getPriorityMeta(i.priority).key === 'HIGH' ||
                    overdueIssues.some((ov) => ov.id === i.id))
              )
              .slice(0, 6)
              .map((it) => {
                const pMeta = getPriorityMeta(it.priority);
                const tMeta = getTypeMeta(it.type);
                const TIcon = tMeta.icon;
                const mem = members.find((m) => m.user_id === it.assignee_id);
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => onSelectIssue(it)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 hover:bg-blue-50/50 dark:hover:bg-slate-800 border border-slate-200/70 dark:border-slate-800 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <TIcon size={12} className={tMeta.iconColor} />
                        <span className="font-mono text-[10.5px] font-black text-blue-600">
                          {it.key}
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold border ${pMeta.badgeCls}`}
                        >
                          {pMeta.label}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                        {it.summary}
                      </p>
                    </div>
                    <span className="text-[10.5px] text-slate-400 shrink-0 truncate max-w-[90px]">
                      {mem?.full_name || it.assignee_name || 'Chưa giao'}
                    </span>
                  </button>
                );
              })}

            {issues.length === 0 && (
              <p className="text-xs text-slate-400 italic py-6 text-center">
                Chưa có Work Item nào trong Space này.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ── PROJECT EFFORT ESTIMATION & TEAM AVAILABILITY / ROSTER MATRIX (8H/DAY) ── */}
      {capacity && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Users size={16} className="text-blue-600" />
                <span>Dự Toán Thời Gian & Lịch Rảnh Nhân Sự Team (Quỹ 8h/ngày)</span>
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Khung thời gian dự án:{' '}
                <strong className="font-mono">{capacity.window_start}</strong> →{' '}
                <strong className="font-mono">{capacity.window_end}</strong> ({capacity.window_days}{' '}
                ngày) • Quy tắc: 1 thành viên = 1 dự án &amp; 1 team, mỗi task thực thi &lt; 8h
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-mono font-bold inline-flex items-center gap-1.5">
                <Clock size={13} />
                <span>
                  Tổng Estimate: {capacity.total_estimated_hours}h (Còn lại{' '}
                  {capacity.remaining_estimated_hours}h)
                </span>
              </span>

              {capacity.timeline_delta_days !== 0 && (
                <span
                  className={`px-3 py-1.5 rounded-xl border font-mono font-bold ${
                    capacity.timeline_delta_days > 0
                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                      : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  }`}
                >
                  Timeline:{' '}
                  {capacity.timeline_delta_days > 0
                    ? `+${capacity.timeline_delta_days} ngày`
                    : `${capacity.timeline_delta_days} ngày`}
                </span>
              )}

              {capacity.needs_breakdown_issue_ids.length > 0 && (
                <span className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-bold inline-flex items-center gap-1">
                  <Scissors size={12} />
                  <span>{capacity.needs_breakdown_issue_ids.length} task cần tách &lt; 8h</span>
                </span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[780px]">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-y border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Thành viên</th>
                  <th className="py-2.5 px-3 w-44">Trạng thái Dự án</th>
                  <th className="py-2.5 px-3">Lịch rảnh theo ngày dự án (Giờ trống)</th>
                  <th className="py-2.5 px-3 w-36 text-right">Tổng giờ trống</th>
                  {canManageRoster && <th className="py-2.5 px-3 w-36 text-right">Điều phối</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {capacity.members.map((m) => {
                  const isManagerHigher =
                    m.role === 'OWNER' || m.role === 'ADMIN' || m.role === 'MANAGER';
                  const isIdleMember =
                    !isManagerHigher && !m.locked_in_other_project_id && m.active_open_hours <= 0;
                  const dayEntries = Object.entries(m.daily_free).slice(0, 7);

                  const isExpanded = expandedMemberId === m.user_id;
                  const memberIssues = issues.filter((it) => it.assignee_id === m.user_id);

                  return (
                    <React.Fragment key={m.user_id}>
                      <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMemberId((prev) => (prev === m.user_id ? null : m.user_id))
                            }
                            className="flex items-center gap-2 text-left w-full group cursor-pointer"
                            title="Nhấn để xem chi tiết công việc của thành viên này"
                          >
                            <img
                              src={m.avatar_url || generateInitialsAvatar(m.full_name)}
                              alt={m.full_name}
                              className="w-7 h-7 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-slate-900 dark:text-slate-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                                  {m.full_name}
                                </span>
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[9.5px] font-mono font-bold text-slate-500">
                                  {m.role}
                                </span>
                                {isIdleMember && (
                                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[9.5px] font-bold">
                                    Đang trống 0h
                                  </span>
                                )}
                              </div>
                              <p className="text-[10.5px] text-slate-400 truncate">
                                {m.department_name || 'Toàn tổ chức'} • Đang nhận{' '}
                                {m.active_open_hours}h ({m.active_open_tasks_count} việc) •{' '}
                                <span className="text-blue-600 dark:text-blue-400 font-semibold">
                                  {isExpanded
                                    ? 'Ẩn chi tiết ▲'
                                    : `Xem ${memberIssues.length} việc ▼`}
                                </span>
                              </p>
                            </div>
                          </button>
                        </td>

                        <td className="py-2.5 px-3">
                          {m.locked_in_other_project_key ? (
                            <span
                              title={`Đang tham gia dự án ${m.locked_in_other_project_name || m.locked_in_other_project_key}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10.5px] font-bold"
                            >
                              <Lock size={10} />
                              <span>Dự án {m.locked_in_other_project_key}</span>
                            </span>
                          ) : m.allocated_to_this_project ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10.5px] font-bold">
                              Thuộc dự án {space.key}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 text-[10.5px] font-semibold">
                              Chưa phân dự án
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap items-center gap-1">
                            {dayEntries.map(([dStr, freeH]) => (
                              <span
                                key={dStr}
                                title={`Ngày ${dStr}: còn trống ${freeH}h / 8h`}
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${
                                  freeH >= 8
                                    ? 'bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                    : freeH > 0
                                      ? 'bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                                      : 'bg-rose-50/80 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                }`}
                              >
                                {dStr.slice(8, 10)}/{dStr.slice(5, 7)}: {freeH}h
                              </span>
                            ))}
                            {capacity.window_days > 7 && (
                              <span className="text-[10.5px] text-slate-400 ml-1">
                                ({m.free_days_count}/{capacity.window_days} ngày còn trống)
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-800 dark:text-slate-100">
                          {m.total_free_hours_in_window}h{' '}
                          <span className="text-[10.5px] font-normal text-slate-400">
                            / {m.window_capacity_hours}h
                          </span>
                        </td>

                        {canManageRoster && (
                          <td className="py-2.5 px-3 text-right">
                            {isManagerHigher || m.user_id === space.created_by_id ? (
                              <span className="text-[10.5px] text-slate-400 font-semibold">
                                Quản lý chung
                              </span>
                            ) : m.locked_in_other_project_key ? (
                              <span className="text-[10.5px] text-amber-600 font-semibold">
                                Bận ở {m.locked_in_other_project_key}
                              </span>
                            ) : m.allocated_to_this_project ? (
                              <button
                                type="button"
                                disabled={updatingRosterUid === m.user_id}
                                onClick={() =>
                                  handleWithdrawMemberFromProject(m.user_id, m.full_name)
                                }
                                className="w-28 shrink-0 px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 text-rose-700 dark:text-rose-300 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <UserMinus size={11} />
                                <span>Rút nhân sự</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={updatingRosterUid === m.user_id}
                                onClick={() => handleAddMemberToProject(m.user_id, m.full_name)}
                                className="w-28 shrink-0 px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 text-blue-700 dark:text-blue-300 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <UserPlus size={11} />
                                <span>Thêm vào</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                      {isExpanded && (
                        <tr className="bg-slate-50/80 dark:bg-slate-800/30">
                          <td colSpan={canManageRoster ? 5 : 4} className="px-4 py-3">
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                  Danh sách công việc của {m.full_name} trong dự án {space.key} (
                                  {memberIssues.length})
                                </span>
                              </div>
                              {memberIssues.length === 0 ? (
                                <p className="text-xs text-slate-400 italic py-1">
                                  Thành viên này chưa có công việc nào trong dự án hiện tại.
                                </p>
                              ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                  {memberIssues.map((task) => {
                                    const tMeta = getTypeMeta(task.work_type || task.type);
                                    const TIcon = tMeta.icon;
                                    const sMeta = getStatusMeta(task.status);
                                    return (
                                      <button
                                        key={task.id}
                                        type="button"
                                        onClick={() => onSelectIssue(task)}
                                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-600 hover:shadow-xs text-left cursor-pointer transition-all"
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <TIcon size={13} className="shrink-0 text-slate-500" />
                                          <span className="font-mono text-[11px] font-bold text-blue-600 shrink-0">
                                            {task.key}
                                          </span>
                                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                            {task.summary}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          {task.estimated_hours ? (
                                            <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                                              {task.estimated_hours}h
                                            </span>
                                          ) : null}
                                          <span
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-black border ${sMeta.badgeCls}`}
                                          >
                                            {sMeta.shortLabel}
                                          </span>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 2. SPACE KANBAN BOARD VIEW ───────────────────────────────────────────────
interface SpaceBoardViewProps {
  space: JiraProject;
  issues: Issue[];
  members: OrgMemberDetail[];
  canEdit: boolean;
  onSelectIssue: (issue: Issue) => void;
  onIssueUpdated: (updated: Issue) => void;
  onOpenCreateForStatus: (status: CanonicalStatusKey) => void;
  onCreateChildItem?: (parent: Issue) => void;
  onNotify: (msg: string) => void;
}

export function SpaceBoardView({
  issues,
  members,
  canEdit,
  onSelectIssue,
  onIssueUpdated,
  onOpenCreateForStatus,
  onCreateChildItem,
  onNotify,
}: SpaceBoardViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('ALL');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<CanonicalStatusKey | null>(null);

  const epicMap = useMemo(() => {
    const m = new Map<string, Issue>();
    for (const i of issues) {
      if ((i.type || '').toUpperCase() === 'EPIC') m.set(i.id, i);
    }
    return m;
  }, [issues]);

  const filteredIssues = useMemo(() => {
    return issues.filter((it) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        if (
          !it.summary.toLowerCase().includes(q) &&
          !it.key.toLowerCase().includes(q) &&
          !(it.description || '').toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      if (typeFilter !== 'ALL' && (it.type || 'TASK').toUpperCase() !== typeFilter) {
        return false;
      }
      if (assigneeFilter === 'UNASSIGNED' && it.assignee_id) return false;
      if (
        assigneeFilter !== 'ALL' &&
        assigneeFilter !== 'UNASSIGNED' &&
        it.assignee_id !== assigneeFilter
      ) {
        return false;
      }
      return true;
    });
  }, [issues, search, typeFilter, assigneeFilter]);

  const handleDropToColumn = async (targetCol: CanonicalStatusKey) => {
    setDragOverCol(null);
    if (!canEdit || !draggedId) return;
    const item = issues.find((i) => i.id === draggedId);
    setDraggedId(null);
    if (!item || getStatusMeta(item.status).key === targetCol) return;

    const optimistic: Issue = { ...item, status: targetCol };
    onIssueUpdated(optimistic);
    try {
      const saved = await jiraApi.updateIssue(item.id, { status: targetCol });
      onIssueUpdated(saved);
    } catch (err) {
      onIssueUpdated(item);
      onNotify(getErrorMessage(err, 'Không thể chuyển cột trạng thái.'));
    }
  };

  return (
    <div className="space-y-3">
      {/* Toolbar (Responsive CLS-safe filter controls) */}
      <div className="bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
        <div className="relative flex-1 min-w-[180px] max-w-sm">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã KEY-i hoặc tên công việc..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          {/* Responsive CLS-safe Type Filter */}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            title="Lọc theo cấp công việc"
            className="w-full sm:w-36 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 truncate"
          >
            <option value="ALL">Mọi loại mục</option>
            <option value="EPIC">EPIC</option>
            <option value="STORY">STORY</option>
            <option value="TASK">TASK</option>
            <option value="BUG">BUG</option>
          </select>

          {/* Responsive CLS-safe Assignee Filter */}
          <select
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            title="Lọc theo nhân sự phụ trách"
            className="w-full sm:w-44 shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 truncate"
          >
            <option value="ALL">Mọi thành viên</option>
            <option value="UNASSIGNED">Chưa phân công</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 4-Column Compact Kanban Grid: TO DO -> IN PROGRESS -> REVIEW -> DONE */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {SPACE_STATUS_COLUMNS.map((col) => {
          const colItems = filteredIssues.filter((i) => getStatusMeta(i.status).key === col.key);
          const isOver = dragOverCol === col.key;

          return (
            <div
              key={col.key}
              onDragOver={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                if (dragOverCol !== col.key) setDragOverCol(col.key);
              }}
              onDragLeave={() => {
                if (dragOverCol === col.key) setDragOverCol(null);
              }}
              onDrop={() => handleDropToColumn(col.key)}
              className={`rounded-xl border flex flex-col min-h-[280px] min-w-0 transition-all ${
                isOver
                  ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20 ring-2 ring-blue-500/20'
                  : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60'
              }`}
            >
              {/* Column Header */}
              <div
                className={`px-3 py-2 rounded-t-xl border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between ${col.headerCls}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full ${col.dotColor} shrink-0`} />
                  <span className="text-[11px] font-black tracking-wider truncate">
                    {col.label}
                  </span>
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold bg-white/80 dark:bg-slate-900/70">
                    {colItems.length}
                  </span>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => onOpenCreateForStatus(col.key)}
                    className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    title={`Tạo Work Item trong cột ${col.label}`}
                  >
                    <Plus size={13} />
                  </button>
                )}
              </div>

              {/* Cards */}
              <div className="p-2 space-y-2 flex-1 overflow-y-auto max-h-[calc(100dvh-280px)] min-h-[200px]">
                {colItems.map((item) => {
                  const wType = (item.work_type || item.type || 'TASK').toUpperCase();
                  const tMeta = getTypeMeta(wType);
                  const TIcon = tMeta.icon;
                  const pMeta = getPriorityMeta(item.priority);
                  const allowedChild = getAllowedChildWorkType(wType);
                  const parentObj = item.parent_id
                    ? issues.find((x) => x.id === item.parent_id)
                    : item.epic_id
                      ? epicMap.get(item.epic_id)
                      : null;
                  const mem = members.find((m) => m.user_id === item.assignee_id);
                  const assigneeName = mem?.full_name || item.assignee_name || 'Chưa giao';
                  const avatarSrc = mem?.avatar_url || generateInitialsAvatar(assigneeName);

                  return (
                    <div
                      key={item.id}
                      draggable={canEdit}
                      onDragStart={() => setDraggedId(item.id)}
                      onDragEnd={() => {
                        setDraggedId(null);
                        setDragOverCol(null);
                      }}
                      onClick={() => onSelectIssue(item)}
                      className={`group/card p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xs hover:shadow-md hover:border-blue-400/70 transition-all cursor-pointer space-y-1.5 ${
                        draggedId === item.id ? 'opacity-50 scale-98' : ''
                      }`}
                    >
                      {/* Top Row: Type Icon + Key (+ Parent Key) + Plain '+' + Priority */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                          <span title={`Work type: ${wType}`} className="inline-flex shrink-0">
                            <TIcon size={13} className={`${tMeta.iconColor} shrink-0`} />
                          </span>
                          <span className="font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300 shrink-0">
                            {item.key}
                          </span>
                          {parentObj && (
                            <span
                              title={`Thuộc ${parentObj.key}: ${parentObj.summary}`}
                              className="font-mono text-[10px] text-slate-400 truncate"
                            >
                              ↳ {parentObj.key}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {canEdit && allowedChild && onCreateChildItem && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onCreateChildItem(item);
                              }}
                              title={`Create child item (${allowedChild})`}
                              className="w-5 h-5 rounded inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 opacity-0 group-hover/card:opacity-100 transition-opacity cursor-pointer"
                            >
                              <Plus size={13} />
                            </button>
                          )}
                          <span
                            className={`px-1.5 py-0.2 rounded-md border text-[9.5px] font-bold shrink-0 ${pMeta.badgeCls}`}
                          >
                            {pMeta.label}
                          </span>
                        </div>
                      </div>

                      {/* Summary */}
                      <p
                        className={`text-xs font-bold leading-snug line-clamp-2 ${
                          col.key === 'DONE'
                            ? 'line-through text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {item.summary}
                      </p>

                      {/* Labels */}
                      {item.labels && item.labels.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {item.labels.slice(0, 3).map((lb) => (
                            <span
                              key={lb}
                              className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold border ${getLabelBadgeClass(lb)}`}
                            >
                              {lb}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Footer: Dependency / Due Date + Assignee */}
                      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                        <div className="flex items-center gap-2 min-w-0">
                          {item.depends_on_key && (
                            <span
                              className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-mono font-bold"
                              title={`Phụ thuộc vào ${item.depends_on_key}`}
                            >
                              <Link2 size={11} />
                              <span>{item.depends_on_key}</span>
                            </span>
                          )}
                          {item.due_date && (
                            <span className="inline-flex items-center gap-1 font-mono truncate">
                              <Calendar size={11} />
                              <span>{item.due_date.slice(5, 10)}</span>
                            </span>
                          )}
                        </div>

                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          title={`Phụ trách: ${assigneeName}`}
                        >
                          <img
                            src={avatarSrc}
                            alt={assigneeName}
                            className="w-5 h-5 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}

                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => onOpenCreateForStatus(col.key)}
                    title={`Tạo thẻ mới trong cột ${col.label}`}
                    aria-label={`Tạo thẻ mới trong cột ${col.label}`}
                    className="group/add w-full min-h-[64px] rounded-lg border border-dashed border-border hover:border-primary bg-card/40 hover:bg-primary/5 flex items-center justify-center transition-all cursor-pointer active:scale-[0.99]"
                  >
                    <span className="w-8 h-8 rounded-full bg-muted/80 group-hover/add:bg-primary text-muted-foreground group-hover/add:text-primary-foreground flex items-center justify-center transition-colors shadow-2xs">
                      <Plus size={16} strokeWidth={2.25} />
                    </span>
                  </button>
                ) : (
                  colItems.length === 0 && (
                    <div className="py-10 text-center text-[11px] text-muted-foreground border border-dashed border-border rounded-xl">
                      Chưa có thẻ trong cột {col.label}
                    </div>
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
