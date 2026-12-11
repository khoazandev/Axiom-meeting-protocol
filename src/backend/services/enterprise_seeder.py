"""
Enterprise Real Database Clean Reset & Staggered 8h/Day Dataset Seeder for Axiom Meeting Protocol (DX-OS).

Performs a transactional clean reset of legacy domain data and seeds a strictly validated 4-tier
(`EPIC -> STORY -> TASK -> BUG`) dataset anchored around cutoff date `2026-12-08`:
- 1 Enterprise Organization (`Axiom Enterprise`) with 6 Governance Policies & Audit Trail
- 5 Functional Departments, 32 Canonical Accounts (1 Owner, 5 Dept Managers, 25 Specialists, 1 Unjoined Guest; password `password123`)
- 8 Spaces (`strict_hierarchy = True`):
  * 3 Historical Completed Spaces (`AIE0`, `ENG0`, `PROD0`) from `2026-09-01` to `2026-10-31` (`100% DONE`, `CLOSED` Sprints, `VIEWER` archive memberships)
  * 5 Active Department Spaces (`AXM`, `AIE`, `ENG`, `PROD`, `FIN`) from `2026-11-01` to `2027-01-01` (`baseline_start_date = 2026-11-01`, `baseline_end_date = 2027-01-01`, `EDITOR` 1-Project exclusivity)
- Strict `2026-12-08` Cutoff Rule:
  * Every work item with `start_date > 2026-12-08` is `100% TODO`
  * Work items on/before `2026-12-08` progress chronologically across `DONE`, `IN_REVIEW`, and `IN_PROGRESS`
- Staggered Waterfall Schedule (`< 8.0h` per executable `TASK`/`BUG`, max 1 concurrent task per employee per day, `<= 8.0h/day`)
- Space Docs, Departmental & Executive Meetings (COMPLETED <= Dec 8, SCHEDULED > Dec 8), Knowledge Chunks/Docs, Job Openings, and 10 `unscheduled_items` ready for Calendar Drag & Drop.
"""

from __future__ import annotations

import datetime
from datetime import date, timedelta, timezone
import json
import os
from typing import Optional

from sqlalchemy.orm import Session

from src.backend import models
from src.backend.core.security import hash_password
from src.backend.database import SessionLocal, engine
from src.backend.seeds.seed_rbac import seed_roles_and_permissions
from src.backend.services.embedding_service import embedding_service

CUTOFF_DATE = date(2026, 12, 8)
ACTIVE_START_DATE = date(2026, 11, 1)
ACTIVE_END_DATE = date(2027, 1, 1)
HIST_START_DATE = date(2026, 9, 1)
HIST_END_DATE = date(2026, 10, 31)


def _utc_dt(d: date, hour: int = 8, minute: int = 0) -> datetime.datetime:
    return datetime.datetime(d.year, d.month, d.day, hour, minute, 0, tzinfo=timezone.utc)


def clean_existing_domain_data(db: Session) -> None:
    """Delete all legacy domain rows in foreign-key-safe order before seeding fresh data."""
    # Break self-referential and cross-module foreign keys first
    db.query(models.FollowUpTask).update(
        {"issue_id": None, "transcript_segment_id": None, "topic_id": None},
        synchronize_session=False,
    )
    db.query(models.Issue).update(
        {
            "parent_id": None,
            "epic_id": None,
            "depends_on_id": None,
            "transcript_segment_id": None,
            "meeting_id": None,
        },
        synchronize_session=False,
    )
    db.query(models.JiraProject).update(
        {"meeting_id": None},
        synchronize_session=False,
    )
    db.query(models.Department).update(
        {"parent_id": None},
        synchronize_session=False,
    )
    db.flush()

    deletion_order = [
        # Recruitment & evaluation children
        models.OwnerApproval,
        models.HRReview,
        models.AIEvaluation,
        models.InterviewSession,
        models.AssessmentAttempt,
        models.RecruitmentInvitation,
        models.RecruitmentAuditEvent,
        models.RecruitmentApplication,
        models.AssessmentDefinition,
        models.RecruitmentPolicy,
        models.Candidate,
        models.JobOpening,
        models.UserResume,
        # Space / Jira hierarchy (before TranscriptSegment / Meeting)
        models.FollowUpTask,
        models.IssueAttachment,
        models.IssueComment,
        models.UserProjectStar,
        models.Issue,
        models.Sprint,
        models.JiraSpaceDoc,
        models.JiraSpaceMember,
        models.JiraProject,
        # Meeting & extraction children
        models.ExtractionCorrection,
        models.MeetingDecision,
        models.MeetingSummary,
        models.MeetingChatMessage,
        models.KnowledgeChunk,
        models.KnowledgeDocument,
        models.TranscriptSegment,
        models.Topic,
        models.MeetingDocument,
        models.MeetingMember,
        models.Meeting,
        # Governance, notifications & memberships
        models.Notification,
        models.AuditLog,
        models.OrganizationPolicy,
        models.OrganizationInvitation,
        models.DepartmentMember,
        models.Department,
        models.OrganizationMemberPermission,
        models.OrganizationMember,
        models.Organization,
        models.User,
    ]
    for model_cls in deletion_order:
        db.query(model_cls).delete(synchronize_session=False)
    db.flush()


def verify_seeded_dataset_invariants(db: Session, org_id: str) -> dict:
    """
    Hard self-audit run prior to commit:
    1. Every TASK/BUG has 0 < estimated_hours < 8.0 and start_date <= due_date.
    2. Every employee on every calendar day has <= 8.0h daily workload and <= 1 task per day in active Spaces.
    3. Every work item with start_date.date() > 2026-12-08 has status == TODO.
    4. Every work item in historical Spaces (AIE0, ENG0, PROD0) has status == DONE and due_date <= 2026-10-31.
    5. Every active Space (AXM, AIE, ENG, PROD, FIN) spans 2026-11-01 -> 2027-01-01.
    6. Every MEMBER belongs to <= 1 Department and <= 1 non-VIEWER Space.
    """
    projects = (
        db.query(models.JiraProject)
        .filter(models.JiraProject.organization_id == org_id)
        .all()
    )
    proj_by_key = {p.key: p for p in projects}
    assert len(projects) == 8, f"Expected 8 Spaces, got {len(projects)}"

    hist_keys = {"AIE0", "ENG0", "PROD0"}
    active_keys = {"AXM", "AIE", "ENG", "PROD", "FIN"}
    assert set(proj_by_key.keys()) == hist_keys | active_keys

    all_issues = (
        db.query(models.Issue)
        .join(models.JiraProject, models.JiraProject.id == models.Issue.project_id)
        .filter(models.JiraProject.organization_id == org_id)
        .all()
    )
    issue_by_id = {it.id: it for it in all_issues}

    per_user_day_hours: dict[tuple[str, str], float] = {}
    per_user_active_day_count: dict[tuple[str, str], int] = {}

    for it in all_issues:
        proj = proj_by_key[it.key.split("-")[0]]
        assert it.type != models.IssueTypeEnum.SUBTASK, f"Legacy SUBTASK forbidden: {it.key}"
        assert it.start_date is not None and it.due_date is not None, f"Missing dates on {it.key}"
        s_d = it.start_date.date()
        e_d = it.due_date.date()
        assert s_d <= e_d, f"Invalid date range on {it.key}: {s_d} > {e_d}"

        # Hierarchy check
        if it.type == models.IssueTypeEnum.EPIC:
            assert it.parent_id is None
        elif it.type == models.IssueTypeEnum.STORY:
            assert it.parent_id in issue_by_id
            assert issue_by_id[it.parent_id].type == models.IssueTypeEnum.EPIC
        elif it.type in (models.IssueTypeEnum.TASK, models.IssueTypeEnum.BUG):
            assert it.parent_id in issue_by_id
            parent_type = issue_by_id[it.parent_id].type
            assert parent_type in (models.IssueTypeEnum.STORY, models.IssueTypeEnum.TASK)
            assert it.estimated_hours is not None
            assert 0.0 < float(it.estimated_hours) < 8.0, (
                f"{it.key} estimated_hours={it.estimated_hours} must be < 8.0h"
            )

        # Dependency non-overlap check
        if it.depends_on_id:
            dep = issue_by_id[it.depends_on_id]
            assert dep.due_date.date() <= s_d, (
                f"Dependency overlap: {it.key} ({s_d}) starts before {dep.key} ({dep.due_date.date()})"
            )

        # Strict post-cutoff 2026-12-08 => TODO check
        if s_d > CUTOFF_DATE:
            assert it.status == models.IssueStatusEnum.TODO, (
                f"Post-cutoff item {it.key} starting {s_d} must be TODO, got {it.status}"
            )

        # Historical vs Active checks
        if proj.key in hist_keys:
            assert it.status == models.IssueStatusEnum.DONE, (
                f"Historical item {it.key} must be DONE, got {it.status}"
            )
            assert HIST_START_DATE <= s_d and e_d <= HIST_END_DATE
        else:
            assert ACTIVE_START_DATE <= s_d and e_d <= ACTIVE_END_DATE

        # Per-user daily load & non-overlapping active task check
        if (
            it.type in (models.IssueTypeEnum.TASK, models.IssueTypeEnum.BUG)
            and it.assignee_id
            and it.estimated_hours
        ):
            span_days = (e_d - s_d).days + 1
            per_day = float(it.estimated_hours) / span_days
            for offset in range(span_days):
                d_iso = (s_d + timedelta(days=offset)).isoformat()
                key_pair = (it.assignee_id, d_iso)
                per_user_day_hours[key_pair] = per_user_day_hours.get(key_pair, 0.0) + per_day
                assert per_user_day_hours[key_pair] <= 8.0 + 1e-6, (
                    f"User {it.assignee_id} exceeded 8h on {d_iso}: {per_user_day_hours[key_pair]}"
                )
                if proj.key in active_keys:
                    per_user_active_day_count[key_pair] = (
                        per_user_active_day_count.get(key_pair, 0) + 1
                    )
                    assert per_user_active_day_count[key_pair] <= 1, (
                        f"Overlapping tasks for user {it.assignee_id} on {d_iso}"
                    )

    # Check exact project span bounds on all 5 active projects and 3 historical projects
    for p_key, proj in proj_by_key.items():
        p_issues = [i for i in all_issues if i.project_id == proj.id]
        min_s = min(i.start_date.date() for i in p_issues)
        max_e = max(i.due_date.date() for i in p_issues)
        if p_key in active_keys:
            assert min_s == ACTIVE_START_DATE, f"{p_key} min_s={min_s}"
            assert max_e == ACTIVE_END_DATE, f"{p_key} max_e={max_e}"
        else:
            assert min_s == HIST_START_DATE, f"{p_key} min_s={min_s}"
            assert max_e == HIST_END_DATE, f"{p_key} max_e={max_e}"

    # Check 1-Member = 1-Team & 1-Active-Project exclusivity
    member_role = db.query(models.Role).filter(models.Role.name == "MEMBER").first()
    member_oms = (
        db.query(models.OrganizationMember)
        .filter(
            models.OrganizationMember.organization_id == org_id,
            models.OrganizationMember.role_id == member_role.id,
        )
        .all()
    )
    for om in member_oms:
        dept_cnt = (
            db.query(models.DepartmentMember)
            .join(models.Department, models.Department.id == models.DepartmentMember.department_id)
            .filter(
                models.Department.organization_id == org_id,
                models.DepartmentMember.user_id == om.user_id,
            )
            .count()
        )
        assert dept_cnt == 1, f"Member {om.user_id} belongs to {dept_cnt} departments"

        active_space_cnt = (
            db.query(models.JiraSpaceMember)
            .join(models.JiraProject, models.JiraProject.id == models.JiraSpaceMember.project_id)
            .filter(
                models.JiraProject.organization_id == org_id,
                models.JiraSpaceMember.user_id == om.user_id,
                models.JiraSpaceMember.space_role != "VIEWER",
            )
            .count()
        )
        assert active_space_cnt == 1, (
            f"Member {om.user_id} has {active_space_cnt} active non-VIEWER Spaces"
        )

    max_daily = round(max(per_user_day_hours.values(), default=0.0), 2)
    return {
        "verified": True,
        "total_spaces": len(projects),
        "active_spaces": len(active_keys),
        "historical_completed_spaces": len(hist_keys),
        "total_work_items": len(all_issues),
        "max_employee_daily_hours": max_daily,
    }


