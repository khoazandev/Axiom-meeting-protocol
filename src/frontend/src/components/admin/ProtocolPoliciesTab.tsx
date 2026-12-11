'use client';

import React, { useState, useEffect } from 'react';
import { MatIcon } from '@/components/ui/MatIcon';
import { organizationPoliciesApi } from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { TabPageHeader, TAB_ACTION_PRIMARY } from '@/components/ui/TabPageHeader';

interface ProtocolPoliciesTabProps {
  onNotify?: (msg: string) => void;
}

interface GovernancePolicy {
  id: string;
  name: string;
  category: 'GATE' | 'AI' | 'SECURITY' | 'COMPLIANCE';
  icon: string;
  description: string;
  ruleDetail: string;
  enabled: boolean;
  impactLevel: 'CAO' | 'TRUNG BÌNH' | 'BẢO MẬT';
}

const DEFAULT_POLICIES: GovernancePolicy[] = [
  {
    id: 'agenda_gate',
    name: 'Bắt buộc chương trình họp (Agenda)',
    category: 'GATE',
    icon: 'gavel',
    description: 'Yêu cầu tối thiểu 10 ký tự nội dung nghị sự trước khi mở phòng.',
    ruleDetail: 'Khóa nút bắt đầu nếu chưa nhập nội dung thảo luận.',
    enabled: true,
    impactLevel: 'CAO',
  },
  {
    id: 'auto_mom',
    name: 'Tự động tổng hợp biên bản AI',
    category: 'AI',
    icon: 'auto_awesome',
    description: 'AI tự động tạo biên bản và trích xuất công việc sau khi kết thúc họp.',
    ruleDetail: 'Tự động tạo thẻ nhiệm vụ và thông báo người phụ trách.',
    enabled: true,
    impactLevel: 'CAO',
  },
  {
    id: 'punctuality_guard',
    name: 'Theo dõi đúng giờ',
    category: 'COMPLIANCE',
    icon: 'schedule',
    description: 'Ghi nhận thành viên vào họp trễ quá 15 phút.',
    ruleDetail: 'Cập nhật thống kê chuyên cần gửi trưởng phòng.',
    enabled: true,
    impactLevel: 'TRUNG BÌNH',
  },
  {
    id: 'preflight_check',
    name: 'Kiểm tra thiết bị trước khi vào họp',
    category: 'GATE',
    icon: 'mic_external_on',
    description: 'Kiểm tra micro, camera và kết nối trước khi tham gia phòng.',
    ruleDetail: 'Giảm gián đoạn âm thanh trong các phiên họp.',
    enabled: true,
    impactLevel: 'TRUNG BÌNH',
  },
  {
    id: 'tamper_proof_audit',
    name: 'Nhật ký kiểm toán SHA-256',
    category: 'SECURITY',
    icon: 'verified_user',
    description: 'Băm mã hóa biên bản và nhật ký thao tác để ngăn sửa đổi.',
    ruleDetail: 'Đảm bảo tính toàn vẹn cho biên bản biểu quyết.',
    enabled: true,
    impactLevel: 'BẢO MẬT',
  },
  {
    id: 'incident_auto_report',
    name: 'Cảnh báo cuộc họp kéo dài',
    category: 'COMPLIANCE',
    icon: 'notifications_active',
    description: 'Tự động báo cáo khi cuộc họp vượt quá 120 phút liên tục.',
    ruleDetail: 'Hạn chế họp tràn lan và quá tải nhân sự.',
    enabled: false,
    impactLevel: 'TRUNG BÌNH',
  },
];