# ---------------------------------------------------------------------------
# Blueprint Catalogs for 5 Active Spaces (01/11/2026 -> 01/01/2027)
# and 3 Historical Completed Spaces (01/09/2026 -> 31/10/2026)
# ---------------------------------------------------------------------------
ACTIVE_STAGGERED_SLOTS = [
    # EPIC 1 — STORY 1.1 (01/11 -> 16/11, Sprint 0, all DONE)
    (0, 0, "TASK", 0, date(2026, 11, 1), date(2026, 11, 4), 6.0, "DONE", "HIGH", False),
    (0, 0, "TASK", 1, date(2026, 11, 5), date(2026, 11, 8), 6.0, "DONE", "HIGH", True),
    (0, 0, "TASK", 2, date(2026, 11, 9), date(2026, 11, 12), 5.5, "DONE", "MEDIUM", True),
    (0, 0, "BUG", 3, date(2026, 11, 13), date(2026, 11, 16), 4.5, "DONE", "MEDIUM", True),
    # EPIC 1 — STORY 1.2 (17/11 -> 03/12, Sprint 0/1, all DONE)
    (0, 1, "TASK", 4, date(2026, 11, 17), date(2026, 11, 20), 6.5, "DONE", "HIGH", False),
    (0, 1, "TASK", 0, date(2026, 11, 21), date(2026, 11, 24), 6.0, "DONE", "HIGH", True),
    (0, 1, "TASK", 1, date(2026, 11, 25), date(2026, 11, 29), 6.5, "DONE", "MEDIUM", True),
    (0, 1, "BUG", 2, date(2026, 11, 30), date(2026, 12, 3), 5.0, "DONE", "HIGH", True),
    # EPIC 2 — STORY 2.1 (04/12 -> 12/12, Sprint 1: IN_REVIEW & IN_PROGRESS around 08/12)
    (1, 0, "TASK", 3, date(2026, 12, 4), date(2026, 12, 8), 6.5, "IN_REVIEW", "HIGHEST", False),
    (1, 0, "BUG", 4, date(2026, 12, 6), date(2026, 12, 8), 4.5, "IN_REVIEW", "HIGH", False),
    (1, 0, "TASK", 0, date(2026, 12, 7), date(2026, 12, 10), 6.0, "IN_PROGRESS", "HIGHEST", False),
    (1, 0, "TASK", 1, date(2026, 12, 8), date(2026, 12, 12), 6.5, "IN_PROGRESS", "HIGH", False),
    # EPIC 2 — STORY 2.2 (13/12 -> 01/01/2027, Sprint 2: strictly > 08/12 => 100% TODO)
    (1, 1, "TASK", 2, date(2026, 12, 13), date(2026, 12, 17), 6.5, "TODO", "HIGH", False),
    (1, 1, "TASK", 3, date(2026, 12, 18), date(2026, 12, 22), 6.0, "TODO", "MEDIUM", True),
    (1, 1, "TASK", 4, date(2026, 12, 23), date(2026, 12, 27), 6.5, "TODO", "MEDIUM", True),
    (1, 1, "BUG", 0, date(2026, 12, 28), date(2027, 1, 1), 5.0, "TODO", "LOW", True),
]

HIST_STAGGERED_SLOTS = [
    # EPIC 1 — STORY 1.1 (01/09 -> 15/09, DONE)
    (0, 0, "TASK", 0, date(2026, 9, 1), date(2026, 9, 5), 6.0, "HIGH", False),
    (0, 0, "TASK", 1, date(2026, 9, 6), date(2026, 9, 10), 5.5, "HIGH", True),
    (0, 0, "BUG", 2, date(2026, 9, 11), date(2026, 9, 15), 4.5, "MEDIUM", True),
    # EPIC 1 — STORY 1.2 (16/09 -> 30/09, DONE)
    (0, 1, "TASK", 3, date(2026, 9, 16), date(2026, 9, 20), 6.5, "HIGH", False),
    (0, 1, "TASK", 4, date(2026, 9, 21), date(2026, 9, 25), 6.0, "MEDIUM", True),
    (0, 1, "TASK", 0, date(2026, 9, 26), date(2026, 9, 30), 5.5, "MEDIUM", True),
    # EPIC 2 — STORY 2.1 (01/10 -> 15/10, DONE)
    (1, 0, "TASK", 1, date(2026, 10, 1), date(2026, 10, 5), 6.5, "HIGHEST", False),
    (1, 0, "TASK", 2, date(2026, 10, 6), date(2026, 10, 10), 6.0, "HIGH", True),
    (1, 0, "BUG", 3, date(2026, 10, 11), date(2026, 10, 15), 5.0, "MEDIUM", True),
    # EPIC 2 — STORY 2.2 (16/10 -> 31/10, DONE)
    (1, 1, "TASK", 4, date(2026, 10, 16), date(2026, 10, 20), 6.5, "HIGH", False),
    (1, 1, "TASK", 0, date(2026, 10, 21), date(2026, 10, 25), 6.0, "MEDIUM", True),
    (1, 1, "BUG", 1, date(2026, 10, 26), date(2026, 10, 31), 5.5, "HIGH", True),
]

ACTIVE_SPACE_ROADMAPS = {
    "AXM": {
        "labels": ["hr-ops", "ai-assessment", "onboarding", "okr-2027"],
        "sprints": [
            ("AXM Sprint 1: Khung Năng Lực & Đánh Giá Tuyển Dụng AI", "Chuẩn hóa cổng đánh giá ứng viên kỹ thuật", date(2026, 11, 1), date(2026, 11, 20), models.SprintStatusEnum.CLOSED),
            ("AXM Sprint 2: Số Hóa Onboarding & Đánh Giá Hiệu Suất Q4", "Vận hành lộ trình hội nhập 30-60-90 và rà soát KPI", date(2026, 11, 21), date(2026, 12, 12), models.SprintStatusEnum.ACTIVE),
            ("AXM Sprint 3: Quy Hoạch Nhân Tài & Đãi Ngộ Năm 2027", "Hoàn thiện khung đãi ngộ C&B và biên chế năm 2027", date(2026, 12, 13), date(2027, 1, 1), models.SprintStatusEnum.PENDING),
        ],
        "epics": [
            (
                "Chuẩn hóa Hệ thống Tuyển dụng Nhân tài AI & Onboarding Số hóa",
                "Xây dựng quy trình đánh giá ứng viên tự động và hội nhập nhân sự mới không giấy tờ.",
                [
                    ("Thiết lập Cổng Đánh giá Năng lực Kỹ thuật AI Assessment", "Chuẩn hóa ngân hàng đề thi và thang điểm Radar 5 trục."),
                    ("Số hóa Quy trình Hội nhập Nhân sự Mới (Digital Onboarding 30-60-90)", "Tự động hóa cấp phát tài khoản SSO, sổ tay văn hóa và lộ trình Mentor."),
                ],
            ),
            (
                "Đánh giá Hiệu suất Quý 4 & Quy hoạch Đãi ngộ Nhân tài 2027",
                "Tổng kết OKRs cuối năm, phân tích dữ liệu giữ chân nhân sự và hoàn thiện ngân sách C&B 2027.",
                [
                    ("Triển khai Chu kỳ Đánh giá Hiệu suất 360 Độ & Khảo sát Gắn kết Q4", "Đo lường năng suất thực tế dựa trên quỹ công việc 8h/ngày."),
                    ("Hoạch định Khung Lương Thưởng C&B & Kế hoạch Biên chế 2027", "Cân đối ngân sách thưởng hiệu suất và định biên 5 phòng ban."),
                ],
            ),
        ],
        "leaf_titles": [
            "Biên soạn bộ 30 câu hỏi kiến trúc LLM, Whisper ASR & Vector RAG",
            "Thiết lập ma trận trọng số chấm điểm tự động Radar Scorecard",
            "Thử nghiệm luồng mời thi trực tuyến bảo mật Token một lần",
            "Khắc phục lỗi hiển thị múi giờ hết hạn trên email mời ứng viên",
            "Soạn thảo Sổ tay Văn hóa & Quy chuẩn Hội nghị Axiom DX-OS",
            "Tích hợp checklist tự động phân quyền phòng ban cho nhân sự mới",
            "Xây dựng kịch bản đào tạo an toàn thông tin tuần đầu hội nhập",
            "Xử lý lệch trạng thái tiến độ Mentor xác nhận mốc 30 ngày",
            "Tổng hợp dữ liệu hoàn thành công việc Quý 4 của 5 bộ phận",
            "Chuẩn hóa biểu mẫu phản hồi đồng nghiệp không gây nhiễu đánh giá",
            "Phỏng vấn sâu nhóm nhân sự chủ chốt về trải nghiệm khối lượng 8h/ngày",
            "Phân tích chỉ số eNPS và tỷ lệ giữ chân nhân tài khối Kỹ thuật",
            "Đối chiếu mặt bằng lương công nghệ AI thị trường năm 2027",
            "Mô phỏng phương án thưởng hiệu suất Quý 4 theo bậc đóng góp",
            "Hoàn thiện đề xuất chỉ tiêu tuyển dụng mới Quý 1/2027",
            "Rà soát sai số công thức thuế TNCN trong bảng dự toán thưởng Tết",
        ],
    },
    "AIE": {
        "labels": ["whisper-asr", "llm-extraction", "hybrid-rag", "mlops"],
        "sprints": [
            ("AIE Sprint 1: Tối Ưu Faster-Whisper & Dịch Song Ngữ INT8", "Giảm độ trễ nhận dạng tiếng Việt và dịch máy dưới 150ms", date(2026, 11, 1), date(2026, 11, 20), models.SprintStatusEnum.CLOSED),
            ("AIE Sprint 2: Trích Xuất Action Items & Tìm Kiếm Hybrid RAG", "Nâng độ chính xác F1 trích xuất việc hậu họp và Vector Search", date(2026, 11, 21), date(2026, 12, 12), models.SprintStatusEnum.ACTIVE),
            ("AIE Sprint 3: Tóm Tắt Phân Tầng & Tự Hiệu Chỉnh Few-Shot 2027", "Nâng cấp tóm tắt theo Agenda và học từ lịch sử chỉnh sửa", date(2026, 12, 13), date(2027, 1, 1), models.SprintStatusEnum.PENDING),
        ],
        "epics": [
            (
                "Tối ưu Pipeline Nhận dạng Giọng nói & Dịch Máy Thời gian thực",
                "Đảm bảo phụ đề song ngữ Việt - Anh chính xác cao, khử nhiễu phòng họp đông người.",
                [
                    ("Tinh chỉnh Silero VAD & Khôi phục Dấu câu Tiếng Việt Chuyên ngành", "Loại bỏ tạp âm nền và chuẩn hóa thuật ngữ công nghệ/tài chính."),
                    ("Tối ưu Bộ nhớ Suy luận Song song Faster-Whisper & CTranslate2", "Vận hành ổn định 24/7 với mức tiêu thụ RAM/VRAM tối thiểu."),
                ],
            ),
            (
                "Nâng cấp Trích xuất Action Items Hậu họp & Kho Tri thức Hybrid RAG",
                "Bóc tách chính xác công việc đưa vào kho unscheduled_items và truy xuất ngữ nghĩa tức thì.",
                [
                    ("Chuẩn hóa Mô hình Bóc tách Action Items & Ánh xạ Thực thể Nhân sự", "Nhận diện người phụ trách, hạn chót và bằng chứng hội thoại gốc."),
                    ("Xây dựng Cơ chế Tóm tắt Phân tầng & Học Phản hồi Few-Shot RAG", "Tự động cải thiện chất lượng biên bản qua từng kỳ họp."),
                ],
            ),
        ],
        "leaf_titles": [
            "Hiệu chỉnh ngưỡng kích hoạt giọng nói Silero VAD cho phòng họp 12 người",
            "Bổ sung từ điển 1.500 thuật ngữ kỹ thuật cho bộ Punctuation Restorer",
            "Benchmark sai số từ WER trên tập 400 mẫu hội nghị song ngữ Việt-Anh",
            "Sửa lỗi lặp từ cuối câu khi người nói ngắt quãng dài trên luồng PCM",
            "Thiết lập cơ chế chia sẻ Worker Pool giữa Faster-Whisper và CTranslate2",
            "Tối ưu lượng tử hóa INT8 giảm 38% thời gian dịch câu dài",
            "Xây dựng kịch bản kiểm tra rò rỉ tensor sau 1.000 phiên dịch liên tục",
            "Khắc phục hiện tượng nghẽn hàng đợi khi hai người phát biểu chồng lấp",
            "Thiết kế JSON Schema nghiêm ngặt cho prompt bóc tách unscheduled_items",
            "Xử lý lỗi nhận diện nhầm câu xã giao cuối buổi thành nhiệm vụ",
            "Huấn luyện bộ quy đổi biểu thức ngày tương đối tiếng Việt sang ISO Date",
            "Kết nối thuật toán đối sánh tên nhân sự với danh bạ phòng ban",
            "Triển khai pipeline tóm tắt Map-Reduce theo từng mục chương trình nghị sự",
            "Xây dựng kho lưu vector Few-Shot từ thao tác chỉnh sửa của Manager",
            "Đánh giá độ bao phủ quyết định chiến lược ROUGE-L cho cuộc họp trên 60 phút",
            "Tinh chỉnh ngưỡng điểm Cosine Similarity tránh nhiễu kết quả ngắn",
        ],
    },
    "ENG": {
        "labels": ["fastapi", "nextjs-16", "workload-8h", "devsecops"],
        "sprints": [
            ("ENG Sprint 1: Kiến Trúc Space 4 Tầng & Bảo Mật Đa Tổ Chức", "Chuẩn hóa EPIC-STORY-TASK-BUG và cô lập dữ liệu Multi-Tenant", date(2026, 11, 1), date(2026, 11, 20), models.SprintStatusEnum.CLOSED),
            ("ENG Sprint 2: Động Cơ Công Suất 8h/Ngày & Kéo Thả Lịch Hậu Họp", "Ràng buộc quỹ 8h/ngày, kho unscheduled_items và SSE thời gian thực", date(2026, 11, 21), date(2026, 12, 12), models.SprintStatusEnum.ACTIVE),
            ("ENG Sprint 3: Mở Rộng Cụm LiveKit HA & Giám Sát OpenMetrics", "Đảm bảo độ sẵn sàng 99.95% và tối ưu hiệu năng truy vấn lớn", date(2026, 12, 13), date(2027, 1, 1), models.SprintStatusEnum.PENDING),
        ],
        "epics": [
            (
                "Chuẩn hóa Hạ tầng Không gian Dự án 4 Tầng & Bảo mật Tệp Đính kèm",
                "Xây dựng nền tảng API quản trị dự án phân cấp chặt chẽ và lưu trữ an toàn 4 lớp.",
                [
                    ("Xây dựng Động cơ Phân cấp 4 Tầng EPIC → STORY → TASK → BUG", "Kiểm soát quan hệ cha-con, nhãn dự án và tài liệu Markdown nội bộ."),
                    ("Gia cố Bảo mật Kho Lưu trữ Đính kèm 25MB & Luồng Thông báo SSE", "Chống giả mạo chữ ký nhị phân Magic Bytes và đẩy thông báo tức thì."),
                ],
            ),
            (
                "Phát triển Động cơ Điều phối Nguồn lực 8h/Ngày & Hạ tầng LiveKit HA",
                "Chống quá tải nhân sự, đo độ lệch Baseline Timeline và chuẩn bị hạ tầng chịu tải 2027.",
                [
                    ("Triển khai Bộ Kiểm soát Quỹ 8h/Ngày, Work Breakdown & Độc quyền Dự án", "Khóa giao việc vượt trần 8h, tách task lớn và cảnh báo điểm nghẽn."),
                    ("Tối ưu Hiệu năng Truy vấn PostgreSQL & Cụm Truyền thông LiveKit SFU", "Đảm bảo phản hồi API p95 dưới 80ms và tự khôi phục kết nối WebRTC."),
                ],
            ),
        ],
        "leaf_titles": [
            "Thiết kế lược đồ cơ sở dữ liệu và migration tự động cho Space 4 tầng",
            "Xây dựng bộ kiểm tra quan hệ cha-con nghiêm ngặt trên API tạo sửa Issue",
            "Triển khai phân hệ quản lý tài liệu Space Docs hỗ trợ Markdown trực tiếp",
            "Sửa lỗi đồng bộ bộ đếm mã định danh Issue khi tạo nhánh nhanh",
            "Tích hợp kiểm tra 4 lớp Magic Bytes chặn tệp thực thi giả mạo",
            "Xây dựng NotificationBroadcaster phát sóng SSE độ trễ dưới 300ms",
            "Viết dịch vụ thu hồi tệp đính kèm mồ côi định kỳ an toàn",
            "Khắc phục lỗi trùng thông báo chưa đọc khi cập nhật hàng loạt",
            "Xây dựng API tính ma trận giờ rảnh 8h/ngày và độc quyền 1 dự án/nhân sự",
            "Chặn lỗi commit dở dang khi từ chối giao task vượt ngưỡng 8 giờ",
            "Phát triển API tách nhỏ task lớn thành các task con dưới 8h cùng Story",
            "Tích hợp đối chiếu mốc Baseline Timeline gốc và cảnh báo task quá hạn",
            "Tối ưu chỉ mục kết hợp PostgreSQL cho truy vấn lịch trình đa phòng ban",
            "Cấu hình cơ chế ICE/TURN fallback tự kết nối lại luồng phụ đề LiveKit",
            "Thiết lập bộ chỉ số Prometheus OpenMetrics giám sát sức khỏe container",
            "Xử lý rò rỉ kết nối SSE cũ khi trình duyệt đóng tab đột ngột",
        ],
    },
    "PROD": {
        "labels": ["sovereign-ui", "timeline-ux", "zero-cls", "calendar-dnd"],
        "sprints": [
            ("PROD Sprint 1: Hệ Thống Bảng List Cây 4 Tầng & Kéo Giãn Cột", "Tối giản giao diện bảng công việc và chuẩn hóa chống nhảy CLS", date(2026, 11, 1), date(2026, 11, 20), models.SprintStatusEnum.CLOSED),
            ("PROD Sprint 2: Trải Nghiệm Kéo Thả Calendar & Đo Độ Lệch Timeline", "Thiết kế khay unscheduled_items và thanh đối chiếu Timeline realtime", date(2026, 11, 21), date(2026, 12, 12), models.SprintStatusEnum.ACTIVE),
            ("PROD Sprint 3: Chuẩn Hóa Trải Nghiệm Di Động & Khả Năng Truy Cập WCAG", "Hoàn thiện bộ quy chuẩn tương tác đa thiết bị cho năm 2027", date(2026, 12, 13), date(2027, 1, 1), models.SprintStatusEnum.PENDING),
        ],
        "epics": [
            (
                "Tái thiết kế Trải nghiệm Quản trị Dự án Tối giản & Chống Biến dạng CLS",
                "Đơn giản hóa mật độ thông tin, hợp nhất cây phân cấp và khóa kích thước điều khiển.",
                [
                    ("Thiết kế Bảng List Cây Phân nhánh 4 Tầng & Cột Kéo Giãn Linh hoạt", "Giúp người dùng bao quát toàn bộ cấu trúc dự án trong một khung nhìn."),
                    ("Chuẩn hóa Quy tắc Khóa Kích thước Zero-CLS cho Bộ lọc & Trạng thái", "Đảm bảo giao diện không rung giật khi chuyển đổi dữ liệu động."),
                ],
            ),
            (
                "Thiết kế Luồng Kéo Thả Hậu Họp & Bảng Điều phối Công suất Timeline",
                "Kết nối liền mạch từ biên bản cuộc họp sang lịch thực thi 8h/ngày của từng thành viên.",
                [
                    ("Thiết kế Khay Unscheduled Items Kéo Thả lên Lịch Tháng & Tách Task < 8h", "Trực quan hóa thao tác xếp lịch và gợi ý nhân sự đang trống 0h."),
                    ("Hoàn thiện Ma trận Giờ Rảnh Team & Bậc thang Gantt Timeline Đa Chế độ", "Hiển thị rõ chênh lệch ngày dự án ngay trong lúc kéo thanh tiến độ."),
                ],
            ),
        ],
        "leaf_titles": [
            "Nghiên cứu hành vi sử dụng bảng công việc của 5 trưởng bộ phận",
            "Thiết kế đường nối phân nhánh trực quan cho cây EPIC-STORY-TASK-BUG",
            "Đặc tả cơ chế kéo giãn độ rộng cột mượt 60fps trên bảng List",
            "Tinh chỉnh khoảng cách lề thẻ Kanban tránh cắt chữ tiêu đề dài",
            "Rà soát và khóa độ rộng cố định cho toàn bộ nút chọn Dropdown hệ thống",
            "Loại bỏ các chú thích ngoặc đơn rườm rà trên nút kích hoạt bộ lọc",
            "Kiểm định độ tương phản hệ màu trạng thái trên cả nền Sáng và Tối",
            "Sửa lỗi lệch hàng nhãn ưu tiên khi tên người phụ trách quá dài",
            "Thiết kế luồng kéo thẻ từ kho unscheduled_items thả vào ô ngày Calendar",
            "Tối ưu bố cục popup tách việc Work Breakdown gọn trong một màn hình",
            "Thiết kế huy hiệu ưu tiên nhân sự đang trống 0h và ma trận lịch rảnh Summary",
            "Trực quan hóa thanh chỉ số đối chiếu Timeline ban đầu và sau điều chỉnh",
            "Thiết kế chế độ thu phóng khung nhìn Timeline 45 và 65 ngày toàn dự án",
            "Xây dựng bộ nguyên mẫu tương tác chuẩn bàn phím Accessibility WCAG AA",
            "Khảo sát mức độ hài lòng CSAT người dùng nội bộ sau nâng cấp Q4",
            "Chuẩn hóa hiệu ứng chuyển cảnh mượt không gây mỏi mắt trên màn hình lớn",
        ],
    },
    "FIN": {
        "labels": ["finops", "iso-27001", "budget-2027", "compliance"],
        "sprints": [
            ("FIN Sprint 1: Kiểm Toán Chi Phí Cloud FinOps & Hạ Tầng AI", "Tối ưu chi phí vận hành cụm suy luận và lưu trữ đám mây", date(2026, 11, 1), date(2026, 11, 20), models.SprintStatusEnum.CLOSED),
            ("FIN Sprint 2: Tuân Thủ Bảo Mật ISO 27001 & Quyết Toán Quý 4", "Rà soát nhật ký kiểm toán đa tổ chức và đối soát chi phí năm 2026", date(2026, 11, 21), date(2026, 12, 12), models.SprintStatusEnum.ACTIVE),
            ("FIN Sprint 3: Phê Duyệt Ngân Sách Chiến Lược & Mua Sắm 2027", "Chốt kế hoạch phân bổ vốn R&D và hợp đồng hạ tầng năm 2027", date(2026, 12, 13), date(2027, 1, 1), models.SprintStatusEnum.PENDING),
        ],
        "epics": [
            (
                "Tối ưu Hiệu quả Tài chính Hạ tầng Đám mây (Cloud & AI FinOps)",
                "Kiểm soát định mức chi tiêu máy chủ AI, băng thông truyền thông và lưu trữ doanh nghiệp.",
                [
                    ("Phân tích & Tối ưu Chi phí Cụm Suy luận AI cùng Băng thông WebRTC", "Cắt giảm lãng phí tài nguyên nhàn rỗi, tiết kiệm trên 30% chi phí tháng."),
                    ("Chuẩn hóa Báo cáo Quản trị Dòng tiền & Hiệu suất Đầu tư R&D (ROI)", "Đo lường chi phí trên mỗi giờ họp thông minh và mỗi dự án."),
                ],
            ),
            (
                "Kiểm toán Tuân thủ An toàn Thông tin & Hoạch định Ngân sách 2027",
                "Đảm bảo tuân thủ chuẩn ISO/IEC 27001, PDPD và sẵn sàng nguồn lực tài chính năm 2027.",
                [
                    ("Thực hiện Kiểm toán Nội bộ Nhật ký An ninh SOC & Quyền Riêng tư Dữ liệu", "Xác minh tính toàn vẹn của Audit Trail và quy trình lưu trữ hồ sơ."),
                    ("Xây dựng Kế hoạch Ngân sách Toàn Công ty & Đàm phán Đối tác 2027", "Phân bổ ngân sách mở rộng hạ tầng và quỹ đãi ngộ nhân sự năm mới."),
                ],
            ),
        ],
        "leaf_titles": [
            "Thống kê mức tiêu thụ tài nguyên GPU/CPU theo khung giờ họp cao điểm",
            "Đánh giá hiệu quả tiết kiệm chi phí khi chuyển suy luận sang INT8",
            "Thiết lập hạn mức cảnh báo tự động cho dung lượng lưu trữ đính kèm",
            "Điều chỉnh sai lệch phân bổ mã chi phí băng thông TURN Server tháng 11",
            "Xây dựng mô hình tính giá thành đơn vị trên mỗi 1.000 phút hội nghị AI",
            "Đối soát chứng từ thanh toán nhà cung cấp hạ tầng đám mây Quý 3-4",
            "Lập báo cáo phân tích tỷ suất hoàn vốn R&D trình Chủ tịch HĐQT",
            "Xử lý chênh lệch tỷ giá quy đổi trên bảng tổng hợp chi phí phần mềm",
            "Kiểm tra tính đầy đủ của nhật ký AuditLog trên các thao tác xuất dữ liệu",
            "Rà soát thời hạn tự động ẩn danh dữ liệu ứng viên theo quy định PDPD",
            "Đối chiếu danh mục kiểm soát truy cập RBAC theo tiêu chuẩn ISO 27001",
            "Tổng hợp hồ sơ minh chứng tuân thủ bảo mật định kỳ cuối năm 2026",
            "Thẩm định dự toán ngân sách mua sắm máy chủ và bản quyền năm 2027",
            "Phối hợp Bộ phận Nhân sự cân đối quỹ lương thưởng hiệu suất 2027",
            "Đàm phán gói cam kết dung lượng dài hạn giảm 22% đơn giá đám mây",
            "Rà soát điều khoản SLA bảo mật trong phụ lục hợp đồng đối tác mới",
        ],
    },
}