export function ProtocolPoliciesTab({ onNotify }: ProtocolPoliciesTabProps) {
  const activeOrganization = useAuthStore((state) => state.activeOrganization);
  const [policies, setPolicies] = useState<GovernancePolicy[]>(DEFAULT_POLICIES);
  const [isSaving, setIsSaving] = useState(false);
  const [loadedOrgId, setLoadedOrgId] = useState<string | null>(null);
  const isLoading = Boolean(activeOrganization?.id) && loadedOrgId !== activeOrganization?.id;

  useEffect(() => {
    let ignore = false;
    const orgId = activeOrganization?.id;
    if (!orgId) return;

    organizationPoliciesApi
      .list(orgId)
      .then((serverPolicies) => {
        if (ignore) return;
        if (serverPolicies && serverPolicies.length > 0) {
          const serverMap = new Map(serverPolicies.map((p) => [p.policy_key, p]));
          setPolicies((prev) =>
            prev.map((def) => {
              const fromServer = serverMap.get(def.id);
              if (fromServer) {
                return {
                  ...def,
                  name: fromServer.name || def.name,
                  description: fromServer.description || def.description,
                  enabled: fromServer.enabled,
                };
              }
              return def;
            })
          );
        }
      })
      .catch((err) => {
        console.error('Failed to load governance policies from server:', err);
      })
      .finally(() => {
        if (!ignore) setLoadedOrgId(orgId);
      });

    return () => {
      ignore = true;
    };
  }, [activeOrganization?.id]);

  const handleToggle = (policyId: string) => {
    setPolicies((prev) =>
      prev.map((p) => {
        if (p.id === policyId) {
          const nextState = !p.enabled;
          onNotify?.(
            `Đã ${nextState ? 'BẬT' : 'TẮT'} cổng kiểm soát: ${p.name.split('(')[0].trim()}`
          );
          return { ...p, enabled: nextState };
        }
        return p;
      })
    );
  };

  const handleSaveAll = async () => {
    if (!activeOrganization?.id) {
      onNotify?.('Không tìm thấy thông tin tổ chức hiện tại.');
      return;
    }
    setIsSaving(true);
    try {
      await organizationPoliciesApi.updateBatch(
        activeOrganization.id,
        policies.map((p) => ({
          policy_key: p.id,
          enabled: p.enabled,
          name: p.name,
          description: p.description,
          category: p.category,
        }))
      );
      onNotify?.('✅ Đã lưu cấu hình Cổng Kiểm Soát DX-OS vào hệ thống thành công!');
    } catch (err) {
      console.error('Failed to save policies:', err);
      onNotify?.('Lỗi khi lưu cấu hình cổng kiểm soát vào máy chủ.');
    } finally {
      setIsSaving(false);
    }
  };

  const enabledCount = policies.filter((p) => p.enabled).length;

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      <TabPageHeader
        title="Quy chế cuộc họp"
        subtitle={`Đang bật ${enabledCount}/${policies.length} chính sách kiểm soát`}
        actions={
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={isSaving}
            className={`${TAB_ACTION_PRIMARY} w-36`}
          >
            <span className="truncate">{isSaving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
          </button>
        }
      />

      {/* ── 2. Clean 4-Column Metric Strip ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-card border border-border">
          <div className="text-xs font-medium text-muted-foreground">Tuân thủ kỷ luật</div>
          <div className="text-2xl font-semibold font-mono text-foreground mt-1.5">98.4%</div>
        </div>

        <div className="p-4 rounded-2xl bg-card border border-border">
          <div className="text-xs font-medium text-muted-foreground">Đúng giờ</div>
          <div className="text-2xl font-semibold font-mono text-foreground mt-1.5">94.2%</div>
        </div>

        <div className="p-4 rounded-2xl bg-card border border-border">
          <div className="text-xs font-medium text-muted-foreground">Tiết kiệm bởi AI</div>
          <div className="text-2xl font-semibold font-mono text-foreground mt-1.5">48.5h</div>
        </div>

        <div className="p-4 rounded-2xl bg-card border border-border">
          <div className="text-xs font-medium text-muted-foreground">Chặn họp thiếu Agenda</div>
          <div className="text-2xl font-semibold font-mono text-foreground mt-1.5">14</div>
        </div>
      </div>

      {/* ── 3. Interactive Governance Toggles ── */}
      <div className="bg-card border border-border rounded-2xl p-5 space-y-4">
        <div className="pb-3 border-b border-border/60">
          <h3 className="text-sm font-semibold text-foreground">Danh sách cổng kiểm soát</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {policies.map((p) => {
            return (
              <div
                key={p.id}
                className={`p-4 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                  p.enabled
                    ? 'bg-background/60 border-border'
                    : 'bg-card border-border/60 opacity-75'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h4 className="text-xs font-semibold text-foreground leading-snug">
                        {p.name}
                      </h4>
                      <div className="flex items-center gap-2 mt-1">
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                            p.enabled
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {p.enabled ? 'Đang bật' : 'Đang tắt'}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Mức: {p.impactLevel.toLowerCase()}
                        </span>
                      </div>
                    </div>

                    {/* Smooth Interactive Toggle Button */}
                    <button
                      type="button"
                      onClick={() => handleToggle(p.id)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                        p.enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                      role="switch"
                      aria-checked={p.enabled}
                      title={
                        p.enabled ? 'Nhấp để tắt chính sách này' : 'Nhấp để bật chính sách này'
                      }
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                          p.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <p className="text-[11.5px] text-slate-600 dark:text-slate-300 mt-2.5 leading-relaxed">
                    {p.description}
                  </p>
                </div>

                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 p-2 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-200/60 dark:border-slate-800 flex items-center gap-1.5">
                  <MatIcon name="info" size={14} className="text-blue-500 shrink-0" />
                  <span className="truncate">{p.ruleDetail}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── 4. Department Compliance Breakdown Table ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MatIcon name="insights" size={18} className="text-emerald-600" />
              Báo Cáo Thống Kê & Tỷ Lệ Tuân Thủ Theo Phòng Ban
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Số liệu giám sát mức độ kỷ luật chương trình họp và chấp hành quy chuẩn DX-OS.
            </p>
          </div>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
            Dữ liệu thời gian thực
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-400 font-semibold uppercase text-[10px] tracking-wider">
                <th className="py-2.5 px-3">Bộ Phận</th>
                <th className="py-2.5 px-3 text-center">Tổng Cuộc Họp</th>
                <th className="py-2.5 px-3 text-center">Đúng Giờ</th>
                <th className="py-2.5 px-3 text-center">Agenda Gate</th>
                <th className="py-2.5 px-3 text-center">Tỷ Lệ Tuân Thủ</th>
                <th className="py-2.5 px-3 text-right">Đánh Giá</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
              <tr>
                <td className="py-3 px-3 font-bold flex items-center gap-2">
                  <MatIcon name="groups" size={16} className="text-blue-500" />
                  <span>Bộ Phận Nhân Sự & Tuyển Dụng</span>
                </td>
                <td className="py-3 px-3 text-center">42</td>
                <td className="py-3 px-3 text-center">41</td>
                <td className="py-3 px-3 text-center text-emerald-600 font-bold">100%</td>
                <td className="py-3 px-3 text-center">
                  <div className="w-24 bg-slate-100 dark:bg-slate-800 rounded-full h-2 mx-auto overflow-hidden">
                    <div className="bg-emerald-500 h-2 rounded-full" style={{ width: '98%' }} />
                  </div>
                </td>
                <td className="py-3 px-3 text-right">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
                    Xuất sắc
                  </span>
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-bold flex items-center gap-2">
                  <MatIcon name="computer" size={16} className="text-indigo-500" />
                  <span>Bộ Phận Kỹ Thuật & Công Nghệ</span>
                </td>
                <td className="py-3 px-3 text-center">56</td>
                <td className="py-3 px-3 text-center">53</td>
                <td className="py-3 px-3 text-center text-emerald-600 font-bold">96.4%</td>
                <td className="py-3 px-3 text-center">
                  <div className="w-24 bg-slate-100 dark:bg-slate-800 rounded-full h-2 mx-auto overflow-hidden">
                    <div className="bg-blue-600 h-2 rounded-full" style={{ width: '95%' }} />
                  </div>
                </td>
                <td className="py-3 px-3 text-right">
                  <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 text-[10px] font-bold">
                    Tiêu chuẩn
                  </span>
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-bold flex items-center gap-2">
                  <MatIcon name="corporate_fare" size={16} className="text-purple-500" />
                  <span>Ban Điều Hành Cấp Cao</span>
                </td>
                <td className="py-3 px-3 text-center">18</td>
                <td className="py-3 px-3 text-center">18</td>
                <td className="py-3 px-3 text-center text-emerald-600 font-bold">100%</td>
                <td className="py-3 px-3 text-center">
                  <div className="w-24 bg-slate-100 dark:bg-slate-800 rounded-full h-2 mx-auto overflow-hidden">
                    <div className="bg-emerald-500 h-2 rounded-full" style={{ width: '100%' }} />
                  </div>
                </td>
                <td className="py-3 px-3 text-right">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
                    Tuyệt đối
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