HISTORICAL_SPACE_ROADMAPS = [
    {
        "key": "AIE0",
        "dept_key": "AIE",
        "name": "Axiom Speech & Whisper Foundation v1 (Đã hoàn thành)",
        "description": "Dự án nền tảng Giai đoạn 1 (01/09/2026 – 31/10/2026): Xây dựng lõi nhận dạng giọng nói Faster-Whisper v1 và dịch máy cơ sở. Đã nghiệm thu hoàn tất 100%.",
        "labels": ["phase-1", "asr-core", "completed"],
        "sprints": [
            ("AIE0 Sprint 1: Khởi Tạo Lõi Thu Âm PCM & Faster-Whisper v1", "Hoàn thiện pipeline nhận dạng giọng nói cơ sở", date(2026, 9, 1), date(2026, 9, 30)),
            ("AIE0 Sprint 2: Tích Hợp Dịch Máy CTranslate2 & Nghiệm Thu v1", "Đóng gói container AI v1 bàn giao vận hành", date(2026, 10, 1), date(2026, 10, 31)),
        ],
        "epics": [
            (
                "Xây dựng Lõi Xử lý Âm thanh WebSocket & Faster-Whisper v1",
                "Thu nhận luồng PCM 16kHz thời gian thực và chuyển đổi văn bản tiếng Việt.",
                [
                    ("Chuẩn hóa Giao thức Truyền tải Khung Âm thanh PCM Độ trễ Thấp", "Đảm bảo luồng âm thanh ổn định không mất gói."),
                    ("Triển khai Mô hình Faster-Whisper Cơ sở trên Hạ tầng Docker", "Đóng gói và tối ưu tốc độ khởi động mô hình."),
                ],
            ),
            (
                "Tích hợp Dịch Thuật Song ngữ CTranslate2 v1 & Nghiệm thu Chất lượng",
                "Dịch tự động phụ đề Việt - Anh và bàn giao bản phát hành nền tảng v1.",
                [
                    ("Huấn luyện & Đóng gói Mô hình Dịch Việt - Anh CTranslate2 v1", "Đạt độ trễ dịch câu tiêu chuẩn dưới 250ms."),
                    ("Kiểm định Độ chính xác Toàn tuyến & Bàn giao Production v1", "Hoàn thành 100% tiêu chí nghiệm thu giai đoạn 1."),
                ],
            ),
        ],
        "leaf_titles": [
            "Thiết kế bộ đệm vòng thu nhận luồng âm thanh PCM 16kHz",
            "Chuẩn hóa bộ chuyển đổi tần số lấy mẫu trên trình duyệt WebAudio",
            "Khắc phục hiện tượng méo tiếng khi chuyển đổi định dạng Float32 sang Int16",
            "Tích hợp thư viện Faster-Whisper với cơ chế nạp sẵn mô hình khi khởi động",
            "Thiết lập cấu hình beam-size tối ưu cân bằng tốc độ và độ chính xác",
            "Viết bộ kiểm thử tự động xác nhận đầu ra văn bản tiếng Việt có dấu",
            "Chuyển đổi trọng số mô hình dịch sang định dạng CTranslate2 tối ưu",
            "Xây dựng luồng dịch song song trực tiếp ngay sau bước nhận dạng",
            "Xử lý lỗi ngắt câu sớm khi gặp từ viết tắt tiếng Anh trong câu tiếng Việt",
            "Thực hiện đo kiểm tải thực tế với 20 phiên hội thoại liên tục",
            "Hoàn thiện tài liệu hướng dẫn vận hành container AI Engine v1",
            "Chốt biên bản nghiệm thu và đóng gói phiên bản phát hành v1.0",
        ],
    },
    {
        "key": "ENG0",
        "dept_key": "ENG",
        "name": "Axiom Multi-Tenant Core & Auth v1 (Đã hoàn thành)",
        "description": "Dự án nền tảng Giai đoạn 1 (01/09/2026 – 31/10/2026): Xây dựng kiến trúc Tổ chức đa thuê bao, xác thực JWT và phân quyền RBAC cốt lõi. Đã hoàn thành 100%.",
        "labels": ["phase-1", "auth-rbac", "completed"],
        "sprints": [
            ("ENG0 Sprint 1: Xác Thực JWT & Mô Hình Tổ Chức Multi-Tenant", "Thiết lập cơ sở dữ liệu PostgreSQL và định danh người dùng", date(2026, 9, 1), date(2026, 9, 30)),
            ("ENG0 Sprint 2: Phân Quyền RBAC Phòng Ban & Phòng Họp LiveKit v1", "Hoàn thiện kiểm soát truy cập 4 cấp độ và kết nối phòng họp", date(2026, 10, 1), date(2026, 10, 31)),
        ],
        "epics": [
            (
                "Thiết lập Kiến trúc Định danh JWT & Cô lập Dữ liệu Đa Tổ chức",
                "Đảm bảo bảo mật mật khẩu bcrypt, phiên đăng nhập và tách biệt dữ liệu tuyệt đối.",
                [
                    ("Xây dựng Phân hệ Đăng ký, Đăng nhập & Quản lý Hồ sơ Cá nhân", "Hỗ trợ xác thực an toàn và lời mời gia nhập tổ chức."),
                    ("Triển khai Mô hình Tổ chức & Phòng ban Chức năng Đa cấp", "Quản lý danh bạ thành viên và điều chuyển nhân sự."),
                ],
            ),
            (
                "Hoàn thiện Ma trận Phân quyền RBAC & Kết nối Phòng họp WebRTC v1",
                "Áp dụng phân quyền OWNER/ADMIN/MANAGER/MEMBER và khởi chạy phòng họp trực tuyến.",
                [
                    ("Xây dựng Middleware Kiểm soát Quyền hạn RBAC Toàn Hệ thống", "Bảo vệ 100% API theo vai trò tổ chức và phòng ban."),
                    ("Tích hợp Máy chủ LiveKit v1 & Nghiệm thu Hạ tầng Docker Compose", "Đảm bảo toàn bộ dịch vụ khởi chạy đồng bộ ổn định."),
                ],
            ),
        ],
        "leaf_titles": [
            "Khởi tạo cấu trúc bảng Users, Organizations và mã hóa mật khẩu bcrypt",
            "Xây dựng luồng cấp phát và xác thực Access Token chuẩn JWT",
            "Sửa lỗi xử lý ký tự viết hoa trong địa chỉ email khi đăng nhập",
            "Phát triển bộ API tạo Phòng ban và gán danh sách thành viên",
            "Triển khai luồng gửi và chấp nhận lời mời gia nhập tổ chức qua Token",
            "Viết bộ kiểm thử cô lập dữ liệu chống truy cập chéo giữa hai tổ chức",
            "Định nghĩa hệ thống Vai trò và Quyền hạn hạt mịn trong cơ sở dữ liệu",
            "Áp dụng bộ lọc phân quyền cho các thao tác quản trị cuộc họp",
            "Khắc phục lỗi trả về mã trạng thái khi người dùng chưa gia nhập công ty",
            "Tích hợp cấp phát LiveKit Room Token theo danh tính thành viên cuộc họp",
            "Chuẩn hóa cấu hình Docker Compose kết nối PostgreSQL, Redis và LiveKit",
            "Nghiệm thu toàn bộ bộ kiểm thử bảo mật định danh giai đoạn 1",
        ],
    },
    {
        "key": "PROD0",
        "dept_key": "PROD",
        "name": "Axiom Sovereign Design System v1 (Đã hoàn thành)",
        "description": "Dự án nền tảng Giai đoạn 1 (01/09/2026 – 31/10/2026): Xây dựng ngôn ngữ thiết kế Sovereign UI, bộ thành phần giao diện dùng chung và khung trang điều hành. Đã hoàn thành 100%.",
        "labels": ["phase-1", "design-system", "completed"],
        "sprints": [
            ("PROD0 Sprint 1: Ngôn Ngữ Thiết Kế Sovereign & Hệ Màu Sáng/Tối", "Định nghĩa bảng màu, kiểu chữ và lưới bố cục chuẩn", date(2026, 9, 1), date(2026, 9, 30)),
            ("PROD0 Sprint 2: Thư Viện Component Cốt Lõi & Bố Cục 3 Vai Trò", "Hoàn thiện khung giao diện Owner, Manager và Member v1", date(2026, 10, 1), date(2026, 10, 31)),
        ],
        "epics": [
            (
                "Định hình Ngôn ngữ Thiết kế Sovereign UI & Hệ thống Design Tokens",
                "Chuẩn hóa trải nghiệm thị giác chuyên nghiệp cho môi trường điều hành doanh nghiệp.",
                [
                    ("Xây dựng Hệ thống Bảng màu, Độ tương phản & Typography Đa ngôn ngữ", "Hiển thị sắc nét tiếng Việt và tiếng Anh trên mọi độ phân giải."),
                    ("Thiết kế Bộ Biểu tượng, Thẻ Thông tin & Chuẩn Chuyển đổi Dark Mode", "Đồng bộ hoàn toàn giữa giao diện Sáng và Tối."),
                ],
            ),
            (
                "Xây dựng Khung Giao diện Điều hành theo Vai trò & Phòng họp v1",
                "Bàn giao toàn bộ thiết kế khung điều hướng cho Owner, Manager, Member và Phòng họp.",
                [
                    ("Thiết kế Thanh Điều hướng Sidebar & Khung Bố cục 3 Vai trò", "Tối ưu thao tác chuyển phân hệ nhanh không tải lại trang."),
                    ("Thiết kế Giao diện Sảnh chờ Pre-Join & Phòng họp Trực tuyến v1", "Trực quan hóa điều khiển mic, camera và khung phụ đề trực tiếp."),
                ],
            ),
        ],
        "leaf_titles": [
            "Khảo sát tiêu chuẩn thẩm mỹ của các nền tảng điều hành doanh nghiệp B2B",
            "Thiết lập thang kích thước chữ và chiều cao dòng tối ưu cho tiếng Việt",
            "Điều chỉnh độ tương phản màu chữ phụ đảm bảo dễ đọc dưới ánh sáng mạnh",
            "Xây dựng bộ quy chuẩn bo góc, đổ bóng nhẹ và viền phân tách tinh tế",
            "Chuẩn hóa bảng mã màu nhận diện riêng cho 5 phòng ban chức năng",
            "Kiểm thử chuyển đổi tức thì chế độ Sáng/Tối không nháy nền trắng",
            "Thiết kế khung điều hướng CurlyBracketSidebar cho cấp Quản trị và Trưởng phòng",
            "Hoàn thiện mẫu thẻ tóm tắt chỉ số điều hành và chuông thông báo Header",
            "Khắc phục hiện tượng tràn thanh cuộn ngang trên màn hình laptop 13 inch",
            "Thiết kế sảnh kiểm tra thiết bị âm thanh hình ảnh trước khi vào họp",
            "Bố trí khung hiển thị phụ đề song ngữ và khung trò chuyện trực tiếp",
            "Đóng gói bộ tài liệu quy chuẩn Design System v1 bàn giao đội Kỹ thuật",
        ],
    },
]


def seed_enterprise_dataset(db: Optional[Session] = None) -> dict:
    owns_session = db is None
    if owns_session:
        models.database.Base.metadata.create_all(bind=engine)
        db = SessionLocal()

    default_pw_hash = hash_password("password123")

    try:
        # 1. Clean all legacy domain records
        clean_existing_domain_data(db)

        # 2. Seed canonical RBAC roles & permissions
        seed_roles_and_permissions(db)
        roles = {r.name: r for r in db.query(models.Role).all()}

        # 3. Seed Owner, Unjoined Guest & Primary Organization
        owner = models.User(
            email="admin@axiom.com",
            full_name="Trần Đình Khôi (Chủ Tịch HĐQT)",
            password_hash=default_pw_hash,
            avatar_url="https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=150&h=150&fit=crop&crop=faces",
            job_title="Chủ Tịch HĐQT & Tổng Giám Đốc (CEO)",
            phone="0901000001",
            bio="Nhà sáng lập & Chủ tịch điều hành Axiom Enterprise DX-OS.",
            is_active=True,
            provider="local",
        )
        guest = models.User(
            email="guest@axiom.com",
            full_name="Trần Minh Quân (Chưa gia nhập)",
            password_hash=default_pw_hash,
            job_title="Thành viên tự do",
            phone="0909999999",
            bio="Tài khoản người dùng độc lập chưa tham gia tổ chức.",
            is_active=True,
            provider="local",
        )
        db.add_all([owner, guest])
        db.flush()

        org = models.Organization(
            name="Axiom Enterprise",
            created_by_id=owner.id,
            tagline="Hệ điều hành Quản trị Cuộc họp & Điều phối Nguồn lực AI Doanh nghiệp (DX-OS)",
            industry="Enterprise AI & Cloud Infrastructure",
            size="250 - 500 nhân sự",
            website="https://axiom-protocol.enterprise.vn",
            headquarters="Tòa nhà Deutsches Haus, 33 Lê Duẩn, Quận 1, TP. Hồ Chí Minh",
            tax_id="0318899452",
            description=(
                "Axiom Enterprise phát triển nền tảng hội nghị thông minh thời gian thực tích hợp "
                "Faster-Whisper, dịch song ngữ CTranslate2, kho chờ unscheduled_items và điều phối "
                "dự án 4 tầng chuẩn quỹ 8h/ngày."
            ),
        )
        db.add(org)
        db.flush()

        db.add(
            models.OrganizationMember(
                organization_id=org.id,
                user_id=owner.id,
                role_id=roles["OWNER"].id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            )
        )
        db.flush()

        # 4. Seed 5 Functional Departments & 30 Department Staff (1 Manager + 5 Members each)
        dept_definitions = [
            {
                "name": "Bộ Phận Nhân Sự & Tuyển Dụng",
                "description": "[ICON:groups] Quản trị nguồn nhân lực, thu hút nhân tài công nghệ cao, đánh giá ứng viên AI và phát triển văn hóa doanh nghiệp.",
                "project_key": "AXM",
                "project_name": "Axiom Operations & Talent Workspace Q4",
                "project_desc": "Không gian quản trị tuyển dụng nhân tài AI, quy trình Digital Onboarding 30-60-90, đánh giá hiệu suất Quý 4 và quy hoạch C&B 2027.",
                "manager": {
                    "email": "manager@axiom.com",
                    "full_name": "Phạm Thu Hương",
                    "job_title": "Trưởng Bộ Phận Nhân Sự & Tuyển Dụng (HR Director)",
                    "phone": "0901234501",
                    "bio": "10+ năm kinh nghiệm quản trị nhân sự công nghệ, xây dựng quy trình tuyển dụng AI và khung năng lực Agile.",
                },
                "members": [
                    {"email": "member@axiom.com", "full_name": "Nguyễn Văn An", "job_title": "Chuyên viên Tuyển dụng Kỹ thuật Cấp cao (Senior Tech Recruiter)", "phone": "0901234502", "bio": "Phụ trách tuyển dụng AI/Backend và đánh giá hồ sơ trên Axiom Assessment."},
                    {"email": "maianh.hr@axiom.com", "full_name": "Lê Thị Mai Anh", "job_title": "Chuyên viên Quản trị Đãi ngộ & Phúc lợi (C&B Lead)", "phone": "0901234503", "bio": "Chuyên trách chính sách lương thưởng, bảo hiểm, thuế TNCN và đãi ngộ."},
                    {"email": "bao.hr@axiom.com", "full_name": "Trần Quốc Bảo", "job_title": "Chuyên viên Đào tạo & Phát triển Năng lực (L&D Specialist)", "phone": "0901234504", "bio": "Thiết kế lộ trình Onboarding 30-60-90 ngày và đào tạo nội bộ."},
                    {"email": "diep.hr@axiom.com", "full_name": "Đỗ Ngọc Diệp", "job_title": "Chuyên viên Văn hóa Doanh nghiệp & Gắn kết (Employee Experience)", "phone": "0901234505", "bio": "Phát triển môi trường làm việc cân bằng 8h/ngày và truyền thông nội bộ."},
                    {"email": "khang.hr@axiom.com", "full_name": "Hoàng Minh Khang", "job_title": "Chuyên viên Phân tích Dữ liệu Nhân sự (HR Data Analyst)", "phone": "0901234506", "bio": "Phân tích chỉ số hiệu suất phòng ban, tỷ lệ giữ chân nhân tài và báo cáo OKRs."},
                ],
            },
            {
                "name": "Bộ Phận Kỹ Thuật AI & Nghiên Cứu R&D",
                "description": "[ICON:psychology] Nghiên cứu và phát triển lõi AI: Faster-Whisper ASR, dịch máy CTranslate2, trích xuất quyết định LLM và Hybrid Vector RAG.",
                "project_key": "AIE",
                "project_name": "Axiom AI Engine & Neural R&D Q4",
                "project_desc": "Không gian tối ưu Faster-Whisper Large-v3, dịch song ngữ INT8, trích xuất Action Items hậu họp và tìm kiếm ngữ nghĩa Hybrid RAG.",
                "manager": {
                    "email": "long.le@axiom.com",
                    "full_name": "Lê Hoàng Long",
                    "job_title": "Trưởng Bộ Phận Kỹ Thuật AI & R&D (Head of AI Research)",
                    "phone": "0902234501",
                    "bio": "Tiến sĩ Khoa học Máy tính, chuyên gia kiến trúc LLM, Speech-to-Text độ trễ thấp và hệ thống RAG doanh nghiệp.",
                },
                "members": [
                    {"email": "ngoc.tran@axiom.com", "full_name": "Trần Bảo Ngọc", "job_title": "Kỹ sư Nghiên cứu NLP & LLM Cấp cao (Senior NLP Engineer)", "phone": "0902234502", "bio": "Tinh chỉnh mô hình phục vụ trích xuất Action Items và Quyết định tiếng Việt."},
                    {"email": "huy.dang@axiom.com", "full_name": "Đặng Quốc Huy", "job_title": "Kỹ sư Hạ tầng MLOps & Distributed Inference", "phone": "0902234503", "bio": "Tối ưu hiệu năng suy luận INT8, quản lý worker pool và benchmark mô hình."},
                    {"email": "my.vo@axiom.com", "full_name": "Võ Thảo My", "job_title": "Kỹ sư Xử lý Tiếng nói & Âm thanh (Speech & ASR Engineer)", "phone": "0902234504", "bio": "Chuyên trách Silero VAD, khử nhiễu phòng họp và Faster-Whisper."},
                    {"email": "kiet.ai@axiom.com", "full_name": "Phan Tuấn Kiệt", "job_title": "Kỹ sư Tìm kiếm Ngữ nghĩa & Vector RAG (RAG Engineer)", "phone": "0902234505", "bio": "Xây dựng thuật toán Hybrid Search kết hợp BM25/FTS và Vector Cosine Similarity."},
                    {"email": "ha.ai@axiom.com", "full_name": "Bùi Thanh Hà", "job_title": "Chuyên gia Đánh giá Chất lượng Mô hình (AI Evaluation Lead)", "phone": "0902234506", "bio": "Xây dựng tập kiểm thử WER/BLEU/ROUGE và hệ thống Few-Shot Feedback."},
                ],
            },
            {
                "name": "Bộ Phận Kỹ Thuật & Công Nghệ",
                "description": "[ICON:code] Xây dựng kiến trúc hệ thống lõi DX-OS, FastAPI, truyền thông WebRTC/LiveKit, động cơ công suất 8h/ngày và DevSecOps.",
                "project_key": "ENG",
                "project_name": "Axiom Core Platform & Cloud Infrastructure Q4",
                "project_desc": "Không gian phát triển hệ thống Space 4 tầng, động cơ điều phối công suất 8h/ngày, thông báo SSE, bảo mật đính kèm và cụm LiveKit HA.",
                "manager": {
                    "email": "khoa.eng@axiom.com",
                    "full_name": "Trần Minh Khoa",
                    "job_title": "Giám Đốc Kỹ Thuật Phần Mềm (VP of Engineering)",
                    "phone": "0903234501",
                    "bio": "Kiến trúc sư hệ thống phân tán với 12 năm kinh nghiệm thiết kế nền tảng SaaS Multi-Tenant và WebRTC thời gian thực.",
                },
                "members": [
                    {"email": "thinh.eng@axiom.com", "full_name": "Nguyễn Đức Thịnh", "job_title": "Kỹ sư Hệ thống Backend Chính (Principal Backend Engineer)", "phone": "0903234502", "bio": "Phụ trách kiến trúc FastAPI, SQLAlchemy ORM, động cơ công suất 8h/ngày và SSE."},
                    {"email": "hung.eng@axiom.com", "full_name": "Phạm Gia Hưng", "job_title": "Kỹ sư Hạ tầng Truyền thông Thời gian thực (WebRTC/LiveKit Lead)", "phone": "0903234503", "bio": "Vận hành cụm LiveKit SFU, đồng bộ luồng PCM qua WebSocket và ICE/TURN."},
                    {"email": "trang.eng@axiom.com", "full_name": "Lương Thu Trang", "job_title": "Kỹ sư Giao diện Frontend Cấp cao (Senior Frontend Architect)", "phone": "0903234504", "bio": "Phát triển giao diện Next.js 16, React 19, Space Timeline và Calendar Drag & Drop."},
                    {"email": "nam.eng@axiom.com", "full_name": "Vũ Hoàng Nam", "job_title": "Kỹ sư DevSecOps & Bảo mật Hạ tầng (Cloud Security Engineer)", "phone": "0903234505", "bio": "Quản trị Docker, CI/CD, bảo mật tệp đính kèm Magic Bytes và Prometheus."},
                    {"email": "thao.eng@axiom.com", "full_name": "Đinh Phương Thảo", "job_title": "Trưởng Nhóm Kiểm thử Tự động (QA Automation Lead)", "phone": "0903234506", "bio": "Phụ trách bộ kiểm thử tích hợp pytest 130+ kịch bản và E2E Playwright."},
                ],
            },
            {
                "name": "Bộ Phận Sản Phẩm & Thiết Kế",
                "description": "[ICON:palette] Định hình chiến lược sản phẩm Axiom DX-OS, nghiên cứu Enterprise UX/UI, chuẩn hóa Zero-CLS và lộ trình tính năng.",
                "project_key": "PROD",
                "project_name": "Axiom Enterprise UX & Product Roadmap Q4",
                "project_desc": "Không gian thiết kế bảng List cây 4 tầng, trải nghiệm kéo thả unscheduled_items lên Calendar và bậc thang Timeline chống chồng chéo.",
                "manager": {
                    "email": "huong.prod@axiom.com",
                    "full_name": "Nguyễn Lan Hương",
                    "job_title": "Trưởng Bộ Phận Sản Phẩm & Thiết Kế (Head of Product & Design)",
                    "phone": "0904234501",
                    "bio": "Chuyên gia quản trị sản phẩm B2B SaaS, dẫn dắt chiến lược trải nghiệm hội nghị thông minh và hệ thống Sovereign UI.",
                },
                "members": [
                    {"email": "tuan.prod@axiom.com", "full_name": "Lê Minh Tuấn", "job_title": "Quản lý Sản phẩm Cấp cao (Senior Product Manager)", "phone": "0904234502", "bio": "Xây dựng đặc tả PRD cho phân hệ Space 4 tầng, Timeline và Biên bản họp AI."},
                    {"email": "linh.prod@axiom.com", "full_name": "Trịnh Khánh Linh", "job_title": "Trưởng Nhóm Thiết kế Hệ thống Giao diện (Lead Product Designer)", "phone": "0904234503", "bio": "Thiết kế Design Tokens, Dark Mode và chuẩn hóa khóa kích thước Zero-CLS."},
                    {"email": "bao.prod@axiom.com", "full_name": "Hoàng Gia Bảo", "job_title": "Chuyên viên Nghiên cứu Trải nghiệm Người dùng (UX Researcher)", "phone": "0904234504", "bio": "Phân tích hành vi người dùng doanh nghiệp và khảo sát mức độ hài lòng CSAT."},
                    {"email": "truc.prod@axiom.com", "full_name": "Ngô Thanh Trúc", "job_title": "Chuyên viên Phân tích Nghiệp vụ Doanh nghiệp (Lead Business Analyst)", "phone": "0904234505", "bio": "Chuẩn hóa quy trình phân bổ nguồn lực 8h/ngày và ma trận phân quyền RBAC."},
                    {"email": "khanh.prod@axiom.com", "full_name": "Đặng Quốc Khánh", "job_title": "Chuyên gia Thiết kế Tương tác & Khả năng Truy cập (Interaction Designer)", "phone": "0904234506", "bio": "Tối ưu thao tác kéo thả 60fps trên Timeline/Calendar và chuẩn WCAG AA."},
                ],
            },
            {
                "name": "Bộ Phận Tài Chính & Vận Hành",
                "description": "[ICON:account_balance] Quản lý ngân sách doanh nghiệp, kiểm toán nội bộ, tối ưu chi phí Cloud FinOps và tuân thủ bảo mật ISO 27001/SOC2.",
                "project_key": "FIN",
                "project_name": "Axiom FinOps, Compliance & Governance Q4",
                "project_desc": "Không gian kiểm toán chi phí Cloud/AI FinOps, đối soát tuân thủ bảo mật cuối năm 2026 và hoạch định ngân sách chiến lược 2027.",
                "manager": {
                    "email": "hung.fin@axiom.com",
                    "full_name": "Đặng Văn Hùng",
                    "job_title": "Trưởng Bộ Phận Tài Chính & Vận Hành (Head of Finance & Operations)",
                    "phone": "0905234501",
                    "bio": "Chuyên gia hoạch định tài chính công nghệ (FinOps) và quản trị rủi ro tuân thủ doanh nghiệp chuẩn quốc tế.",
                },
                "members": [
                    {"email": "anh.fin@axiom.com", "full_name": "Vũ Thị Ngọc Ánh", "job_title": "Trưởng Nhóm Hoạch định & Phân tích Tài chính (FP&A Lead)", "phone": "0905234502", "bio": "Lập kế hoạch ngân sách quý/năm, theo dõi dòng tiền dự án và hiệu quả đầu tư R&D."},
                    {"email": "duc.fin@axiom.com", "full_name": "Phan Minh Đức", "job_title": "Chuyên viên Tối ưu Chi phí Hạ tầng Đám mây (Cloud FinOps Analyst)", "phone": "0905234503", "bio": "Giám sát chi phí cụm suy luận AI, lưu trữ PostgreSQL và băng thông WebRTC."},
                    {"email": "tam.fin@axiom.com", "full_name": "Lý Thanh Tâm", "job_title": "Chuyên viên Kiểm toán Nội bộ & Tuân thủ Pháp chế (Compliance Lead)", "phone": "0905234504", "bio": "Đảm bảo tuân thủ bảo vệ dữ liệu PDPD/GDPR, kiểm toán SOC và ISO 27001."},
                    {"email": "viet.fin@axiom.com", "full_name": "Trương Quốc Việt", "job_title": "Chuyên viên Vận hành & Mua sắm Doanh nghiệp (Operations Specialist)", "phone": "0905234505", "bio": "Quản lý đối tác cung ứng hạ tầng, bản quyền phần mềm và SLA dịch vụ."},
                    {"email": "linh.fin@axiom.com", "full_name": "Hoàng Phương Linh", "job_title": "Chuyên viên Kiểm soát Doanh thu & Quyết toán (Revenue Ops Specialist)", "phone": "0905234506", "bio": "Phụ trách đối soát hợp đồng B2B, tỷ giá thanh toán và quyết toán ngân sách."},
                ],
            },
        ]

        dept_map: dict[str, dict] = {}
        recruitment_perms = (
            db.query(models.Permission)
            .filter(
                models.Permission.code.in_(
                    ["recruitment.manage", "recruitment.read_all", "recruitment.review"]
                )
            )
            .all()
        )

        for d_def in dept_definitions:
            dept = models.Department(
                organization_id=org.id,
                name=d_def["name"],
                description=d_def["description"],
            )
            db.add(dept)
            db.flush()

            m_info = d_def["manager"]
            mgr_user = models.User(
                email=m_info["email"],
                full_name=m_info["full_name"],
                password_hash=default_pw_hash,
                job_title=m_info["job_title"],
                phone=m_info["phone"],
                bio=m_info["bio"],
                is_active=True,
                provider="local",
            )
            db.add(mgr_user)
            db.flush()

            mgr_om = models.OrganizationMember(
                organization_id=org.id,
                user_id=mgr_user.id,
                role_id=roles["MANAGER"].id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            )
            db.add(mgr_om)
            db.add(
                models.DepartmentMember(
                    department_id=dept.id,
                    user_id=mgr_user.id,
                    role_id=roles["MANAGER"].id,
                )
            )
            db.flush()

            if d_def["project_key"] == "AXM":
                for perm in recruitment_perms:
                    db.add(
                        models.OrganizationMemberPermission(
                            member_id=mgr_om.id,
                            permission_id=perm.id,
                            granted_by_id=owner.id,
                        )
                    )

            member_users: list[models.User] = []
            for mem_info in d_def["members"]:
                u = models.User(
                    email=mem_info["email"],
                    full_name=mem_info["full_name"],
                    password_hash=default_pw_hash,
                    job_title=mem_info["job_title"],
                    phone=mem_info["phone"],
                    bio=mem_info["bio"],
                    is_active=True,
                    provider="local",
                )
                db.add(u)
                db.flush()
                db.add(
                    models.OrganizationMember(
                        organization_id=org.id,
                        user_id=u.id,
                        role_id=roles["MEMBER"].id,
                        status=models.OrgMemberStatusEnum.ACTIVE,
                    )
                )
                db.add(
                    models.DepartmentMember(
                        department_id=dept.id,
                        user_id=u.id,
                        role_id=roles["MEMBER"].id,
                    )
                )
                member_users.append(u)

            db.flush()
            dept_map[d_def["project_key"]] = {
                "dept": dept,
                "def": d_def,
                "manager": mgr_user,
                "manager_om": mgr_om,
                "members": member_users,
            }

        # 5. Helper to build a strictly ordered 4-Tier Space (EPIC -> STORY -> TASK/BUG)
        total_issues_seeded = 0
        total_sprints_seeded = 0
        total_docs_seeded = 0

        def _seed_space_from_blueprint(
            *,
            proj_key: str,
            proj_name: str,
            proj_desc: str,
            dept_entry: dict,
            labels: list[str],
            sprint_defs: list[tuple],
            epic_defs: list[tuple],
            leaf_titles: list[str],
            slot_defs: list[tuple],
            is_historical: bool,
        ) -> models.JiraProject:
            nonlocal total_issues_seeded, total_sprints_seeded, total_docs_seeded

            dept = dept_entry["dept"]
            mgr = dept_entry["manager"]
            members: list[models.User] = dept_entry["members"]

            b_start = HIST_START_DATE if is_historical else ACTIVE_START_DATE
            b_end = HIST_END_DATE if is_historical else ACTIVE_END_DATE

            project = models.JiraProject(
                key=proj_key,
                name=proj_name,
                description=proj_desc,
                organization_id=org.id,
                department_id=dept.id,
                visibility="ORGANIZATION",
                default_access_role="VIEWER",
                statuses_json=json.dumps(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"]),
                work_types_json=json.dumps(["EPIC", "STORY", "TASK", "BUG"]),
                labels_json=json.dumps(labels),
                strict_hierarchy=True,
                baseline_start_date=_utc_dt(b_start, 8, 0),
                baseline_end_date=_utc_dt(b_end, 17, 30),
                created_by_id=mgr.id,
                issue_counter=0,
                created_at=_utc_dt(b_start, 7, 30),
                updated_at=_utc_dt(b_end if is_historical else CUTOFF_DATE, 9, 0),
            )
            db.add(project)
            db.flush()

            # Space Roster: Manager = SPACE_ADMIN; Members = VIEWER (historical archive) or EDITOR (active)
            db.add(
                models.JiraSpaceMember(
                    project_id=project.id,
                    user_id=mgr.id,
                    space_role="SPACE_ADMIN",
                )
            )
            member_space_role = "VIEWER" if is_historical else "EDITOR"
            for mem_u in members:
                db.add(
                    models.JiraSpaceMember(
                        project_id=project.id,
                        user_id=mem_u.id,
                        space_role=member_space_role,
                    )
                )
            db.flush()

            # Sprints
            sprints: list[models.Sprint] = []
            for sp_tuple in sprint_defs:
                if is_historical:
                    sp_name, sp_goal, sp_s, sp_e = sp_tuple
                    sp_status = models.SprintStatusEnum.CLOSED
                else:
                    sp_name, sp_goal, sp_s, sp_e, sp_status = sp_tuple
                sp = models.Sprint(
                    project_id=project.id,
                    name=sp_name,
                    goal=sp_goal,
                    duration=models.DurationEnum.THREE_WEEKS,
                    start_date=_utc_dt(sp_s, 8, 0),
                    end_date=_utc_dt(sp_e, 17, 30),
                    status=sp_status,
                )
                db.add(sp)
                db.flush()
                sprints.append(sp)
                total_sprints_seeded += 1

            def _pick_sprint_id(s_d: date) -> str:
                for sp_obj in sprints:
                    if sp_obj.start_date.date() <= s_d <= sp_obj.end_date.date():
                        return sp_obj.id
                return sprints[-1].id

            counter = 0
            pos_cursor = 1000

            def _next_key() -> str:
                nonlocal counter
                counter += 1
                return f"{proj_key}-{counter}"

            # Pre-group slots by (epic_idx, story_idx)
            slots_by_story: dict[tuple[int, int], list[tuple[int, tuple]]] = {}
            for global_leaf_idx, slot in enumerate(slot_defs):
                e_idx, st_idx = slot[0], slot[1]
                slots_by_story.setdefault((e_idx, st_idx), []).append((global_leaf_idx, slot))

            for e_idx, (e_title, e_desc, story_list) in enumerate(epic_defs):
                epic_slots = [
                    s for (_, s) in slots_by_story[(e_idx, 0)] + slots_by_story[(e_idx, 1)]
                ]
                e_start = min(s[4] for s in epic_slots)
                e_end = max(s[5] for s in epic_slots)
                if is_historical:
                    e_status = models.IssueStatusEnum.DONE
                elif e_start > CUTOFF_DATE:
                    e_status = models.IssueStatusEnum.TODO
                elif all(s[7] == "DONE" for s in epic_slots):
                    e_status = models.IssueStatusEnum.DONE
                else:
                    e_status = models.IssueStatusEnum.IN_PROGRESS

                pos_cursor += 1000
                epic_issue = models.Issue(
                    project_id=project.id,
                    key=_next_key(),
                    summary=e_title,
                    description=e_desc,
                    type=models.IssueTypeEnum.EPIC,
                    status=e_status,
                    priority=models.IssuePriorityEnum.HIGHEST,
                    story_points=13,
                    estimated_hours=None,
                    labels_json=json.dumps(labels[:2]),
                    sprint_id=_pick_sprint_id(e_start),
                    sprint_position=pos_cursor,
                    board_position=pos_cursor,
                    reporter_id=mgr.id,
                    assignee_id=mgr.id,
                    department_id=dept.id,
                    start_date=_utc_dt(e_start, 8, 0),
                    due_date=_utc_dt(e_end, 17, 30),
                    created_at=_utc_dt(b_start, 8, 0),
                )
                db.add(epic_issue)
                db.flush()
                total_issues_seeded += 1

                for st_idx, (st_title, st_desc) in enumerate(story_list):
                    st_entries = slots_by_story[(e_idx, st_idx)]
                    st_slots = [s for (_, s) in st_entries]
                    st_start = min(s[4] for s in st_slots)
                    st_end = max(s[5] for s in st_slots)
                    if is_historical:
                        st_status = models.IssueStatusEnum.DONE
                    elif st_start > CUTOFF_DATE:
                        st_status = models.IssueStatusEnum.TODO
                    elif all(s[7] == "DONE" for s in st_slots):
                        st_status = models.IssueStatusEnum.DONE
                    else:
                        st_status = models.IssueStatusEnum.IN_PROGRESS

                    pos_cursor += 1000
                    story_issue = models.Issue(
                        project_id=project.id,
                        key=_next_key(),
                        summary=st_title,
                        description=st_desc,
                        type=models.IssueTypeEnum.STORY,
                        status=st_status,
                        priority=models.IssuePriorityEnum.HIGH,
                        story_points=8,
                        estimated_hours=None,
                        parent_id=epic_issue.id,
                        epic_id=epic_issue.id,
                        labels_json=json.dumps([labels[(e_idx + st_idx) % len(labels)]]),
                        sprint_id=_pick_sprint_id(st_start),
                        sprint_position=pos_cursor,
                        board_position=pos_cursor,
                        reporter_id=mgr.id,
                        assignee_id=mgr.id,
                        department_id=dept.id,
                        start_date=_utc_dt(st_start, 8, 0),
                        due_date=_utc_dt(st_end, 17, 30),
                        created_at=_utc_dt(b_start, 8, 15),
                    )
                    db.add(story_issue)
                    db.flush()
                    total_issues_seeded += 1

                    prev_leaf_issue: Optional[models.Issue] = None
                    for global_leaf_idx, slot in st_entries:
                        if is_historical:
                            _, _, w_type, mem_idx, l_start, l_end, est_h, prio_str, link_prev = slot
                            status_str = "DONE"
                        else:
                            (
                                _,
                                _,
                                w_type,
                                mem_idx,
                                l_start,
                                l_end,
                                est_h,
                                status_str,
                                prio_str,
                                link_prev,
                            ) = slot

                        assignee_u = members[mem_idx % len(members)]
                        leaf_title = leaf_titles[global_leaf_idx]
                        span_d = (l_end - l_start).days + 1
                        per_day_h = round(est_h / span_d, 2)
                        due_hour = 23 if (l_end == CUTOFF_DATE and status_str != "DONE") else 17
                        due_min = 59 if due_hour == 23 else 30

                        pos_cursor += 1000
                        leaf_issue = models.Issue(
                            project_id=project.id,
                            key=_next_key(),
                            summary=leaf_title,
                            description=(
                                f"Hạng mục thực thi thuộc Story [{story_issue.key}] {story_issue.summary}.\n"
                                f"- Định mức ước lượng: {est_h}h ({per_day_h}h/ngày trong {span_d} ngày, đảm bảo < 8h/ngày).\n"
                                f"- Người thực hiện chuyên trách: {assignee_u.full_name} ({assignee_u.job_title})."
                            ),
                            type=models.IssueTypeEnum[w_type],
                            status=models.IssueStatusEnum[status_str],
                            priority=models.IssuePriorityEnum[prio_str],
                            story_points=3 if est_h <= 5.5 else 5,
                            estimated_hours=est_h,
                            parent_id=story_issue.id,
                            epic_id=epic_issue.id,
                            depends_on_id=(prev_leaf_issue.id if (link_prev and prev_leaf_issue) else None),
                            labels_json=json.dumps([labels[global_leaf_idx % len(labels)]]),
                            sprint_id=_pick_sprint_id(l_start),
                            sprint_position=pos_cursor,
                            board_position=pos_cursor,
                            reporter_id=mgr.id,
                            assignee_id=assignee_u.id,
                            department_id=dept.id,
                            start_date=_utc_dt(l_start, 8, 0),
                            due_date=_utc_dt(l_end, due_hour, due_min),
                            created_at=_utc_dt(b_start, 9, 0),
                        )
                        db.add(leaf_issue)
                        db.flush()
                        total_issues_seeded += 1
                        prev_leaf_issue = leaf_issue

                        if status_str in ("DONE", "IN_REVIEW"):
                            db.add(
                                models.IssueComment(
                                    issue_id=leaf_issue.id,
                                    author_id=assignee_u.id,
                                    content=(
                                        f"Đã hoàn tất triển khai hạng mục ({est_h}h) đúng tiến độ bậc thang, "
                                        f"không phát sinh chồng chéo lịch làm việc."
                                    ),
                                    created_at=_utc_dt(min(l_end, CUTOFF_DATE), 16, 0),
                                )
                            )

            project.issue_counter = counter

            # Seed 2 Space Docs per Space
            docs_to_create = [
                (
                    f"1. Đặc tả Lộ trình & Phân bổ Công suất 8h/ngày — {proj_key}",
                    f"# Lộ trình Dự án {proj_name} (`{proj_key}`)\n\n"
                    f"- **Đơn vị chủ trì:** {dept.name}\n"
                    f"- **Quản lý dự án:** {mgr.full_name} (`{mgr.email}`)\n"
                    f"- **Khung thời gian Baseline:** `{b_start.isoformat()}` → `{b_end.isoformat()}`\n"
                    f"- **Nguyên tắc điều phối:** Cấu trúc 4 tầng nghiêm ngặt (`EPIC → STORY → TASK → BUG`), "
                    f"mỗi công việc thực thi `< 8h`, lịch trình xếp bậc thang nối tiếp giúp từng thành viên tập trung tối đa 1 đầu việc tại một thời điểm.\n",
                ),
                (
                    f"2. Quy chuẩn Nghiệm thu & Chuyển giao Hậu Họp — {proj_key}",
                    f"# Quy chuẩn Nghiệm thu Hạng mục (`{proj_key}`)\n\n"
                    f"1. Mọi Action Items trích xuất từ cuộc họp phòng ban được tập kết tại kho **`unscheduled_items`**.\n"
                    f"2. Trưởng bộ phận kéo thả từng mục vào tab **`Calendar`** dựa trên ma trận giờ rảnh thực tế của 5 chuyên viên.\n"
                    f"3. Các hạng mục lớn `>= 8h` bắt buộc thực hiện **Work Breakdown (`< 8h`)** trước khi phân công.\n",
                ),
            ]
            for d_title, d_content in docs_to_create:
                db.add(
                    models.JiraSpaceDoc(
                        project_id=project.id,
                        title=d_title,
                        content=d_content,
                        author_id=mgr.id,
                        created_at=_utc_dt(b_start, 10, 0),
                        updated_at=_utc_dt(min(b_end, CUTOFF_DATE), 10, 0),
                    )
                )
                total_docs_seeded += 1

            db.flush()
            return project

        # 6. Seed 3 Historical Completed Spaces (01/09/2026 -> 31/10/2026, 100% DONE)
        seeded_projects: dict[str, models.JiraProject] = {}
        for h_cfg in HISTORICAL_SPACE_ROADMAPS:
            seeded_projects[h_cfg["key"]] = _seed_space_from_blueprint(
                proj_key=h_cfg["key"],
                proj_name=h_cfg["name"],
                proj_desc=h_cfg["description"],
                dept_entry=dept_map[h_cfg["dept_key"]],
                labels=h_cfg["labels"],
                sprint_defs=h_cfg["sprints"],
                epic_defs=h_cfg["epics"],
                leaf_titles=h_cfg["leaf_titles"],
                slot_defs=HIST_STAGGERED_SLOTS,
                is_historical=True,
            )

        # 7. Seed 5 Active Department Spaces (01/11/2026 -> 01/01/2027)
        for p_key in ["AXM", "AIE", "ENG", "PROD", "FIN"]:
            d_entry = dept_map[p_key]
            r_cfg = ACTIVE_SPACE_ROADMAPS[p_key]
            seeded_projects[p_key] = _seed_space_from_blueprint(
                proj_key=p_key,
                proj_name=d_entry["def"]["project_name"],
                proj_desc=d_entry["def"]["project_desc"],
                dept_entry=d_entry,
                labels=r_cfg["labels"],
                sprint_defs=r_cfg["sprints"],
                epic_defs=r_cfg["epics"],
                leaf_titles=r_cfg["leaf_titles"],
                slot_defs=ACTIVE_STAGGERED_SLOTS,
                is_historical=False,
            )

        # 8. Seed Governance Policies & Active Job Openings
        policy_defs = [
            ("agenda_gate", "Bắt buộc Chương trình Nghị sự (Agenda Gate)", "Mọi cuộc họp chính thức phải đính kèm tối thiểu 3 mục nghị sự trước khi bắt đầu.", "MEETING", True),
            ("auto_mom", "Tự động Tổng hợp Biên bản & Kho Chờ Hậu Họp", "Tự động tạo tóm tắt AI và đưa Action Items vào kho chờ unscheduled_items.", "AI", True),
            ("punctuality_guard", "Kiểm soát Đúng giờ & Định mức Công suất 8h/Ngày", "Cảnh báo cuộc họp kéo dài và khóa giao việc vượt định mức 8 giờ/ngày.", "GOVERNANCE", True),
            ("preflight_check", "Kiểm tra Thiết bị Âm thanh & Phụ đề Song ngữ", "Xác minh chất lượng mic và kết nối dịch thuật trước khi vào phòng họp.", "MEETING", True),
            ("tamper_proof_audit", "Nhật ký Kiểm toán Bất biến (Tamper-Proof Audit)", "Ghi vết toàn bộ thao tác phân quyền, điều động nhân sự và xuất báo cáo.", "SECURITY", True),
            ("incident_auto_report", "Cảnh báo Tự động Điểm nghẽn Tiến độ Dự án", "Gửi thông báo tức thì cho Manager khi công việc chạm hạn chưa hoàn thành.", "GOVERNANCE", True),
        ]
        for p_key, p_name, p_desc, p_cat, p_enabled in policy_defs:
            db.add(
                models.OrganizationPolicy(
                    organization_id=org.id,
                    policy_key=p_key,
                    name=p_name,
                    description=p_desc,
                    category=p_cat,
                    enabled=p_enabled,
                )
            )

        hr_entry = dept_map["AXM"]
        ai_entry = dept_map["AIE"]
        db.add_all(
            [
                models.JobOpening(
                    organization_id=org.id,
                    department_id=ai_entry["dept"].id,
                    title="Kỹ Sư Trí Tuệ Nhân Tạo & Nền Tảng Fullstack Cao Cấp (Senior AI & Platform Engineer)",
                    description="Tham gia phát triển lõi Faster-Whisper, Hybrid Vector RAG và hệ thống điều phối dự án thông minh.",
                    requirements="3+ năm kinh nghiệm Python/FastAPI, TypeScript/Next.js và triển khai mô hình LLM/ASR.",
                    salary_range="2.500 - 4.000 USD",
                    level="Senior",
                    work_type="Full-time Hybrid",
                    location="Quận 1, TP. Hồ Chí Minh",
                    benefits="Lương tháng 13+, thưởng hiệu suất Quý, bảo hiểm sức khỏe toàn diện và định mức làm việc chuẩn 8h/ngày.",
                    status=models.JobOpeningStatusEnum.ACTIVE,
                    created_by_id=hr_entry["manager"].id,
                    assigned_hr_member_id=hr_entry["manager_om"].id,
                ),
                models.JobOpening(
                    organization_id=org.id,
                    department_id=hr_entry["dept"].id,
                    title="Trưởng Nhóm Thu Hút Tài Năng Công Nghệ (Lead Tech Talent Acquisition)",
                    description="Dẫn dắt chiến lược tuyển dụng nhân tài AI, vận hành cổng đánh giá Axiom Assessment.",
                    requirements="4+ năm kinh nghiệm tuyển dụng nhân sự công nghệ cao tại các doanh nghiệp sản phẩm B2B/SaaS.",
                    salary_range="1.800 - 2.800 USD",
                    level="Lead",
                    work_type="Full-time",
                    location="Quận 1, TP. Hồ Chí Minh",
                    benefits="Thưởng tuyển dụng vượt chỉ tiêu, ngân sách đào tạo chuyên môn hàng năm.",
                    status=models.JobOpeningStatusEnum.ACTIVE,
                    created_by_id=hr_entry["manager"].id,
                    assigned_hr_member_id=hr_entry["manager_om"].id,
                ),
            ]
        )
        db.flush()

        # 9. Seed Meetings (COMPLETED on/before 2026-12-08, SCHEDULED after 2026-12-08)
        #    + 10 Unscheduled Action Items (`issue_id = None, is_dismissed = False`) for Calendar Drag & Drop
        meeting_defs = [
            # Completed departmental meetings on/before 2026-12-08
            {
                "proj_key": "AXM",
                "sched_date": date(2026, 12, 4),
                "hour": 9,
                "title": "Họp Giao Ban Nhân Sự: Rà Soát Đánh Giá Q4 & Kế Hoạch Đãi Ngộ 2027",
                "agenda": [
                    "1. Tổng kết kết quả hoàn thành công việc tháng 11 của 5 phòng ban",
                    "2. Đánh giá khảo sát mức độ hài lòng với chính sách cân bằng tải 8h/ngày",
                    "3. Chuẩn bị khung đãi ngộ và chỉ tiêu tuyển dụng Quý 1/2027",
                ],
                "transcripts": [
                    (0, "00:00:10", "00:00:30", "Chào cả nhóm, dữ liệu tháng 11 cho thấy không có nhân viên nào bị quá tải nhờ áp dụng chặt quy tắc dưới 8 giờ mỗi ngày."),
                    (1, "00:00:32", "00:00:55", "Em đã tổng hợp xong phản hồi từ 5 bộ phận, điểm hài lòng nội bộ tăng lên 92 phần trăm."),
                    (2, "00:00:58", "00:01:22", "Tuần tới chúng ta sẽ chuẩn bị thêm bảng đối chiếu phúc lợi bảo hiểm mở rộng cho năm 2027."),
                ],
                "summary": "Bộ phận Nhân sự ghi nhận hiệu quả tích cực của định mức công việc 8h/ngày và thống nhất lộ trình hoàn thiện gói phúc lợi 2027.",
                "decisions": [("Duy trì định mức tối đa 8h/ngày làm tiêu chí cốt lõi trong đánh giá vận hành năm 2027.", "Chuẩn hóa chính sách cân bằng tải 8h/ngày")],
                "unscheduled_tasks": [
                    ("Soạn khảo sát nhanh nhu cầu đào tạo chuyên sâu AI Quý 1/2027", 2, "Chuẩn bị phiếu khảo sát nhu cầu học tập cho 5 phòng ban."),
                    ("Cập nhật danh mục gói bảo hiểm sức khỏe mở rộng năm 2027", 1, "Đối chiếu quyền lợi bảo hiểm nhân sự cấp cao."),
                ],
            },
            {
                "proj_key": "AIE",
                "sched_date": date(2026, 12, 5),
                "hour": 10,
                "title": "Hội Thảo R&D: Nghiệm Thu Trích Xuất Action Items & Hybrid Vector RAG",
                "agenda": [
                    "1. Đánh giá độ chính xác trích xuất nhiệm vụ đưa vào kho unscheduled_items",
                    "2. Kiểm tra độ trễ truy vấn ngữ nghĩa Hybrid FTS + Cosine Similarity",
                    "3. Lên kế hoạch tóm tắt phân tầng cuộc họp dài cho cuối tháng 12",
                ],
                "transcripts": [
                    (0, "00:00:12", "00:00:36", "Luồng đưa Action Items vào kho chờ unscheduled_items giúp Trưởng phòng chủ động kiểm soát hoàn toàn lịch trình trên Calendar."),
                    (1, "00:00:38", "00:01:02", "Bộ lọc câu xã giao mới đã giảm 45 phần trăm nhiễu khi bóc tách nhiệm vụ từ biên bản tiếng Việt."),
                    (4, "00:01:05", "00:01:28", "Độ trễ tìm kiếm Hybrid RAG trên Kho Tri thức hiện ổn định ở mức dưới 8 mili-giây."),
                ],
                "summary": "Đội AI R&D nghiệm thu bộ lọc trích xuất unscheduled_items độ chính xác cao và xác nhận hiệu năng Hybrid Vector RAG.",
                "decisions": [("Áp dụng chuẩn JSON Schema mới cho toàn bộ tác vụ bóc tách nhiệm vụ hậu cuộc họp.", "Chuẩn hóa Schema bóc tách unscheduled_items")],
                "unscheduled_tasks": [
                    ("Bổ sung 100 mẫu hội thoại thương lượng deadline vào tập test NER", 4, "Tăng độ chính xác nhận diện biểu thức ngày tháng tương đối."),
                    ("Đo kiểm tốc độ khôi phục dấu câu trên luồng âm thanh tiếng Anh chuyên ngành", 2, "Đánh giá thêm tập mẫu hội thảo quốc tế."),
                ],
            },
            {
                "proj_key": "ENG",
                "sched_date": date(2026, 12, 7),
                "hour": 14,
                "title": "Planning Kỹ Thuật: Động Cơ Công Suất 8h/Ngày & Đối Chiếu Baseline Timeline",
                "agenda": [
                    "1. Kiểm tra ràng buộc khóa giao việc vượt 8h/ngày và độc quyền 1 dự án/nhân sự",
                    "2. Rà soát luồng cảnh báo điểm nghẽn và thanh đo độ lệch Baseline Timeline",
                    "3. Chuẩn bị kế hoạch tối ưu chỉ mục PostgreSQL cho chặng cuối tháng 12",
                ],
                "transcripts": [
                    (0, "00:00:10", "00:00:34", "Động cơ kiểm tra quỹ 8 giờ mỗi ngày đã chặn chính xác mọi thao tác giao chồng chéo trên cả List, Modal và Calendar."),
                    (1, "00:00:36", "00:01:00", "Thanh đối chiếu Baseline Timeline trên giao diện cập nhật tức thì ở 0 mili-giây ngay khi Manager kéo thanh tiến độ."),
                    (3, "00:01:02", "00:01:25", "Toàn bộ 134 bài kiểm thử pytest và kiểm tra định dạng Prettier đều đạt 100 phần trăm."),
                ],
                "summary": "Bộ phận Kỹ thuật xác nhận hoàn tất động cơ điều phối công suất 8h/ngày, độc quyền dự án và đo độ lệch Timeline thời gian thực.",
                "decisions": [("Bắt buộc kiểm tra tự động toàn bộ ràng buộc 8h/ngày ở tầng Backend cho mọi API cập nhật công việc.", "Khóa chặt ràng buộc công suất 8h/ngày ở Backend")],
                "unscheduled_tasks": [
                    ("Viết tài liệu hướng dẫn tích hợp Webhook cảnh báo điểm nghẽn dự án", 0, "Đặc tả payload sự kiện TASK_BOTTLENECK cho hệ thống giám sát."),
                    ("Kiểm tra độ trễ đồng bộ thông báo SSE khi mở 10 tab trình duyệt cùng lúc", 2, "Đo mức tiêu thụ tài nguyên kết nối đa tab."),
                ],
            },
            {
                "proj_key": "PROD",
                "sched_date": date(2026, 12, 8),
                "hour": 9,
                "title": "Review Thiết Kế: Bậc Thang Timeline Chống Chồng Chéo & Khay Lịch Tháng",
                "agenda": [
                    "1. Nghiệm thu bố cục sắp xếp cây 4 tầng theo dòng thời gian trên bảng Timeline",
                    "2. Đánh giá trải nghiệm kéo thả khay unscheduled_items lên Calendar",
                    "3. Kiểm tra tự động căn khung ngày khi xem lại các dự án lịch sử đã hoàn thành",
                ],
                "transcripts": [
                    (0, "00:00:12", "00:00:35", "Khi sắp xếp theo cây EPIC, STORY, TASK kết hợp ngày bắt đầu tăng dần, biểu đồ Timeline tạo thành đường bậc thang rất thoáng mắt."),
                    (2, "00:00:38", "00:01:02", "Khi người dùng mở lại các dự án giai đoạn tháng 9 và tháng 10 đã hoàn thành, khung lịch tự động nhảy về đúng giai đoạn đó."),
                ],
                "summary": "Bộ phận Sản phẩm & Thiết kế nghiệm thu bố cục bậc thang Timeline 4 tầng và tính năng tự động căn khung nhìn dự án lịch sử.",
                "decisions": [("Chuẩn hóa khung nhìn bậc thang nối tiếp và khóa cứng kích thước bộ chọn khung ngày trên Timeline.", "Chuẩn hóa giao diện Timeline bậc thang Zero-CLS")],
                "unscheduled_tasks": [
                    ("Thiết kế bộ biểu tượng trạng thái thu gọn cho chế độ in báo cáo PDF lộ trình", 1, "Chuẩn bị tài nguyên đồ họa vector sắc nét khi xuất PDF."),
                    ("Tổng hợp danh sách phím tắt điều hướng nhanh giữa List, Board và Timeline", 4, "Nâng cao tốc độ thao tác cho Project Manager."),
                ],
            },
            {
                "proj_key": "FIN",
                "sched_date": date(2026, 12, 8),
                "hour": 14,
                "title": "Họp Kiểm Toán Nội Bộ: Đối Soát Tuân Thủ ISO 27001 & Khung Ngân Sách 2027",
                "agenda": [
                    "1. Báo cáo kết quả tiết kiệm 32% chi phí hạ tầng Cloud FinOps Quý 4",
                    "2. Rà soát biên bản kiểm toán nhật ký an ninh SOC và quyền riêng tư dữ liệu",
                    "3. Thống nhất tiến độ thẩm định ngân sách năm 2027 từ tuần sau",
                ],
                "transcripts": [
                    (0, "00:00:15", "00:00:40", "Chi phí vận hành hạ tầng tháng 11 giảm đúng 32 phần trăm theo mục tiêu FinOps, tạo dư địa tốt cho ngân sách R&D năm 2027."),
                    (3, "00:00:42", "00:01:06", "Hồ sơ đối chiếu kiểm soát truy cập RBAC và nhật ký AuditLog đều đạt chuẩn kiểm toán nội bộ."),
                ],
                "summary": "Bộ phận Tài chính xác nhận hoàn thành mục tiêu tiết kiệm Cloud FinOps tháng 11 và sẵn sàng bước vào đợt chốt ngân sách 2027.",
                "decisions": [("Phân bổ 50% khoản tiết kiệm Cloud FinOps vào quỹ nâng cấp hạ tầng AI On-Premise năm 2027.", "Tái đầu tư ngân sách tiết kiệm Cloud FinOps")],
                "unscheduled_tasks": [
                    ("Lập phụ lục đối chiếu chi phí bản quyền phần mềm theo đầu nhân sự 2027", 0, "Cập nhật định mức chi phí công cụ làm việc cho 5 phòng ban."),
                    ("Rà soát danh mục nhà cung cấp dịch vụ đám mây dự phòng đa vùng", 3, "Đánh giá rủi ro nhà cung cấp theo tiêu chuẩn ISO 27001."),
                ],
            },
            # Future scheduled meetings strictly AFTER 2026-12-08 (status = SCHEDULED)
            {
                "proj_key": "ENG",
                "sched_date": date(2026, 12, 10),
                "hour": 10,
                "title": "Họp Kỹ Thuật Tuần Tới: Chuẩn Bị Tối Ưu Chỉ Mục PostgreSQL & Cụm LiveKit HA",
                "agenda": [
                    "1. Thẩm định kế hoạch đánh chỉ mục tối ưu truy vấn lịch trình đa phòng ban",
                    "2. Kiểm tra kịch bản mô phỏng failover cụm LiveKit SFU",
                    "3. Phân công ca trực vận hành ổn định dịp cuối năm",
                ],
            },
            {
                "proj_key": "AIE",
                "sched_date": date(2026, 12, 11),
                "hour": 14,
                "title": "Họp R&D Định Kỳ: Thiết Kế Kiến Trúc Tóm Tắt Phân Tầng Map-Reduce",
                "agenda": [
                    "1. Trình bày thiết kế tóm tắt theo từng chủ đề Agenda cho cuộc họp dài",
                    "2. Thống nhất tiêu chí đo lường ROUGE-L và độ bao phủ quyết định",
                    "3. Xác nhận lịch thực thi Sprint 3 không vượt 8h/ngày",
                ],
            },
            {
                "proj_key": "AXM",
                "sched_date": date(2026, 12, 14),
                "hour": 9,
                "title": "Khởi Động Sprint 3 Nhân Sự: Thẩm Định Khung Lương Thưởng & Biên Chế 2027",
                "agenda": [
                    "1. Đối chiếu báo cáo mặt bằng lương thị trường công nghệ 2027",
                    "2. Xem xét đề xuất chỉ tiêu tuyển dụng Quý 1/2027 của 5 phòng ban",
                    "3. Thống nhất lịch trình phê duyệt cùng Chủ tịch HĐQT",
                ],
            },
            {
                "proj_key": None,
                "sched_date": date(2026, 12, 16),
                "hour": 15,
                "title": "Hội Nghị Giao Ban Điều Hành Toàn Công Ty: Tổng Kết Quý 4 & Lộ Trình 2027",
                "agenda": [
                    "1. Báo cáo tổng hợp tiến độ 5 dự án trọng điểm Quý 4/2026",
                    "2. Đánh giá hiệu quả mô hình phân bổ công suất chuẩn 8h/ngày toàn doanh nghiệp",
                    "3. Công bố định hướng chiến lược Axiom Enterprise DX-OS năm 2027",
                ],
            },
        ]

        total_meetings_seeded = 0
        total_unscheduled_seeded = 0
        total_chunks_seeded = 0
        first_completed_meeting_id: Optional[str] = None

        for m_def in meeting_defs:
            p_key = m_def["proj_key"]
            sched_d: date = m_def["sched_date"]
            is_completed = sched_d <= CUTOFF_DATE
            m_status = (
                models.MeetingStatusEnum.COMPLETED
                if is_completed
                else models.MeetingStatusEnum.SCHEDULED
            )
            sched_dt = _utc_dt(sched_d, m_def["hour"], 0)

            if p_key:
                d_entry = dept_map[p_key]
                host_u = d_entry["manager"]
                dept_id_val = d_entry["dept"].id
                participants = [host_u] + d_entry["members"]
            else:
                host_u = owner
                dept_id_val = None
                participants = [owner] + [dept_map[k]["manager"] for k in ["AXM", "AIE", "ENG", "PROD", "FIN"]]

            meeting = models.Meeting(
                organization_id=org.id,
                department_id=dept_id_val,
                created_by_id=host_u.id,
                title=m_def["title"],
                description="\n".join(f"- {a}" for a in m_def["agenda"]),
                status=m_status,
                meeting_type="OFFICIAL",
                scheduled_at=sched_dt,
                started_at=sched_dt if is_completed else None,
                ended_at=(sched_dt + timedelta(minutes=50)) if is_completed else None,
                created_at=sched_dt - timedelta(days=2),
            )
            db.add(meeting)
            db.flush()
            total_meetings_seeded += 1
            if is_completed and not first_completed_meeting_id:
                first_completed_meeting_id = meeting.id

            # Attendees
            for idx_p, part_u in enumerate(participants):
                db.add(
                    models.MeetingMember(
                        meeting_id=meeting.id,
                        user_id=part_u.id,
                        role=(
                            models.MeetingMemberRoleEnum.HOST
                            if idx_p == 0
                            else models.MeetingMemberRoleEnum.PARTICIPANT
                        ),
                        status=(
                            models.MeetingMemberStatusEnum.JOINED
                            if is_completed
                            else models.MeetingMemberStatusEnum.INVITED
                        ),
                        joined_at=sched_dt if is_completed else None,
                    )
                )

            # Topics (Agenda items)
            topics: list[models.Topic] = []
            for t_idx, ag_line in enumerate(m_def["agenda"], start=1):
                tp = models.Topic(
                    meeting_id=meeting.id,
                    title=ag_line,
                    transcript_text=f"Nội dung thảo luận chuyên sâu: {ag_line}" if is_completed else None,
                    order_index=t_idx,
                    status=(
                        models.TopicStatusEnum.COMPLETED
                        if is_completed
                        else models.TopicStatusEnum.PENDING
                    ),
                )
                db.add(tp)
                db.flush()
                topics.append(tp)

            if is_completed:
                first_seg_id: Optional[str] = None
                for seq_i, (spk_idx, st_t, en_t, text_val) in enumerate(
                    m_def.get("transcripts", []), start=1
                ):
                    spk_u = participants[spk_idx % len(participants)]
                    seg = models.TranscriptSegment(
                        meeting_id=meeting.id,
                        topic_id=topics[(seq_i - 1) % len(topics)].id if topics else None,
                        speaker_id=spk_u.id,
                        start_time=st_t,
                        end_time=en_t,
                        content=text_val,
                        confidence="0.97",
                        sequence=seq_i,
                    )
                    db.add(seg)
                    db.flush()
                    if not first_seg_id:
                        first_seg_id = seg.id

                    vec = embedding_service.embed_text(f"{meeting.title}. {text_val}")
                    db.add(
                        models.KnowledgeChunk(
                            meeting_id=meeting.id,
                            source_type=models.TranscriptSourceTypeEnum.TRANSCRIPT,
                            source_id=seg.id,
                            content=text_val,
                            chunk_index=seq_i,
                            metadata_json=json.dumps(
                                {
                                    "speaker_name": spk_u.full_name,
                                    "start_time": st_t,
                                    "end_time": en_t,
                                    "meeting_title": meeting.title,
                                    "embedding": vec,
                                }
                            ),
                            created_at=sched_dt + timedelta(minutes=seq_i * 4),
                        )
                    )
                    total_chunks_seeded += 1

                db.add(
                    models.MeetingSummary(
                        meeting_id=meeting.id,
                        summary=m_def["summary"],
                        key_points="\n".join(f"• {a}" for a in m_def["agenda"]),
                        decisions="\n".join(d[0] for d in m_def.get("decisions", [])),
                    )
                )

                for dec_desc, dec_msg in m_def.get("decisions", []):
                    db.add(
                        models.MeetingDecision(
                            meeting_id=meeting.id,
                            topic_id=topics[0].id if topics else None,
                            transcript_segment_id=first_seg_id,
                            proposer_id=host_u.id,
                            description=dec_desc,
                            key_message=dec_msg,
                            evidence_sentence=dec_desc,
                            status=models.MeetingDecisionStatusEnum.AGREED,
                        )
                    )

                # Seed unscheduled_items (`issue_id = None, is_dismissed = False`) for Calendar Drag & Drop
                if p_key:
                    d_members = dept_map[p_key]["members"]
                    for ut_title, mem_idx, ut_desc in m_def.get("unscheduled_tasks", []):
                        suggested_u = d_members[mem_idx % len(d_members)]
                        db.add(
                            models.FollowUpTask(
                                meeting_id=meeting.id,
                                topic_id=topics[-1].id if topics else None,
                                transcript_segment_id=first_seg_id,
                                assignee_id=suggested_u.id,
                                title=ut_title,
                                description=ut_desc,
                                evidence_quote=ut_desc,
                                deadline=None,
                                status=models.FollowUpTaskStatusEnum.CONFIRMED,
                                source=models.FollowUpTaskSourceEnum.AI_FULL,
                                issue_id=None,
                                is_dismissed=False,
                            )
                        )
                        total_unscheduled_seeded += 1

            db.flush()

        # 10. Seed Physical Knowledge Documents & Audit Logs
        kb_dir = os.path.join("storage/knowledge", org.id)
        os.makedirs(kb_dir, exist_ok=True)
        kb_docs = [
            (
                "Quy_Chuan_Dieu_Phoi_Cong_Suat_8h_Axiom_DX_OS.md",
                "# QUY CHUẨN ĐIỀU PHỐI NGUỒN LỰC 8H/NGÀY & CÂY DỰ ÁN 4 TẦNG\n\n"
                "1. Mỗi công việc thực thi (`TASK` / `BUG`) có thời lượng ước lượng `< 8.0 giờ`.\n"
                "2. Mỗi chuyên viên chuyên trách đúng 1 Phòng ban và 1 Dự án đang hoạt động tại một thời điểm.\n"
                "3. Lịch trình sắp xếp dạng bậc thang nối tiếp đảm bảo không nhân sự nào vượt `8h/ngày`.\n",
            ),
            (
                "Kien_Truc_Faster_Whisper_Va_Hybrid_Vector_RAG.md",
                "# KIẾN TRÚC NHẬN DẠNG GIỌNG NÓI & TÌM KIẾM NGỮ NGHĨA HYBRID RAG\n\n"
                "- Faster-Whisper Large-v3 kết hợp bộ lọc Silero VAD và dịch máy CTranslate2 INT8.\n"
                "- Kho chờ hậu cuộc họp `unscheduled_items` cho phép kéo thả trực tiếp vào Lịch dự án.\n",
            ),
        ]
        for fname, ftext in kb_docs:
            fpath = os.path.join(kb_dir, fname)
            fbytes = ftext.encode("utf-8")
            with open(fpath, "wb") as f:
                f.write(fbytes)
            db.add(
                models.KnowledgeDocument(
                    organization_id=org.id,
                    meeting_id=first_completed_meeting_id,
                    uploaded_by_id=owner.id,
                    filename=fname,
                    file_path=fpath,
                    file_size=len(fbytes),
                    vector_status="READY",
                )
            )

        audit_entries = [
            (owner.id, "CLEAN_RESET_DATASET", "org:axiom", "Khởi tạo mới toàn bộ hệ sinh thái 8 Spaces chuẩn bậc thang 8h/ngày"),
            (dept_map["ENG"]["manager"].id, "CREATE_SPACE", "space:ENG", "Thiết lập lộ trình ENG Quý 4 (01/11/2026 → 01/01/2027) & lưu trữ ENG0"),
            (dept_map["AIE"]["manager"].id, "CREATE_SPACE", "space:AIE", "Thiết lập lộ trình AIE Quý 4 (01/11/2026 → 01/01/2027) & lưu trữ AIE0"),
            (dept_map["PROD"]["manager"].id, "CREATE_SPACE", "space:PROD", "Thiết lập lộ trình PROD Quý 4 (01/11/2026 → 01/01/2027) & lưu trữ PROD0"),
            (dept_map["AXM"]["manager"].id, "CREATE_SPACE", "space:AXM", "Thiết lập lộ trình AXM Quý 4 (01/11/2026 → 01/01/2027)"),
            (dept_map["FIN"]["manager"].id, "CREATE_SPACE", "space:FIN", "Thiết lập lộ trình FIN Quý 4 (01/11/2026 → 01/01/2027)"),
        ]
        for a_uid, a_act, a_res, a_det in audit_entries:
            db.add(
                models.AuditLog(
                    organization_id=org.id,
                    user_id=a_uid,
                    action=a_act,
                    resource=a_res,
                    details=a_det,
                    ip_address="192.168.1.108",
                )
            )

        db.flush()

        # 11. Hard Self-Audit of all constraints BEFORE committing!
        audit_report = verify_seeded_dataset_invariants(db, org.id)

        db.commit()

        return {
            "organization": org.name,
            "organization_id": org.id,
            "cutoff_date": CUTOFF_DATE.isoformat(),
            "active_window": f"{ACTIVE_START_DATE.isoformat()} -> {ACTIVE_END_DATE.isoformat()}",
            "historical_window": f"{HIST_START_DATE.isoformat()} -> {HIST_END_DATE.isoformat()}",
            "total_users": db.query(models.User).count(),
            "total_departments": len(dept_map),
            "total_spaces": len(seeded_projects),
            "total_sprints": total_sprints_seeded,
            "total_work_items": total_issues_seeded,
            "total_space_docs": total_docs_seeded,
            "total_meetings": total_meetings_seeded,
            "total_unscheduled_items": total_unscheduled_seeded,
            "total_knowledge_chunks": total_chunks_seeded,
            "invariant_audit": audit_report,
        }
    except Exception:
        db.rollback()
        raise
    finally:
        if owns_session:
            db.close()


if __name__ == "__main__":
    result = seed_enterprise_dataset()
    print("=== AXIOM CLEAN STAGGERED 8H/DAY DATASET SEEDED SUCCESSFULLY ===")
    print(json.dumps(result, indent=2, ensure_ascii=False))
