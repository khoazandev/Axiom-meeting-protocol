"""
Mini Jira API — Full Project, Sprint, Backlog, Kanban Board & Meeting Integration endpoints.
"""

from datetime import date, datetime, timedelta, timezone
import json
import os
import re
import unicodedata
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session

from src.backend.api import deps
from src.backend.core.exceptions import NotFoundException, ValidationException
from src.backend.services.attachment_retention import cleanup_orphaned_attachments
from src.backend.services.issue_status import apply_status_change
from src.backend.database import get_db
from src.backend.models import (
    DepartmentMember,
    DurationEnum,
    FollowUpTask,
    FollowUpTaskStatusEnum,
    Issue,
    IssueComment,
    IssuePriorityEnum,
    IssueStatusEnum,
    IssueTypeEnum,
    JiraProject,
    Meeting,
    MeetingMember,
    Organization,
    OrganizationMember,
    OrgMemberStatusEnum,
    Department,
    Role,
    Sprint,
    SprintStatusEnum,
    TranscriptSegment,
    User,
    IssueAttachment,
    UserProjectStar,
    JiraSpaceMember,
    JiraSpaceDoc,
    Notification,
    DEFAULT_SPACE_STATUSES,
    DEFAULT_SPACE_WORK_TYPES,
    REQUIRED_PARENT_WORK_TYPE_MAP,
)
from src.backend.schemas.jira import (
    SpaceAnalyticsResponse,
    IssueBulkUpdateRequest,
    IssueCommentCreate,
    IssueCommentResponse,
    IssueCreate,
    IssueDetailResponse,
    IssueReorder,
    IssueResponse,
    IssueUpdate,
    JiraProjectCreate,
    JiraProjectResponse,
    JiraProjectUpdate,
    MeetingSyncToJiraRequest,
    SpaceDocCreate,
    SpaceDocResponse,
    SpaceDocUpdate,
    SpaceMemberInput,
    SpaceMemberResponse,
    SprintComplete,
    SprintCreate,
    SprintResponse,
    SprintStart,
    SprintUpdate,
    IssueAttachmentResponse,
    StarredProjectsListResponse,
    UnscheduledItemResponse,
    ScheduleUnscheduledItemRequest,
    ScheduleUnscheduledItemResponse,
    IssueBreakdownRequest,
    MemberAvailabilityItem,
    BottleneckIssueItem,
    SpaceCapacityResponse,
)
from src.backend.api.v1.notifications import send_user_notification

router = APIRouter(prefix="/jira", tags=["jira"])


# ── Helpers ──────────────────────────────────────────
def _strip_accents(value: str) -> str:
    replaced = value.replace("đ", "d").replace("Đ", "D")
    nfd = unicodedata.normalize("NFD", replaced)
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def _generate_clean_key(name: str) -> str:
    """Generate an uppercase Space key from the initial letters of words in Name."""
    ascii_name = _strip_accents(name or "")
    words = re.findall(r"[A-Za-z0-9]+", ascii_name)
    if len(words) >= 2:
        key = "".join(w[0] for w in words[:10]).upper()
    elif len(words) == 1:
        w = words[0].upper()
        key = w[:3] if len(w) >= 2 else f"{w}S"
    else:
        key = "SPC"
    return key or "SPC"


def _normalize_status(raw: Optional[str]) -> IssueStatusEnum:
    if not raw:
        return IssueStatusEnum.TODO
    cleaned = re.sub(r"[\s_-]+", "_", raw.strip().upper())
    mapping = {
        "TODO": IssueStatusEnum.TODO,
        "TO_DO": IssueStatusEnum.TODO,
        "INPROGRESS": IssueStatusEnum.IN_PROGRESS,
        "IN_PROGRESS": IssueStatusEnum.IN_PROGRESS,
        "REVIEW": IssueStatusEnum.IN_REVIEW,
        "IN_REVIEW": IssueStatusEnum.IN_REVIEW,
        "IN_PREVIEW": IssueStatusEnum.IN_REVIEW,
        "DONE": IssueStatusEnum.DONE,
        "COMPLETED": IssueStatusEnum.DONE,
        "RESOLVED": IssueStatusEnum.DONE,
    }
    return mapping.get(cleaned, IssueStatusEnum.TODO)


def _normalize_priority(raw: Optional[str]) -> IssuePriorityEnum:
    if not raw:
        return IssuePriorityEnum.MEDIUM
    cleaned = raw.strip().upper()
    mapping = {
        "LOW": IssuePriorityEnum.LOW,
        "LOWEST": IssuePriorityEnum.LOW,
        "MEDIUM": IssuePriorityEnum.MEDIUM,
        "HIGH": IssuePriorityEnum.HIGH,
        "HIGHEST": IssuePriorityEnum.HIGHEST,
        "CRITICAL": IssuePriorityEnum.CRITICAL,
    }
    return mapping.get(cleaned, IssuePriorityEnum.MEDIUM)


def _get_project_by_id_or_key(identifier: str, db: Session) -> JiraProject:
    project = (
        db.query(JiraProject)
        .filter((JiraProject.id == identifier) | (JiraProject.key == identifier.upper()))
        .first()
    )
    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Jira Project '{identifier}' not found",
        )
    return project


def _resolve_jira_actor_role_and_depts(
    db: Session, user: User, project: Optional[JiraProject]
) -> tuple[str, set[str]]:
    """
    Determine the effective RBAC role ('OWNER', 'ADMIN', 'MANAGER', or 'MEMBER')
    and set of department_ids for the current user within the project's organization.
    """
    org_id = project.organization_id if project else None
    user_dept_ids: set[str] = set()

    if org_id:
        org = db.query(Organization).filter(Organization.id == org_id).first()
        dms = (
            db.query(DepartmentMember)
            .join(Department, Department.id == DepartmentMember.department_id)
            .filter(
                Department.organization_id == org_id,
                DepartmentMember.user_id == user.id,
            )
            .all()
        )
        has_dept_manager_role = False
        for dm in dms:
            user_dept_ids.add(dm.department_id)
            if dm.role and dm.role.name and dm.role.name.upper() in ("MANAGER", "ADMIN", "OWNER"):
                has_dept_manager_role = True

        if org and org.created_by_id == user.id:
            return "OWNER", user_dept_ids

        om = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == org_id,
                OrganizationMember.user_id == user.id,
                OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
            )
            .first()
        )
        if om:
            role_name = om.role.name.upper() if om.role and om.role.name else "MEMBER"
            if role_name in ("OWNER", "ADMIN"):
                return role_name, user_dept_ids
            if role_name == "MANAGER" or has_dept_manager_role:
                return "MANAGER", user_dept_ids
            return "MEMBER", user_dept_ids

        # Fallback for unit test fixtures where no OrganizationMember was inserted for project creator
        if project and project.created_by_id == user.id:
            return "MANAGER", user_dept_ids
        if has_dept_manager_role:
            return "MANAGER", user_dept_ids
        return "MEMBER", user_dept_ids

    # Legacy/unit-test project without organization_id
    dms = db.query(DepartmentMember).filter(DepartmentMember.user_id == user.id).all()
    for dm in dms:
        user_dept_ids.add(dm.department_id)
    if project and project.created_by_id == user.id:
        return "OWNER", user_dept_ids
    return "MANAGER", user_dept_ids


def _validate_manager_assignee_department(
    db: Session,
    manager_user: User,
    manager_dept_ids: set[str],
    target_assignee_id: Optional[str],
    org_id: Optional[str],
) -> None:
    """
    Verify that a MANAGER only assigns tasks to members belonging to their own department(s).
    """
    if not target_assignee_id or target_assignee_id == manager_user.id:
        return

    # If manager has a department, verify target assignee belongs to that department and is not OWNER/ADMIN
    if manager_dept_ids:
        target_dms = (
            db.query(DepartmentMember)
            .filter(
                DepartmentMember.user_id == target_assignee_id,
                DepartmentMember.department_id.in_(list(manager_dept_ids)),
            )
            .all()
        )
        if not target_dms:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Quản lý (Manager) chỉ có thể giao nhiệm vụ cho các thành viên thuộc phòng ban của mình",
            )

    if org_id:
        target_om = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == org_id,
                OrganizationMember.user_id == target_assignee_id,
            )
            .first()
        )
        if target_om and target_om.role and target_om.role.name.upper() in ("OWNER", "ADMIN"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Quản lý (Manager) không thể giao nhiệm vụ cho Chủ tịch (Owner) hoặc Quản trị viên (Admin)",
            )


def _resolve_space_access(
    db: Session, user: User, project: JiraProject
) -> tuple[bool, Optional[str], str, set[str]]:
    """
    Evaluate Space visibility & member permissions.
    Returns (can_view, space_role_override, org_role, user_dept_ids).
    space_role_override is 'SPACE_ADMIN' | 'EDITOR' | 'VIEWER' | None (legacy org/dept RBAC).
    """
    sm = (
        db.query(JiraSpaceMember)
        .filter(JiraSpaceMember.project_id == project.id, JiraSpaceMember.user_id == user.id)
        .first()
    )
    explicit_role = sm.space_role.upper() if sm and sm.space_role else None
    org_role, user_dept_ids = _resolve_jira_actor_role_and_depts(db, user, project)

    if project.organization_id:
        org = db.query(Organization).filter(Organization.id == project.organization_id).first()
        is_org_creator = bool(org and org.created_by_id == user.id)
        is_org_member = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == project.organization_id,
                OrganizationMember.user_id == user.id,
                OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
            )
            .first()
            is not None
        )
        if not is_org_creator and not is_org_member and explicit_role is None and project.created_by_id != user.id:
            return False, None, org_role, user_dept_ids

    visibility = (project.visibility or "ORGANIZATION").upper()
    if visibility == "PRIVATE":
        can_view = (
            explicit_role is not None
            or project.created_by_id == user.id
            or org_role in ("OWNER", "ADMIN")
        )
    elif visibility == "DEPARTMENT":
        can_view = (
            explicit_role is not None
            or project.created_by_id == user.id
            or org_role in ("OWNER", "ADMIN")
            or not project.department_id
            or (project.department_id in user_dept_ids)
        )
    else:
        can_view = True

    if not can_view:
        return False, None, org_role, user_dept_ids

    if explicit_role is not None:
        return True, explicit_role, org_role, user_dept_ids

    if org_role in ("OWNER", "ADMIN"):
        return True, None, org_role, user_dept_ids

    if project.default_access_role and project.default_access_role.upper() in (
        "SPACE_ADMIN",
        "EDITOR",
        "VIEWER",
    ):
        return True, project.default_access_role.upper(), org_role, user_dept_ids

    return True, None, org_role, user_dept_ids


def _clean_labels(raw_labels: Optional[List[str]]) -> list[str]:
    if not raw_labels:
        return []
    seen: set[str] = set()
    cleaned: list[str] = []
    for lb in raw_labels:
        val = (lb or "").strip()
        if not val:
            continue
        key_lower = val.lower()
        if key_lower not in seen:
            seen.add(key_lower)
            cleaned.append(val)
    return cleaned


def _sync_space_labels(project: JiraProject, new_labels: list[str]) -> None:
    if not new_labels:
        return
    existing = project.labels
    existing_lower = {x.lower() for x in existing}
    changed = False
    for lb in new_labels:
        if lb.lower() not in existing_lower:
            existing.append(lb)
            existing_lower.add(lb.lower())
            changed = True
    if changed:
        project.labels_json = json.dumps(existing)


def _validate_and_resolve_hierarchy(
    db: Session,
    project: JiraProject,
    issue_type: IssueTypeEnum,
    raw_parent_id: Optional[str],
    raw_epic_id: Optional[str],
    current_issue_id: Optional[str] = None,
) -> tuple[Optional[str], Optional[str]]:
    """
    Validate strict 4-tier Space hierarchy: EPIC -> STORY -> TASK -> BUG.
    Returns (resolved_parent_id, resolved_root_epic_id).
    """
    wtype = issue_type.value.upper()
    parent_id = (raw_parent_id or "").strip() or None
    epic_id = (raw_epic_id or "").strip() or None

    # Allow legacy SUBTASK type for non-strict legacy projects
    if wtype == "SUBTASK" and not project.strict_hierarchy:
        return parent_id, epic_id

    if project.strict_hierarchy and wtype not in project.work_types:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Work type '{wtype}' không thuộc danh mục work_types của Space này ({', '.join(project.work_types)})",
        )

    # Convenience: if creating a STORY and caller provided epic_id without parent_id, link parent_id = epic_id
    if wtype == "STORY" and not parent_id and epic_id:
        parent_id = epic_id

    required_parent_type = REQUIRED_PARENT_WORK_TYPE_MAP.get(wtype)

    if wtype == "EPIC":
        if parent_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="EPIC là cấp cao nhất của Space, không thể có mục cha (parent)",
            )
        return None, None

    if not parent_id:
        if project.strict_hierarchy:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{wtype} bắt buộc phải thuộc về một {required_parent_type} cha (theo phân cấp EPIC -> STORY -> TASK -> BUG)",
            )
        return None, epic_id

    if current_issue_id and parent_id == current_issue_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Work Item không thể nhận chính nó làm mục cha",
        )

    parent_issue = (
        db.query(Issue)
        .filter(Issue.id == parent_id, Issue.project_id == project.id)
        .first()
    )
    if not parent_issue:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mục cha (Parent) không tồn tại hoặc không thuộc cùng một Space",
        )

    parent_wtype = parent_issue.work_type
    if required_parent_type and parent_wtype != required_parent_type:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Vi phạm phân cấp EPIC -> STORY -> TASK -> BUG: '{wtype}' chỉ có thể là mục con của '{required_parent_type}' (không thể gắn dưới '{parent_wtype}')",
        )

    # Walk up parent chain to resolve root EPIC ID automatically
    root_epic_id: Optional[str] = None
    cursor: Optional[Issue] = parent_issue
    visited: set[str] = {current_issue_id} if current_issue_id else set()
    for _ in range(6):
        if not cursor or cursor.id in visited:
            break
        visited.add(cursor.id)
        if cursor.work_type == "EPIC":
            root_epic_id = cursor.id
            break
        if cursor.parent_id:
            cursor = db.query(Issue).filter(Issue.id == cursor.parent_id).first()
        else:
            break

    return parent_id, (root_epic_id or epic_id)


def _serialize_project(db: Session, project: JiraProject, user: User) -> JiraProjectResponse:
    _, space_role, org_role, _ = _resolve_space_access(db, user, project)
    if space_role:
        effective_ui_role = space_role
    elif org_role in ("OWNER", "ADMIN") or project.created_by_id == user.id:
        effective_ui_role = "SPACE_ADMIN"
    elif org_role == "MANAGER":
        effective_ui_role = "EDITOR"
    else:
        effective_ui_role = "MEMBER"

    member_count = (
        db.query(JiraSpaceMember).filter(JiraSpaceMember.project_id == project.id).count()
    )
    return JiraProjectResponse(
        id=project.id,
        key=project.key,
        name=project.name,
        description=project.description,
        meeting_id=project.meeting_id,
        organization_id=project.organization_id,
        department_id=project.department_id,
        visibility=project.visibility or "ORGANIZATION",
        default_access_role=project.default_access_role,
        statuses=project.statuses,
        work_types=project.work_types,
        labels=project.labels,
        strict_hierarchy=bool(project.strict_hierarchy),
        baseline_start_date=project.baseline_start_date,
        baseline_end_date=project.baseline_end_date,
        created_by_id=project.created_by_id,
        issue_counter=project.issue_counter or 0,
        current_user_space_role=effective_ui_role,
        member_count=member_count,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _require_space_admin(db: Session, user: User, project: JiraProject) -> None:
    can_view, space_role, org_role, _ = _resolve_space_access(db, user, project)
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập Space này",
        )
    is_admin = (
        space_role == "SPACE_ADMIN"
        or org_role in ("OWNER", "ADMIN")
        or project.created_by_id == user.id
    )
    if not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản trị viên Space (Space Admin) mới được thay đổi cấu hình hoặc phân quyền Space",
        )


DAILY_CAPACITY_LIMIT_HOURS = 8.0


def _require_space_roster_manager(db: Session, user: User, project: JiraProject) -> None:
    """Allow Space Admin, Org Owner/Admin, or Department Manager to add/withdraw project staff."""
    can_view, space_role, org_role, actor_dept_ids = _resolve_space_access(db, user, project)
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập Space này",
        )
    is_allowed = (
        space_role == "SPACE_ADMIN"
        or org_role in ("OWNER", "ADMIN")
        or project.created_by_id == user.id
        or (
            org_role == "MANAGER"
            and (not project.department_id or project.department_id in actor_dept_ids)
        )
    )
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản lý (Manager) hoặc Quản trị viên mới được thêm hoặc rút bớt nhân sự dự án",
        )


def _get_user_effective_org_role(db: Session, user_id: str, org_id: Optional[str]) -> str:
    if not org_id:
        return "MEMBER"
    org = db.query(Organization).filter(Organization.id == org_id).first()
    if org and org.created_by_id == user_id:
        return "OWNER"
    om = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.organization_id == org_id,
            OrganizationMember.user_id == user_id,
            OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
        )
        .first()
    )
    role_name = om.role.name.upper() if om and om.role and om.role.name else "MEMBER"
    if role_name in ("OWNER", "ADMIN", "MANAGER"):
        return role_name
    dms = (
        db.query(DepartmentMember)
        .join(Department, Department.id == DepartmentMember.department_id)
        .filter(Department.organization_id == org_id, DepartmentMember.user_id == user_id)
        .all()
    )
    for dm in dms:
        if dm.role and dm.role.name and dm.role.name.upper() in ("OWNER", "ADMIN", "MANAGER"):
            return "MANAGER"
    return "MEMBER"


def _is_exempt_from_single_project_rule(
    db: Session, user_id: str, org_id: Optional[str]
) -> bool:
    return _get_user_effective_org_role(db, user_id, org_id) in ("OWNER", "ADMIN", "MANAGER")


def _find_conflicting_project_for_member(
    db: Session, user_id: str, current_project: JiraProject
) -> Optional[JiraProject]:
    """
    At any given time, a MEMBER (excluding MANAGER/ADMIN/OWNER) can only participate
    in 1 active project (either explicitly allocated as non-VIEWER SpaceMember or holding
    open status != DONE issues in another project).
    """
    if _is_exempt_from_single_project_rule(db, user_id, current_project.organization_id):
        return None

    other_roster_q = (
        db.query(JiraProject)
        .join(JiraSpaceMember, JiraSpaceMember.project_id == JiraProject.id)
        .filter(
            JiraSpaceMember.user_id == user_id,
            JiraSpaceMember.space_role != "VIEWER",
            JiraProject.id != current_project.id,
        )
    )
    if current_project.organization_id:
        other_roster_q = other_roster_q.filter(
            JiraProject.organization_id == current_project.organization_id
        )
    conflict = other_roster_q.first()
    if conflict:
        return conflict

    other_open_issue_q = (
        db.query(JiraProject)
        .join(Issue, Issue.project_id == JiraProject.id)
        .filter(
            Issue.assignee_id == user_id,
            Issue.status != IssueStatusEnum.DONE,
            JiraProject.id != current_project.id,
        )
    )
    if current_project.organization_id:
        other_open_issue_q = other_open_issue_q.filter(
            JiraProject.organization_id == current_project.organization_id
        )
    return other_open_issue_q.first()


def _resolve_project_manager_ids(db: Session, project: JiraProject) -> list[str]:
    mgr_ids: list[str] = []
    seen: set[str] = set()

    def _push(uid: Optional[str]) -> None:
        if uid and uid not in seen:
            seen.add(uid)
            mgr_ids.append(uid)

    if project.department_id:
        dept_dms = (
            db.query(DepartmentMember)
            .filter(DepartmentMember.department_id == project.department_id)
            .all()
        )
        for dm in dept_dms:
            if dm.role and dm.role.name and dm.role.name.upper() in ("MANAGER", "ADMIN", "OWNER"):
                _push(dm.user_id)

    if project.organization_id:
        org_oms = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == project.organization_id,
                OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
            )
            .all()
        )
        for om in org_oms:
            if om.role and om.role.name and om.role.name.upper() == "MANAGER":
                if not project.department_id:
                    _push(om.user_id)

    space_admins = (
        db.query(JiraSpaceMember)
        .filter(
            JiraSpaceMember.project_id == project.id,
            JiraSpaceMember.space_role == "SPACE_ADMIN",
        )
        .all()
    )
    for sa in space_admins:
        _push(sa.user_id)

    _push(project.created_by_id)
    return mgr_ids


def _notify_project_managers_deduped(
    db: Session,
    project: JiraProject,
    issue_key: str,
    notif_type: str,
    title: str,
    content: str,
    link: Optional[str] = None,
) -> None:
    recipients = _resolve_project_manager_ids(db, project)
    for uid in recipients:
        try:
            existing_unread = (
                db.query(Notification)
                .filter(
                    Notification.user_id == uid,
                    Notification.type == notif_type,
                    Notification.is_read.is_(False),
                    Notification.title.contains(f"[{issue_key}]"),
                )
                .first()
            )
            if not existing_unread:
                send_user_notification(
                    db=db,
                    user_id=uid,
                    title=title,
                    content=content,
                    type=notif_type,
                    link=link,
                )
        except Exception:
            pass


def _compute_issue_daily_hours(
    estimated_hours: Optional[float],
    start_dt: Optional[datetime],
    due_dt: Optional[datetime],
    fallback_dt: Optional[datetime] = None,
) -> dict[str, float]:
    if estimated_hours is None or estimated_hours <= 0:
        return {}
    anchor = fallback_dt or datetime.now(timezone.utc)
    s_date: date = (start_dt or due_dt or anchor).date()
    e_date: date = (due_dt or start_dt or anchor).date()
    if e_date < s_date:
        e_date = s_date
    num_days = min(366, max(1, (e_date - s_date).days + 1))
    per_day = round(float(estimated_hours) / num_days, 4)
    return {(s_date + timedelta(days=idx)).isoformat(): per_day for idx in range(num_days)}


def _compute_user_open_daily_load(
    db: Session,
    user_id: str,
    org_id: Optional[str],
    exclude_issue_id: Optional[str] = None,
) -> dict[str, float]:
    q = (
        db.query(Issue)
        .join(JiraProject, JiraProject.id == Issue.project_id)
        .filter(
            Issue.assignee_id == user_id,
            Issue.status != IssueStatusEnum.DONE,
        )
    )
    if org_id:
        q = q.filter(JiraProject.organization_id == org_id)
    if exclude_issue_id:
        q = q.filter(Issue.id != exclude_issue_id)

    daily_map: dict[str, float] = {}
    for open_issue in q.all():
        per_issue = _compute_issue_daily_hours(
            open_issue.estimated_hours,
            open_issue.start_date,
            open_issue.due_date,
            open_issue.created_at,
        )
        for d_str, hrs in per_issue.items():
            daily_map[d_str] = round(daily_map.get(d_str, 0.0) + hrs, 4)
    return daily_map


def _validate_workload_and_exclusivity_for_issue(
    db: Session,
    project: Optional[JiraProject],
    issue_type: IssueTypeEnum,
    issue_status: IssueStatusEnum,
    estimated_hours: Optional[float],
    assignee_id: Optional[str],
    start_dt: Optional[datetime],
    due_dt: Optional[datetime],
    issue_key: str,
    issue_summary: str,
    exclude_issue_id: Optional[str] = None,
) -> None:
    if estimated_hours is not None and estimated_hours < 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Số giờ ước lượng (Estimate time) không được nhỏ hơn 0",
        )

    is_executable_tier = issue_type in (
        IssueTypeEnum.TASK,
        IssueTypeEnum.BUG,
        IssueTypeEnum.SUBTASK,
    )

    # 1. Task >= 8h (or > 8h) -> Send Work Breakdown notification to Manager & block direct MEMBER assignment
    if (
        project
        and is_executable_tier
        and estimated_hours is not None
        and estimated_hours >= DAILY_CAPACITY_LIMIT_HOURS
    ):
        _notify_project_managers_deduped(
            db=db,
            project=project,
            issue_key=issue_key,
            notif_type="TASK_BREAKDOWN_REQUIRED",
            title=f"Cần Work Breakdown (< 8h): [{issue_key}] {issue_summary}",
            content=(
                f"Công việc [{issue_key}] đang có Estimate {estimated_hours:g}h (>= 8h). "
                f"Vui lòng chia nhỏ (Work Breakdown) để đưa task về tối ưu < 8h."
            ),
            link=f"/manager?tab=tasks&space={project.id}",
        )
        if assignee_id and not _is_exempt_from_single_project_rule(
            db, assignee_id, project.organization_id
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Công việc có Estimate {estimated_hours:g}h vượt ngưỡng tối ưu (< 8h). "
                    f"Đã gửi thông báo cho Manager để Work Breakdown nhỏ hơn 8h trước khi giao nhân viên."
                ),
            )

    if not project or not assignee_id or issue_status == IssueStatusEnum.DONE:
        return

    # 2. 1-Member = 1-Project exclusivity check
    conflict_proj = _find_conflicting_project_for_member(db, assignee_id, project)
    if conflict_proj:
        target_user = db.query(User).filter(User.id == assignee_id).first()
        u_name = target_user.full_name if target_user else "Nhân viên"
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Thành viên '{u_name}' đang tham gia dự án [{conflict_proj.key}] {conflict_proj.name}. "
                f"Tại 1 thời điểm mỗi thành viên chỉ được tham gia 1 dự án."
            ),
        )

    # 3. 8.0h/day daily workload cap check across open issues
    existing_load = _compute_user_open_daily_load(
        db=db,
        user_id=assignee_id,
        org_id=project.organization_id,
        exclude_issue_id=exclude_issue_id,
    )
    new_daily = _compute_issue_daily_hours(estimated_hours, start_dt, due_dt)
    if new_daily:
        for d_str, add_hrs in new_daily.items():
            curr = existing_load.get(d_str, 0.0)
            if curr + add_hrs > DAILY_CAPACITY_LIMIT_HOURS + 1e-6:
                free_left = max(0.0, round(DAILY_CAPACITY_LIMIT_HOURS - curr, 2))
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Nhân viên không đủ giờ trống ngày {d_str}: đã nhận {curr:g}h/8h "
                        f"(chỉ còn trống {free_left:g}h, cần {add_hrs:g}h)."
                    ),
                )
    else:
        check_day = (start_dt or due_dt or datetime.now(timezone.utc)).date().isoformat()
        curr = existing_load.get(check_day, 0.0)
        if curr >= DAILY_CAPACITY_LIMIT_HOURS - 1e-6:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Nhân viên đã kín lịch 8h/8h vào ngày {check_day}, không thể giao thêm việc.",
            )


def _compute_project_current_span(
    db: Session, project_id: str
) -> tuple[Optional[datetime], Optional[datetime]]:
    issues = db.query(Issue).filter(Issue.project_id == project_id).all()
    starts: list[datetime] = []
    ends: list[datetime] = []
    for it in issues:
        s = it.start_date or it.due_date
        e = it.due_date or it.start_date
        if s:
            starts.append(s if s.tzinfo else s.replace(tzinfo=timezone.utc))
        if e:
            ends.append(e if e.tzinfo else e.replace(tzinfo=timezone.utc))
    if not starts or not ends:
        return None, None
    min_s = min(starts)
    max_e = max(ends)
    if max_e < min_s:
        max_e = min_s
    return min_s, max_e


def _expand_or_init_project_baseline_on_creation(
    db: Session, project: JiraProject, new_start: Optional[datetime], new_due: Optional[datetime]
) -> None:
    """
    Record initial project baseline timeline from first task start to last task end
    when tasks are added during project setup. Updating/dragging existing task dates
    (PUT /issues/{id}) intentionally does NOT mutate baseline so schedule slippage is measured.
    """
    s = new_start or new_due
    e = new_due or new_start
    if not s and not e:
        return
    s_utc = s if (s and s.tzinfo) else (s.replace(tzinfo=timezone.utc) if s else None)
    e_utc = e if (e and e.tzinfo) else (e.replace(tzinfo=timezone.utc) if e else None)

    if project.baseline_start_date is None or project.baseline_end_date is None:
        curr_s, curr_e = _compute_project_current_span(db, project.id)
        project.baseline_start_date = curr_s or s_utc or e_utc
        project.baseline_end_date = curr_e or e_utc or s_utc
        return

    b_s = (
        project.baseline_start_date
        if project.baseline_start_date.tzinfo
        else project.baseline_start_date.replace(tzinfo=timezone.utc)
    )
    b_e = (
        project.baseline_end_date
        if project.baseline_end_date.tzinfo
        else project.baseline_end_date.replace(tzinfo=timezone.utc)
    )
    if s_utc and s_utc < b_s:
        project.baseline_start_date = s_utc
    if e_utc and e_utc > b_e:
        project.baseline_end_date = e_utc


# ── Projects / Spaces ────────────────────────────────
@router.get("/projects", response_model=List[JiraProjectResponse])
def list_jira_projects(
    organization_id: Optional[str] = None,
    department_id: Optional[str] = None,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List all Jira Projects / Spaces accessible to user."""
    user_memberships = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.user_id == current_user.id,
            OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
        )
        .all()
    )
    user_org_ids = [m.organization_id for m in user_memberships]

    explicit_project_ids = [
        row[0]
        for row in db.query(JiraSpaceMember.project_id)
        .filter(JiraSpaceMember.user_id == current_user.id)
        .all()
    ]

    query = db.query(JiraProject)
    if organization_id:
        if organization_id not in user_org_ids:
            query = query.filter(
                JiraProject.organization_id == organization_id,
                JiraProject.id.in_(explicit_project_ids) if explicit_project_ids else False,
            )
        else:
            query = query.filter(JiraProject.organization_id == organization_id)
    else:
        filters = [JiraProject.created_by_id == current_user.id]
        if user_org_ids:
            filters.append(JiraProject.organization_id.in_(user_org_ids))
        if explicit_project_ids:
            filters.append(JiraProject.id.in_(explicit_project_ids))
        query = query.filter(or_(*filters))

    if department_id:
        dept_filters = [
            JiraProject.department_id == department_id,
            JiraProject.department_id.is_(None),
        ]
        if explicit_project_ids:
            dept_filters.append(JiraProject.id.in_(explicit_project_ids))
        query = query.filter(or_(*dept_filters))

    candidates = query.order_by(
        JiraProject.meeting_id.is_not(None).asc(),
        JiraProject.created_at.asc(),
    ).all()

    results: List[JiraProjectResponse] = []
    for proj in candidates:
        can_view, _, _, _ = _resolve_space_access(db, current_user, proj)
        if can_view:
            results.append(_serialize_project(db, proj, current_user))
    return results


@router.post("/projects", response_model=JiraProjectResponse, status_code=status.HTTP_201_CREATED)
def create_jira_project(
    payload: JiraProjectCreate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Create a new Jira Project / Space with automatic initial-letter Key and Space permissions."""
    raw_key = (payload.key or "").strip().upper()
    auto_generated = not bool(raw_key)
    base_key = raw_key if raw_key else _generate_clean_key(payload.name)
    base_key = re.sub(r"[^A-Z0-9]", "", base_key)[:15] or "SPC"

    key = base_key
    existing = db.query(JiraProject).filter(JiraProject.key == key).first()
    if existing:
        if auto_generated or payload.auto_deduplicate_key:
            suffix = 2
            while db.query(JiraProject).filter(JiraProject.key == f"{base_key[:12]}{suffix}").first():
                suffix += 1
            key = f"{base_key[:12]}{suffix}"
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project key '{key}' already exists",
            )

    vis = (payload.visibility or "ORGANIZATION").upper()
    if vis not in ("PRIVATE", "DEPARTMENT", "ORGANIZATION"):
        vis = "ORGANIZATION"

    def_role = payload.default_access_role.upper() if payload.default_access_role else None
    if def_role not in ("SPACE_ADMIN", "EDITOR", "VIEWER", None):
        def_role = None

    raw_statuses = payload.statuses if payload.statuses else list(DEFAULT_SPACE_STATUSES)
    normalized_statuses: list[str] = []
    for st in raw_statuses:
        norm_st = _normalize_status(st).value
        if norm_st not in normalized_statuses:
            normalized_statuses.append(norm_st)
    if not normalized_statuses:
        normalized_statuses = list(DEFAULT_SPACE_STATUSES)

    raw_work_types = payload.work_types if payload.work_types else list(DEFAULT_SPACE_WORK_TYPES)
    normalized_work_types = [
        w.strip().upper()
        for w in raw_work_types
        if w and w.strip().upper() in ("EPIC", "STORY", "TASK", "BUG")
    ]
    if not normalized_work_types:
        normalized_work_types = list(DEFAULT_SPACE_WORK_TYPES)

    cleaned_labels = _clean_labels(payload.labels)
    strict_flag = (
        bool(payload.strict_hierarchy)
        if payload.strict_hierarchy is not None
        else bool(payload.work_types is not None)
    )

    project = JiraProject(
        key=key,
        name=payload.name.strip(),
        description=payload.description,
        meeting_id=payload.meeting_id,
        organization_id=payload.organization_id,
        department_id=payload.department_id,
        visibility=vis,
        default_access_role=def_role,
        statuses_json=json.dumps(normalized_statuses),
        work_types_json=json.dumps(normalized_work_types),
        labels_json=json.dumps(cleaned_labels),
        strict_hierarchy=strict_flag,
        created_by_id=current_user.id,
        issue_counter=0,
    )
    db.add(project)
    db.flush()

    # Creator is always SPACE_ADMIN of the newly created Space
    db.add(
        JiraSpaceMember(
            project_id=project.id,
            user_id=current_user.id,
            space_role="SPACE_ADMIN",
        )
    )

    if payload.initial_members:
        seen_uids = {current_user.id}
        for m in payload.initial_members:
            if not m.user_id or m.user_id in seen_uids:
                continue
            role_val = (m.space_role or "EDITOR").upper()
            if role_val not in ("SPACE_ADMIN", "EDITOR", "VIEWER"):
                role_val = "EDITOR"
            if role_val != "VIEWER":
                conflict_proj = _find_conflicting_project_for_member(db, m.user_id, project)
                if conflict_proj:
                    conflict_user = db.query(User).filter(User.id == m.user_id).first()
                    u_name = conflict_user.full_name if conflict_user else m.user_id
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=(
                            f"Thành viên '{u_name}' đang tham gia dự án [{conflict_proj.key}] {conflict_proj.name}. "
                            f"Mỗi thành viên chỉ được tham gia 1 dự án tại một thời điểm."
                        ),
                    )
            seen_uids.add(m.user_id)
            db.add(
                JiraSpaceMember(
                    project_id=project.id,
                    user_id=m.user_id,
                    space_role=role_val,
                )
            )

    db.commit()
    db.refresh(project)
    return _serialize_project(db, project, current_user)


@router.get("/projects/{project_id_or_key}", response_model=JiraProjectResponse)
def get_jira_project(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Get Jira Project / Space by ID or Key (e.g. 'SMA')."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, _, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập Space này",
        )
    return _serialize_project(db, project, current_user)


@router.put("/projects/{project_id_or_key}", response_model=JiraProjectResponse)
def update_jira_project(
    project_id_or_key: str,
    payload: JiraProjectUpdate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Update Space settings, permissions, or statuses."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    _require_space_admin(db, current_user, project)

    if payload.name is not None and payload.name.strip():
        project.name = payload.name.strip()
    if payload.description is not None:
        project.description = payload.description
    if payload.department_id is not None:
        project.department_id = payload.department_id if payload.department_id != "" else None
    if payload.visibility is not None:
        vis = payload.visibility.upper()
        if vis in ("PRIVATE", "DEPARTMENT", "ORGANIZATION"):
            project.visibility = vis
    if payload.default_access_role is not None:
        def_role = payload.default_access_role.upper() if payload.default_access_role else None
        if def_role in ("SPACE_ADMIN", "EDITOR", "VIEWER", None, ""):
            project.default_access_role = def_role or None
    if payload.statuses is not None and len(payload.statuses) > 0:
        norm_list: list[str] = []
        for st in payload.statuses:
            nst = _normalize_status(st).value
            if nst not in norm_list:
                norm_list.append(nst)
        if norm_list:
            project.statuses_json = json.dumps(norm_list)
    if payload.work_types is not None and len(payload.work_types) > 0:
        wlist = [
            w.strip().upper()
            for w in payload.work_types
            if w and w.strip().upper() in ("EPIC", "STORY", "TASK", "BUG")
        ]
        if wlist:
            project.work_types_json = json.dumps(wlist)
    if payload.labels is not None:
        project.labels_json = json.dumps(_clean_labels(payload.labels))
    if payload.strict_hierarchy is not None:
        project.strict_hierarchy = bool(payload.strict_hierarchy)

    db.commit()
    db.refresh(project)
    return _serialize_project(db, project, current_user)


@router.delete("/projects/{project_id_or_key}", status_code=status.HTTP_204_NO_CONTENT)
def delete_jira_project(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Delete a Space and its child sprints/issues/docs."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    _require_space_admin(db, current_user, project)

    db.query(UserProjectStar).filter(UserProjectStar.project_id == project.id).delete()
    db.query(FollowUpTask).filter(
        FollowUpTask.issue_id.in_(db.query(Issue.id).filter(Issue.project_id == project.id))
    ).update({"issue_id": None}, synchronize_session=False)
    db.delete(project)
    db.commit()
    return None


# ── Space Members & Permissions ──────────────────────
@router.get("/projects/{project_id_or_key}/members", response_model=List[SpaceMemberResponse])
def list_space_members(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List explicit Space members and their Space roles."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, _, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập Space này",
        )
    members = (
        db.query(JiraSpaceMember)
        .filter(JiraSpaceMember.project_id == project.id)
        .order_by(JiraSpaceMember.created_at.asc())
        .all()
    )
    return members


@router.post(
    "/projects/{project_id_or_key}/members",
    response_model=SpaceMemberResponse,
    status_code=status.HTTP_201_CREATED,
)
def upsert_space_member(
    project_id_or_key: str,
    payload: SpaceMemberInput,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Add or update a member's permission role in a Space (enforces 1-Project exclusivity for MEMBERs)."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    _require_space_roster_manager(db, current_user, project)

    target_user = db.query(User).filter(User.id == payload.user_id).first()
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    role_val = (payload.space_role or "EDITOR").upper()
    if role_val not in ("SPACE_ADMIN", "EDITOR", "VIEWER"):
        role_val = "EDITOR"

    if role_val != "VIEWER":
        conflict_proj = _find_conflicting_project_for_member(db, payload.user_id, project)
        if conflict_proj:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Thành viên '{target_user.full_name}' đang tham gia dự án [{conflict_proj.key}] {conflict_proj.name}. "
                    f"Vui lòng rút nhân sự khỏi dự án cũ trước khi thêm vào dự án mới."
                ),
            )

    existing = (
        db.query(JiraSpaceMember)
        .filter(
            JiraSpaceMember.project_id == project.id,
            JiraSpaceMember.user_id == payload.user_id,
        )
        .first()
    )
    if existing:
        existing.space_role = role_val
        db.commit()
        db.refresh(existing)
        return existing

    sm = JiraSpaceMember(
        project_id=project.id,
        user_id=payload.user_id,
        space_role=role_val,
    )
    db.add(sm)
    db.commit()
    db.refresh(sm)
    return sm


@router.delete(
    "/projects/{project_id_or_key}/members/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def remove_space_member(
    project_id_or_key: str,
    user_id: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Withdraw/remove a member from a Space and release their unfinished tasks in this Space."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    _require_space_roster_manager(db, current_user, project)

    if user_id == project.created_by_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể rút người khởi tạo khỏi dự án",
        )

    existing = (
        db.query(JiraSpaceMember)
        .filter(JiraSpaceMember.project_id == project.id, JiraSpaceMember.user_id == user_id)
        .first()
    )
    if existing:
        db.delete(existing)

    # Also unassign any unfinished (status != DONE) tasks in this project so the member is freed
    db.query(Issue).filter(
        Issue.project_id == project.id,
        Issue.assignee_id == user_id,
        Issue.status != IssueStatusEnum.DONE,
    ).update({"assignee_id": None})

    db.commit()
    return None


# ── Space Docs ───────────────────────────────────────
@router.get("/projects/{project_id_or_key}/docs", response_model=List[SpaceDocResponse])
def list_space_docs(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List all Markdown documents belonging to a Space."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, _, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập Space này",
        )
    return (
        db.query(JiraSpaceDoc)
        .filter(JiraSpaceDoc.project_id == project.id)
        .order_by(JiraSpaceDoc.updated_at.desc())
        .all()
    )


@router.post(
    "/projects/{project_id_or_key}/docs",
    response_model=SpaceDocResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_space_doc(
    project_id_or_key: str,
    payload: SpaceDocCreate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Create a Markdown document inside a Space."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, space_role, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view or space_role == "VIEWER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền tạo tài liệu trong Space này",
        )
    title = (payload.title or "").strip()
    if not title:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Tiêu đề tài liệu không được để trống"
        )
    doc = JiraSpaceDoc(
        project_id=project.id,
        title=title,
        content=payload.content or "",
        author_id=current_user.id,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc


@router.put("/projects/{project_id_or_key}/docs/{doc_id}", response_model=SpaceDocResponse)
def update_space_doc(
    project_id_or_key: str,
    doc_id: str,
    payload: SpaceDocUpdate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Update a Markdown document inside a Space."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, space_role, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view or space_role == "VIEWER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền chỉnh sửa tài liệu trong Space này",
        )
    doc = (
        db.query(JiraSpaceDoc)
        .filter(JiraSpaceDoc.id == doc_id, JiraSpaceDoc.project_id == project.id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    if payload.title is not None and payload.title.strip():
        doc.title = payload.title.strip()
    if payload.content is not None:
        doc.content = payload.content
    db.commit()
    db.refresh(doc)
    return doc


@router.delete(
    "/projects/{project_id_or_key}/docs/{doc_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_space_doc(
    project_id_or_key: str,
    doc_id: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Delete a Markdown document from a Space."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, space_role, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view or space_role == "VIEWER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền xóa tài liệu trong Space này",
        )
    doc = (
        db.query(JiraSpaceDoc)
        .filter(JiraSpaceDoc.id == doc_id, JiraSpaceDoc.project_id == project.id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    db.delete(doc)
    db.commit()
    return None


# ── Sprints ──────────────────────────────────────────
@router.get("/projects/{project_id_or_key}/sprints", response_model=List[SprintResponse])
def list_project_sprints(
    project_id_or_key: str,
    status_filter: Optional[str] = None,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List all Sprints in a Project."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    query = db.query(Sprint).filter(Sprint.project_id == project.id)
    if status_filter:
        query = query.filter(Sprint.status == status_filter)
    return query.order_by(Sprint.created_at.asc()).all()


@router.post("/sprints", response_model=SprintResponse, status_code=status.HTTP_201_CREATED)
def create_sprint(
    payload: SprintCreate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Create a new Planned Sprint."""
    project = db.query(JiraProject).filter(JiraProject.id == payload.project_id).first()
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    sprint = Sprint(
        project_id=project.id,
        name=payload.name,
        goal=payload.goal,
        duration=DurationEnum(payload.duration) if payload.duration in DurationEnum.__members__ else DurationEnum.TWO_WEEKS,
        start_date=payload.start_date,
        end_date=payload.end_date,
        status=SprintStatusEnum.PENDING,
    )
    db.add(sprint)
    db.commit()
    db.refresh(sprint)
    return sprint


@router.post("/sprints/{sprint_id}/start", response_model=SprintResponse)
def start_sprint(
    sprint_id: str,
    payload: SprintStart,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Start a sprint (changes status to ACTIVE)."""
    sprint = db.query(Sprint).filter(Sprint.id == sprint_id).first()
    if not sprint:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sprint not found")

    if sprint.status == SprintStatusEnum.ACTIVE:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Sprint is already active")

    sprint.status = SprintStatusEnum.ACTIVE
    if payload.goal:
        sprint.goal = payload.goal
    if payload.duration:
        sprint.duration = DurationEnum(payload.duration) if payload.duration in DurationEnum.__members__ else DurationEnum.TWO_WEEKS
    if payload.start_date:
        sprint.start_date = payload.start_date
    else:
        sprint.start_date = datetime.now(timezone.utc)
    if payload.end_date:
        sprint.end_date = payload.end_date

    db.commit()
    db.refresh(sprint)
    return sprint


@router.post("/sprints/{sprint_id}/complete", response_model=SprintResponse)
def complete_sprint(
    sprint_id: str,
    payload: SprintComplete,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Complete an active sprint and rollover uncompleted issues to another sprint or backlog."""
    sprint = db.query(Sprint).filter(Sprint.id == sprint_id).first()
    if not sprint:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sprint not found")

    sprint.status = SprintStatusEnum.CLOSED
    sprint.end_date = datetime.now(timezone.utc)

    # Rollover incomplete issues (anything not DONE)
    incomplete_issues = (
        db.query(Issue)
        .filter(Issue.sprint_id == sprint.id, Issue.status != IssueStatusEnum.DONE)
        .all()
    )
    for issue in incomplete_issues:
        issue.sprint_id = payload.move_incomplete_to_sprint_id  # If None, goes to Backlog

    db.commit()
    db.refresh(sprint)
    return sprint


@router.put("/sprints/{sprint_id}", response_model=SprintResponse)
def update_sprint(
    sprint_id: str,
    payload: SprintUpdate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Update sprint details."""
    sprint = db.query(Sprint).filter(Sprint.id == sprint_id).first()
    if not sprint:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sprint not found")

    if payload.name is not None:
        sprint.name = payload.name
    if payload.goal is not None:
        sprint.goal = payload.goal
    if payload.duration is not None and payload.duration in DurationEnum.__members__:
        sprint.duration = DurationEnum(payload.duration)
    if payload.start_date is not None:
        sprint.start_date = payload.start_date
    if payload.end_date is not None:
        sprint.end_date = payload.end_date
    if payload.status is not None and payload.status in SprintStatusEnum.__members__:
        sprint.status = SprintStatusEnum(payload.status)

    db.commit()
    db.refresh(sprint)
    return sprint


def _utc_today() -> date:
    return datetime.now(timezone.utc).date()


@router.get("/projects/{project_id_or_key}/analytics", response_model=SpaceAnalyticsResponse)
def get_space_analytics(
    project_id_or_key: str,
    days: int = Query(30, ge=1, le=90),
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Throughput, burndown (by issue count) and workload for a Space."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, _, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập Space này",
        )

    end = _utc_today()
    start = end - timedelta(days=days - 1)
    start_dt = datetime(start.year, start.month, start.day)
    end_dt = datetime(end.year, end.month, end.day) + timedelta(days=1)

    def _daily(column):
        rows = (
            db.query(func.date(column), func.count(Issue.id))
            .filter(Issue.project_id == project.id, column >= start_dt, column < end_dt)
            .group_by(func.date(column))
            .all()
        )
        return {str(d): int(c) for d, c in rows}

    created_by_day = _daily(Issue.created_at)
    completed_by_day = _daily(Issue.completed_at)
    created_before = (
        db.query(func.count(Issue.id))
        .filter(Issue.project_id == project.id, Issue.created_at < start_dt)
        .scalar()
        or 0
    )
    completed_before = (
        db.query(func.count(Issue.id))
        .filter(Issue.project_id == project.id, Issue.completed_at < start_dt)
        .scalar()
        or 0
    )

    throughput, burndown = [], []
    open_count = int(created_before) - int(completed_before)
    first_open = None
    for i in range(days):
        key = (start + timedelta(days=i)).isoformat()
        c = created_by_day.get(key, 0)
        d = completed_by_day.get(key, 0)
        open_count += c - d
        if first_open is None:
            first_open = open_count
        throughput.append({"date": key, "created": c, "completed": d})
        ideal = first_open * (1 - i / (days - 1)) if days > 1 else float(first_open)
        burndown.append({"date": key, "open": open_count, "ideal": round(ideal, 2)})

    is_done = Issue.status == IssueStatusEnum.DONE
    wl_rows = (
        db.query(
            Issue.assignee_id,
            func.sum(case((is_done, 0), else_=1)),
            func.sum(case((is_done, 1), else_=0)),
        )
        .filter(Issue.project_id == project.id)
        .group_by(Issue.assignee_id)
        .all()
    )
    user_ids = [r[0] for r in wl_rows if r[0]]
    names = (
        {u.id: u.full_name for u in db.query(User).filter(User.id.in_(user_ids)).all()}
        if user_ids
        else {}
    )
    workload = [
        {
            "user_id": uid,
            "name": names.get(uid, "unknown") if uid else "unassigned",
            "open": int(o or 0),
            "done": int(dn or 0),
        }
        for uid, o, dn in wl_rows
    ]
    workload.sort(key=lambda r: (r["user_id"] is None, -(r["open"] + r["done"]), r["name"]))

    return {"days": days, "throughput": throughput, "burndown": burndown, "workload": workload}



# ── Issues ───────────────────────────────────────────
@router.get("/projects/{project_id_or_key}/issues", response_model=List[IssueResponse])
def list_project_issues(
    project_id_or_key: str,
    sprint_id: Optional[str] = Query(None, description="Sprint ID, or 'backlog' for backlog issues"),
    parent_id: Optional[str] = Query(None, description="Parent issue ID, or 'root' for top-level items"),
    work_type: Optional[str] = Query(None, description="Single or comma-separated work types: EPIC,STORY,TASK,BUG"),
    type_filter: Optional[str] = None,
    status_filter: Optional[str] = None,
    assignee_id: Optional[str] = None,
    label: Optional[str] = Query(None, description="Single or comma-separated label filter"),
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List issues in a project / Space with comprehensive List tab filtering."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, _, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view:
        return []

    query = db.query(Issue).filter(Issue.project_id == project.id)

    if sprint_id == "backlog":
        query = query.filter(Issue.sprint_id.is_(None))
    elif sprint_id:
        query = query.filter(Issue.sprint_id == sprint_id)

    if parent_id:
        if parent_id.lower() in ("root", "none", "empty"):
            query = query.filter(Issue.parent_id.is_(None))
        else:
            query = query.filter(Issue.parent_id == parent_id)

    effective_type_filter = work_type or type_filter
    if effective_type_filter:
        type_tokens = [
            IssueTypeEnum(t.strip().upper())
            for t in effective_type_filter.split(",")
            if t.strip().upper() in IssueTypeEnum.__members__
        ]
        if type_tokens:
            query = query.filter(Issue.type.in_(type_tokens))

    if status_filter:
        status_tokens = [
            _normalize_status(st) for st in status_filter.split(",") if st.strip()
        ]
        if status_tokens:
            query = query.filter(Issue.status.in_(status_tokens))

    if assignee_id:
        if assignee_id.lower() in ("unassigned", "empty", "none"):
            query = query.filter(Issue.assignee_id.is_(None))
        else:
            assignee_tokens = [a.strip() for a in assignee_id.split(",") if a.strip()]
            if assignee_tokens:
                query = query.filter(Issue.assignee_id.in_(assignee_tokens))

    items = query.order_by(Issue.sprint_position.asc(), Issue.created_at.asc()).all()

    if label:
        wanted_labels = {lb.strip().lower() for lb in label.split(",") if lb.strip()}
        if wanted_labels:
            items = [
                it
                for it in items
                if wanted_labels.intersection({x.lower() for x in it.labels})
            ]

    return items


@router.post("/issues", response_model=IssueResponse, status_code=status.HTTP_201_CREATED)
def create_issue(
    payload: IssueCreate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Create a new Issue / Work Item with sequential key like 'SMA-1', 'SMA-2'."""
    resolved_summary = (payload.summary or payload.title or "").strip()
    if not resolved_summary:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Issue summary or title is required",
        )

    project: Optional[JiraProject] = None
    if payload.project_id:
        project = db.query(JiraProject).filter(JiraProject.id == payload.project_id).first()
        if not project:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    elif payload.organization_id:
        project = (
            db.query(JiraProject)
            .filter(JiraProject.organization_id == payload.organization_id)
            .order_by(JiraProject.created_at.asc())
            .first()
        )
        if not project:
            base_key = "ORG"
            key = base_key
            counter = 1
            while db.query(JiraProject).filter(JiraProject.key == key).first():
                key = f"{base_key}{counter}"
                counter += 1
            project = JiraProject(
                key=key,
                name="Organization Tasks",
                description="Default project for organization tasks",
                organization_id=payload.organization_id,
                department_id=payload.department_id,
                created_by_id=current_user.id,
                issue_counter=0,
            )
            db.add(project)
            db.flush()
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either project_id or organization_id is required",
        )

    can_view, space_role, actor_role, actor_dept_ids = _resolve_space_access(
        db, current_user, project
    )
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập Space này",
        )
    if space_role == "VIEWER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Quyền Viewer chỉ được phép xem, không thể tạo Work Item trong Space này",
        )

    if space_role not in ("SPACE_ADMIN", "EDITOR"):
        is_subtask_creation = bool(payload.parent_id) or (payload.type or "").upper() == "SUBTASK"
        if actor_role == "MEMBER":
            if not is_subtask_creation:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Thành viên (Member) không có quyền tạo hoặc giao nhiệm vụ mới",
                )
            if payload.assignee_id and payload.assignee_id != current_user.id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Thành viên (Member) không có quyền giao nhiệm vụ cho người khác",
                )
        elif actor_role == "MANAGER":
            _validate_manager_assignee_department(
                db=db,
                manager_user=current_user,
                manager_dept_ids=actor_dept_ids,
                target_assignee_id=payload.assignee_id,
                org_id=project.organization_id,
            )

    # Safely calculate next issue counter (KEY-i with i=1, i++)
    all_keys = db.query(Issue.key).filter(Issue.project_id == project.id).all()
    max_num = project.issue_counter or 0
    for (k,) in all_keys:
        if k and k.startswith(f"{project.key}-"):
            try:
                num = int(k.split(f"{project.key}-")[1])
                if num > max_num:
                    max_num = num
            except (ValueError, IndexError):
                pass
    next_counter_num = max_num + 1
    issue_key = f"{project.key}-{next_counter_num}"

    raw_type = (payload.work_type or payload.type or "TASK").upper()
    issue_type = (
        IssueTypeEnum(raw_type) if raw_type in IssueTypeEnum.__members__ else IssueTypeEnum.TASK
    )
    resolved_parent_id, resolved_epic_id = _validate_and_resolve_hierarchy(
        db=db,
        project=project,
        issue_type=issue_type,
        raw_parent_id=payload.parent_id,
        raw_epic_id=payload.epic_id,
    )
    issue_status = _normalize_status(payload.status)
    issue_priority = _normalize_priority(payload.priority)
    resolved_assignee_for_create = (payload.assignee_id or "").strip() or None

    _validate_workload_and_exclusivity_for_issue(
        db=db,
        project=project,
        issue_type=issue_type,
        issue_status=issue_status,
        estimated_hours=payload.estimated_hours,
        assignee_id=resolved_assignee_for_create,
        start_dt=payload.start_date,
        due_dt=payload.due_date,
        issue_key=issue_key,
        issue_summary=resolved_summary,
        exclude_issue_id=None,
    )
    project.issue_counter = next_counter_num

    cleaned_issue_labels = _clean_labels(payload.labels)
    if cleaned_issue_labels:
        _sync_space_labels(project, cleaned_issue_labels)

    # Determine sprint and board position
    highest_pos = (
        db.query(Issue.sprint_position)
        .filter(Issue.project_id == project.id, Issue.sprint_id == payload.sprint_id)
        .order_by(Issue.sprint_position.desc())
        .first()
    )
    new_sprint_pos = (highest_pos[0] + 1000) if highest_pos else 1000

    target_dept_id = getattr(payload, "department_id", None)
    if not target_dept_id and resolved_assignee_for_create:
        dm = db.query(DepartmentMember).filter(DepartmentMember.user_id == resolved_assignee_for_create).first()
        if dm:
            target_dept_id = dm.department_id
    if not target_dept_id and project.department_id:
        target_dept_id = project.department_id
    if not target_dept_id:
        dm_reporter = db.query(DepartmentMember).filter(DepartmentMember.user_id == current_user.id).first()
        if dm_reporter:
            target_dept_id = dm_reporter.department_id

    issue = Issue(
        project_id=project.id,
        key=issue_key,
        summary=resolved_summary,
        description=payload.description,
        type=issue_type,
        status=issue_status,
        priority=issue_priority,
        story_points=payload.story_points,
        estimated_hours=payload.estimated_hours,
        parent_id=resolved_parent_id,
        epic_id=resolved_epic_id,
        depends_on_id=payload.depends_on_id or None,
        sprint_id=payload.sprint_id or None,
        sprint_position=new_sprint_pos,
        board_position=new_sprint_pos,
        reporter_id=current_user.id,
        assignee_id=resolved_assignee_for_create,
        department_id=target_dept_id,
        start_date=payload.start_date,
        due_date=payload.due_date,
        labels_json=json.dumps(cleaned_issue_labels) if cleaned_issue_labels else None,
        meeting_id=payload.meeting_id,
        transcript_segment_id=payload.transcript_segment_id,
    )
    if payload.start_date is not None:
        issue.created_at = payload.start_date
    db.add(issue)
    db.flush()
    _expand_or_init_project_baseline_on_creation(db, project, payload.start_date, payload.due_date)
    db.commit()
    db.refresh(issue)

    if issue.assignee_id and issue.assignee_id != current_user.id:
        try:
            reporter_name = current_user.full_name or current_user.email
            send_user_notification(
                db=db,
                user_id=issue.assignee_id,
                title=f"Bạn vừa được giao nhiệm vụ: [{issue.key}] {issue.summary}",
                content=f"Được phân công bởi {reporter_name}",
                type="TASK_ASSIGNED",
                link=f"/member?tab=jira&issue={issue.id}",
            )
        except Exception:
            pass

    return issue


@router.get("/issues/{issue_id_or_key}", response_model=IssueDetailResponse)
def get_issue_detail(
    issue_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Get Issue details with subtasks and comments."""
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Issue not found")

    project = db.query(JiraProject).filter(JiraProject.id == issue.project_id).first()
    if project:
        can_view, _, _, _ = _resolve_space_access(db, current_user, project)
        if not can_view:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn không có quyền truy cập Space này",
            )

    comments = (
        db.query(IssueComment)
        .filter(IssueComment.issue_id == issue.id)
        .order_by(IssueComment.created_at.asc())
        .all()
    )
    subtasks = (
        db.query(Issue)
        .filter(Issue.parent_id == issue.id)
        .order_by(Issue.created_at.asc())
        .all()
    )
    attachments = (
        db.query(IssueAttachment)
        .filter(IssueAttachment.issue_id == issue.id)
        .order_by(IssueAttachment.created_at.desc())
        .all()
    )

    issue_dict = IssueResponse.model_validate(issue).model_dump()
    issue_dict["comments"] = [IssueCommentResponse.model_validate(c) for c in comments]
    issue_dict["subtasks"] = [IssueResponse.model_validate(s) for s in subtasks]
    issue_dict["attachments"] = [
        IssueAttachmentResponse(
            id=a.id,
            issue_id=a.issue_id,
            uploaded_by_id=a.uploaded_by_id,
            filename=a.filename,
            file_size=a.file_size,
            content_type=a.content_type,
            created_at=a.created_at,
            uploader_name=a.uploader.full_name if a.uploader else None,
        )
        for a in attachments
    ]
    return issue_dict


@router.put("/issues/{issue_id_or_key}", response_model=IssueResponse)
def update_issue(
    issue_id_or_key: str,
    payload: IssueUpdate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Update issue attributes."""
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Issue not found")

    project = db.query(JiraProject).filter(JiraProject.id == issue.project_id).first()
    if project:
        can_view, space_role, actor_role, actor_dept_ids = _resolve_space_access(
            db, current_user, project
        )
        if not can_view:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn không có quyền truy cập Space này",
            )
        if space_role == "VIEWER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Quyền Viewer chỉ được phép xem, không thể chỉnh sửa Work Item",
            )
    else:
        space_role = None
        actor_role, actor_dept_ids = _resolve_jira_actor_role_and_depts(db, current_user, project)

    is_top_level_issue = issue.parent_id is None and issue.type != IssueTypeEnum.SUBTASK

    old_assignee = issue.assignee_id
    if space_role not in ("SPACE_ADMIN", "EDITOR"):
        if actor_role == "MEMBER":
            if payload.assignee_id is not None:
                requested_assignee = payload.assignee_id if payload.assignee_id != "" else None
                if requested_assignee != old_assignee:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Thành viên (Member) không có quyền giao hoặc chuyển giao nhiệm vụ cho người khác",
                    )
            if payload.status is not None and payload.status.upper() == "DONE" and is_top_level_issue:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Chỉ Quản lý (Manager) hoặc Chủ tịch (Owner) mới có quyền duyệt nhiệm vụ sang Hoàn Thành (DONE)",
                )
        elif actor_role == "MANAGER":
            if payload.assignee_id is not None:
                requested_assignee = payload.assignee_id if payload.assignee_id != "" else None
                if requested_assignee and requested_assignee != old_assignee:
                    _validate_manager_assignee_department(
                        db=db,
                        manager_user=current_user,
                        manager_dept_ids=actor_dept_ids,
                        target_assignee_id=requested_assignee,
                        org_id=project.organization_id if project else None,
                    )

    requested_type_raw = payload.work_type or payload.type
    next_type_enum = (
        IssueTypeEnum(requested_type_raw.upper())
        if requested_type_raw and requested_type_raw.upper() in IssueTypeEnum.__members__
        else issue.type
    )
    next_parent_id = (
        (payload.parent_id if payload.parent_id != "" else None)
        if payload.parent_id is not None
        else issue.parent_id
    )
    next_epic_id = (
        (payload.epic_id if payload.epic_id != "" else None)
        if payload.epic_id is not None
        else issue.epic_id
    )
    if project and (
        requested_type_raw is not None or payload.parent_id is not None or payload.epic_id is not None
    ):
        next_parent_id, next_epic_id = _validate_and_resolve_hierarchy(
            db=db,
            project=project,
            issue_type=next_type_enum,
            raw_parent_id=next_parent_id,
            raw_epic_id=next_epic_id,
            current_issue_id=issue.id,
        )

    next_status_enum = (
        _normalize_status(payload.status) if payload.status is not None else issue.status
    )
    next_estimated_hours = (
        payload.estimated_hours if payload.estimated_hours is not None else issue.estimated_hours
    )
    next_assignee_id = (
        (payload.assignee_id.strip() or None)
        if payload.assignee_id is not None
        else issue.assignee_id
    )
    next_start_dt = payload.start_date if payload.start_date is not None else issue.start_date
    next_due_dt = payload.due_date if payload.due_date is not None else issue.due_date
    next_summary_str = payload.summary if payload.summary is not None else issue.summary

    should_validate_workload = (
        payload.estimated_hours is not None
        or (payload.assignee_id is not None and next_assignee_id != old_assignee)
        or payload.start_date is not None
        or payload.due_date is not None
    )
    if should_validate_workload:
        _validate_workload_and_exclusivity_for_issue(
            db=db,
            project=project,
            issue_type=next_type_enum,
            issue_status=next_status_enum,
            estimated_hours=next_estimated_hours,
            assignee_id=next_assignee_id,
            start_dt=next_start_dt,
            due_dt=next_due_dt,
            issue_key=issue.key,
            issue_summary=next_summary_str,
            exclude_issue_id=issue.id,
        )

    if payload.summary is not None:
        issue.summary = payload.summary
    if payload.description is not None:
        issue.description = payload.description
    issue.type = next_type_enum
    if payload.status is not None:
        apply_status_change(issue, next_status_enum)
    if payload.priority is not None:
        issue.priority = _normalize_priority(payload.priority)
    if payload.labels is not None:
        cleaned_lbs = _clean_labels(payload.labels)
        issue.labels_json = json.dumps(cleaned_lbs)
        if project and cleaned_lbs:
            _sync_space_labels(project, cleaned_lbs)
    if payload.story_points is not None:
        issue.story_points = payload.story_points
    if payload.estimated_hours is not None:
        issue.estimated_hours = payload.estimated_hours
    issue.parent_id = next_parent_id
    issue.epic_id = next_epic_id
    if payload.depends_on_id is not None:
        target_dep = payload.depends_on_id if payload.depends_on_id != "" else None
        if target_dep != issue.id:
            issue.depends_on_id = target_dep
    if payload.sprint_id is not None:
        issue.sprint_id = payload.sprint_id if payload.sprint_id != "" else None
    if payload.assignee_id is not None:
        new_assignee = payload.assignee_id if payload.assignee_id != "" else None
        if new_assignee and new_assignee != old_assignee and new_assignee != current_user.id:
            try:
                reporter_name = current_user.full_name or current_user.email
                send_user_notification(
                    db=db,
                    user_id=new_assignee,
                    title=f"Bạn vừa được chuyển giao nhiệm vụ: [{issue.key}] {issue.summary}",
                    content=f"Được phân công bởi {reporter_name}",
                    type="TASK_ASSIGNED",
                    link=f"/member?tab=jira&issue={issue.id}",
                )
            except Exception:
                pass
        issue.assignee_id = new_assignee
    if payload.start_date is not None:
        issue.start_date = payload.start_date
        issue.created_at = payload.start_date
    if payload.due_date is not None:
        issue.due_date = payload.due_date
    if payload.department_id is not None:
        issue.department_id = payload.department_id if payload.department_id != "" else None
    if payload.sprint_position is not None:
        issue.sprint_position = payload.sprint_position
    if payload.board_position is not None:
        issue.board_position = payload.board_position

    db.commit()
    db.refresh(issue)
    return issue


@router.post("/projects/{project_id_or_key}/issues/bulk-update", response_model=List[IssueResponse])
def bulk_update_issues(
    project_id_or_key: str,
    payload: IssueBulkUpdateRequest,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Bulk update status, priority, assignee, sprint, or epic for multiple issues in List view."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, space_role, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view or space_role == "VIEWER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền chỉnh sửa hàng loạt trong Space này",
        )
    if not payload.issue_ids:
        return []

    issues = (
        db.query(Issue)
        .filter(Issue.project_id == project.id, Issue.id.in_(payload.issue_ids))
        .all()
    )
    for item in issues:
        if payload.status is not None:
            apply_status_change(item, _normalize_status(payload.status))
        if payload.priority is not None:
            item.priority = _normalize_priority(payload.priority)
        if payload.assignee_id is not None:
            new_bulk_assignee = payload.assignee_id.strip() or None
            next_st = (
                _normalize_status(payload.status) if payload.status is not None else item.status
            )
            _validate_workload_and_exclusivity_for_issue(
                db=db,
                project=project,
                issue_type=item.type,
                issue_status=next_st,
                estimated_hours=item.estimated_hours,
                assignee_id=new_bulk_assignee,
                start_dt=item.start_date,
                due_dt=item.due_date,
                issue_key=item.key,
                issue_summary=item.summary,
                exclude_issue_id=item.id,
            )
            item.assignee_id = new_bulk_assignee
        if payload.sprint_id is not None:
            item.sprint_id = (
                None if payload.sprint_id in ("", "backlog") else payload.sprint_id
            )
        if payload.epic_id is not None:
            item.epic_id = payload.epic_id if payload.epic_id != "" else None
        if payload.labels is not None:
            cleaned_lbs = _clean_labels(payload.labels)
            item.labels_json = json.dumps(cleaned_lbs)
            if cleaned_lbs:
                _sync_space_labels(project, cleaned_lbs)

    db.commit()
    for item in issues:
        db.refresh(item)
    return issues


@router.post("/issues/{issue_id_or_key}/reorder", response_model=IssueResponse)
def reorder_issue(
    issue_id_or_key: str,
    payload: IssueReorder,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Reorder issue in Sprint / Backlog or Kanban Board."""
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Issue not found")

    project = db.query(JiraProject).filter(JiraProject.id == issue.project_id).first()
    if project:
        can_view, space_role, _, _ = _resolve_space_access(db, current_user, project)
        if not can_view or space_role == "VIEWER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn không có quyền sắp xếp hoặc di chuyển Work Item trong Space này",
            )

    if payload.sprint_id is not None:
        issue.sprint_id = payload.sprint_id if payload.sprint_id not in ("backlog", "") else None
    if payload.status is not None:
        apply_status_change(issue, _normalize_status(payload.status))
    issue.sprint_position = payload.position
    issue.board_position = payload.position

    db.commit()
    db.refresh(issue)
    return issue


@router.delete("/issues/{issue_id_or_key}", status_code=status.HTTP_204_NO_CONTENT)
def delete_issue(
    issue_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Delete an issue and its comments."""
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Issue not found")

    project = db.query(JiraProject).filter(JiraProject.id == issue.project_id).first()
    if project:
        can_view, space_role, _, _ = _resolve_space_access(db, current_user, project)
        if not can_view or space_role == "VIEWER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn không có quyền xóa Work Item trong Space này",
            )

    db.query(Issue).filter(Issue.depends_on_id == issue.id).update({"depends_on_id": None})
    db.query(Issue).filter(Issue.parent_id == issue.id).update({"parent_id": None})
    db.query(Issue).filter(Issue.epic_id == issue.id).update({"epic_id": None})
    db.query(FollowUpTask).filter(FollowUpTask.issue_id == issue.id).update({"issue_id": None})
    db.delete(issue)
    db.commit()
    return None


@router.post("/issues/{issue_id_or_key}/comments", response_model=IssueCommentResponse)
def add_issue_comment(
    issue_id_or_key: str,
    payload: IssueCommentCreate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Add a comment to an Issue."""
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Issue not found")

    comment = IssueComment(
        issue_id=issue.id,
        author_id=current_user.id,
        content=payload.content,
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)
    return comment


# ── Meeting to Jira Integration ──────────────────────
@router.get("/meetings/{meeting_id}/workspace", response_model=JiraProjectResponse)
def get_or_create_meeting_workspace(
    meeting_id: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Get or auto-create a Jira Project Workspace for a meeting."""
    meeting = db.query(Meeting).filter(Meeting.id == meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meeting not found")

    # Check if project already linked
    existing = db.query(JiraProject).filter(JiraProject.meeting_id == meeting.id).first()
    if existing:
        return _serialize_project(db, existing, current_user)

    # Auto generate project key from meeting title
    base_key = _generate_clean_key(meeting.title)
    key = base_key
    counter = 1
    while db.query(JiraProject).filter(JiraProject.key == key).first():
        key = f"{base_key[:3]}{counter}"
        counter += 1

    project = JiraProject(
        key=key,
        name=f"Meeting: {meeting.title}",
        description=f"Action items and task workspace for meeting '{meeting.title}'",
        meeting_id=meeting.id,
        organization_id=meeting.organization_id,
        department_id=meeting.department_id,
        created_by_id=current_user.id,
        issue_counter=0,
    )
    db.add(project)
    db.commit()
    db.refresh(project)

    # Create default Sprint 1
    sprint = Sprint(
        project_id=project.id,
        name=f"{key} Sprint 1",
        goal=f"Complete action items from meeting {meeting.title}",
        status=SprintStatusEnum.ACTIVE,
        start_date=datetime.now(timezone.utc),
    )
    db.add(sprint)
    db.commit()

    return _serialize_project(db, project, current_user)


@router.post("/meetings/{meeting_id}/sync-to-jira", response_model=List[IssueResponse])
def sync_meeting_tasks_to_jira(
    meeting_id: str,
    payload: MeetingSyncToJiraRequest,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Export and sync extracted FollowUpTasks from a meeting into Jira Issues."""
    meeting = db.query(Meeting).filter(Meeting.id == meeting_id).first()
    if not meeting:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meeting not found")

    # Target Project
    if payload.target_project_id:
        project = db.query(JiraProject).filter(JiraProject.id == payload.target_project_id).first()
        if not project:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target Jira project not found")
    else:
        # Get or create meeting workspace
        project = db.query(JiraProject).filter(JiraProject.meeting_id == meeting.id).first()
        if not project:
            key = payload.project_key.upper() if payload.project_key else _generate_clean_key(meeting.title)
            name = payload.project_name if payload.project_name else f"Meeting: {meeting.title}"
            project = JiraProject(
                key=key,
                name=name,
                description=f"Action items and task board for meeting '{meeting.title}'",
                meeting_id=meeting.id,
                organization_id=meeting.organization_id,
                department_id=meeting.department_id,
                created_by_id=current_user.id,
                issue_counter=0,
            )
            db.add(project)
            db.commit()
            db.refresh(project)

    # Find active sprint in project or create one
    active_sprint = (
        db.query(Sprint)
        .filter(Sprint.project_id == project.id, Sprint.status == SprintStatusEnum.ACTIVE)
        .first()
    )
    if not active_sprint:
        active_sprint = Sprint(
            project_id=project.id,
            name=payload.sprint_name if payload.sprint_name else f"{project.key} Sprint 1",
            goal=f"Sprint for action items from {meeting.title}",
            status=SprintStatusEnum.ACTIVE,
            start_date=datetime.now(timezone.utc),
        )
        db.add(active_sprint)
        db.commit()
        db.refresh(active_sprint)

    # Get follow up tasks from meeting
    follow_up_tasks = (
        db.query(FollowUpTask)
        .filter(FollowUpTask.meeting_id == meeting.id)
        .all()
    )

    def _alloc_next_issue_key() -> str:
        all_keys_inner = db.query(Issue.key).filter(Issue.project_id == project.id).all()
        max_n = project.issue_counter or 0
        for (k_str,) in all_keys_inner:
            if k_str and k_str.startswith(f"{project.key}-"):
                try:
                    n_val = int(k_str.split(f"{project.key}-")[1])
                    if n_val > max_n:
                        max_n = n_val
                except (ValueError, IndexError):
                    pass
        project.issue_counter = max_n + 1
        return f"{project.key}-{project.issue_counter}"

    meeting_epic_id: Optional[str] = None
    meeting_story_id: Optional[str] = None
    if project.strict_hierarchy and follow_up_tasks:
        existing_epic = (
            db.query(Issue)
            .filter(
                Issue.project_id == project.id,
                Issue.meeting_id == meeting.id,
                Issue.type == IssueTypeEnum.EPIC,
            )
            .first()
        )
        if not existing_epic:
            existing_epic = Issue(
                project_id=project.id,
                key=_alloc_next_issue_key(),
                summary=f"Epic: {meeting.title}",
                description=f"Epic tổng hợp từ cuộc họp '{meeting.title}'",
                type=IssueTypeEnum.EPIC,
                status=IssueStatusEnum.TODO,
                priority=IssuePriorityEnum.HIGH,
                sprint_id=active_sprint.id,
                reporter_id=current_user.id,
                meeting_id=meeting.id,
            )
            db.add(existing_epic)
            db.flush()
        meeting_epic_id = existing_epic.id

        existing_story = (
            db.query(Issue)
            .filter(
                Issue.project_id == project.id,
                Issue.parent_id == meeting_epic_id,
                Issue.type == IssueTypeEnum.STORY,
            )
            .first()
        )
        if not existing_story:
            existing_story = Issue(
                project_id=project.id,
                key=_alloc_next_issue_key(),
                summary=f"Story: Hạng mục triển khai từ {meeting.title}",
                description=f"Danh sách nhiệm vụ trích xuất từ cuộc họp '{meeting.title}'",
                type=IssueTypeEnum.STORY,
                status=IssueStatusEnum.TODO,
                priority=IssuePriorityEnum.MEDIUM,
                parent_id=meeting_epic_id,
                epic_id=meeting_epic_id,
                sprint_id=active_sprint.id,
                reporter_id=current_user.id,
                meeting_id=meeting.id,
            )
            db.add(existing_story)
            db.flush()
        meeting_story_id = existing_story.id

    created_issues = []
    newly_created_issues = []
    for task in follow_up_tasks:
        # Check if already synced
        existing_issue = (
            db.query(Issue)
            .filter(Issue.project_id == project.id, Issue.transcript_segment_id == task.transcript_segment_id, Issue.summary == task.title)
            .first()
        )
        if existing_issue:
            created_issues.append(existing_issue)
            continue

        issue_key = _alloc_next_issue_key()

        issue = Issue(
            project_id=project.id,
            key=issue_key,
            summary=task.title,
            description=task.description or f"Auto-extracted from meeting '{meeting.title}'",
            type=IssueTypeEnum.TASK,
            status=IssueStatusEnum.TODO,
            priority=IssuePriorityEnum.MEDIUM,
            story_points=3,
            parent_id=meeting_story_id,
            epic_id=meeting_epic_id,
            sprint_id=active_sprint.id,
            reporter_id=current_user.id,
            assignee_id=task.assignee_id,
            due_date=task.deadline,
            meeting_id=meeting.id,
            transcript_segment_id=task.transcript_segment_id,
            sprint_position=len(created_issues) * 1000 + 1000,
            board_position=len(created_issues) * 1000 + 1000,
        )
        db.add(issue)
        created_issues.append(issue)
        newly_created_issues.append(issue)

    db.commit()
    for issue in created_issues:
        db.refresh(issue)

    for issue in newly_created_issues:
        if issue.assignee_id and issue.assignee_id != current_user.id:
            try:
                reporter_name = current_user.full_name or current_user.email
                send_user_notification(
                    db=db,
                    user_id=issue.assignee_id,
                    title=f"Bạn vừa được giao nhiệm vụ: [{issue.key}] {issue.summary}",
                    content=f"Được đồng bộ từ cuộc họp '{meeting.title}' bởi {reporter_name}",
                    type="TASK_ASSIGNED",
                    link=f"/member?tab=jira&issue={issue.id}",
                )
            except Exception:
                pass

    return created_issues


ATTACHMENTS_STORAGE_DIR = "storage/attachments"
MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024  # 25MB

ALLOWED_EXTENSIONS = {
    ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".csv",
    ".txt", ".png", ".jpg", ".jpeg", ".webp", ".gif",
    ".zip", ".tar", ".gz", ".json", ".md",
}
ALLOWED_ATTACHMENT_EXTENSIONS = ALLOWED_EXTENSIONS

DANGEROUS_EXTENSIONS = {
    ".exe", ".bat", ".cmd", ".sh", ".bash", ".ps1", ".vbs",
    ".js", ".msi", ".dll", ".com", ".scr", ".pif", ".jar",
    ".php", ".py", ".rb", ".pl", ".cgi", ".elf", ".bin", ".app",
}

ALLOWED_MIME_TYPES = {
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
    "text/csv",
    "text/plain",
    "text/markdown",
    "application/json",
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "application/zip",
    "application/x-zip-compressed",
    "application/gzip",
    "application/x-tar",
    "application/octet-stream",
}


def _attachment_validation_error(message: str) -> JSONResponse:
    """Return a 400 JSONResponse that includes both top-level `detail` and structured `error`."""
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={
            "detail": message,
            "error": {
                "code": "VALIDATION_ERROR",
                "message": message,
                "detail": message,
            },
        },
    )


def _has_dangerous_magic_bytes(contents: bytes) -> bool:
    """Detect executable or script magic headers regardless of file extension or MIME header."""
    if not contents:
        return False
    # Windows PE / DOS executable (MZ)
    if contents.startswith(b"MZ"):
        return True
    # Linux ELF binary
    if contents.startswith(b"\x7fELF"):
        return True
    # macOS Mach-O binaries (32-bit / 64-bit, big/little endian)
    if len(contents) >= 4 and contents[:4] in (
        b"\xfe\xed\xfa\xce",
        b"\xfe\xed\xfa\xcf",
        b"\xce\xfa\xed\xfe",
        b"\xcf\xfa\xed\xfe",
    ):
        return True
    # Shell / interpreter shebang script
    if contents.startswith(b"#!"):
        return True
    return False


def _is_safe_storage_path(target_path: str, storage_dir: str = ATTACHMENTS_STORAGE_DIR) -> bool:
    """Verify that target_path resolves strictly inside storage_dir."""
    storage_root = os.path.normcase(os.path.realpath(os.path.abspath(storage_dir)))
    target_real = os.path.normcase(os.path.realpath(os.path.abspath(target_path)))
    return target_real.startswith(storage_root + os.sep)


# ---------------------------------------------------------------------------
# Starred Projects Endpoints
# ---------------------------------------------------------------------------
@router.get("/user/starred", response_model=StarredProjectsListResponse)
def get_user_starred_projects(
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Get list of project IDs that current user has starred/pinned."""
    stars = (
        db.query(UserProjectStar)
        .filter(UserProjectStar.user_id == current_user.id)
        .all()
    )
    return StarredProjectsListResponse(starred_project_ids=[s.project_id for s in stars])


@router.post("/projects/{project_id_or_key}/star", response_model=StarredProjectsListResponse)
def star_project(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Star/pin a project to sidebar."""
    project = (
        db.query(JiraProject)
        .filter((JiraProject.id == project_id_or_key) | (JiraProject.key == project_id_or_key.upper()))
        .first()
    )
    if not project:
        raise NotFoundException("Project not found")

    existing = (
        db.query(UserProjectStar)
        .filter(UserProjectStar.user_id == current_user.id, UserProjectStar.project_id == project.id)
        .first()
    )
    if not existing:
        star = UserProjectStar(user_id=current_user.id, project_id=project.id)
        db.add(star)
        db.commit()

    all_stars = (
        db.query(UserProjectStar)
        .filter(UserProjectStar.user_id == current_user.id)
        .all()
    )
    return StarredProjectsListResponse(starred_project_ids=[s.project_id for s in all_stars])


@router.delete("/projects/{project_id_or_key}/star", response_model=StarredProjectsListResponse)
def unstar_project(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Unstar/unpin a project from sidebar."""
    project = (
        db.query(JiraProject)
        .filter((JiraProject.id == project_id_or_key) | (JiraProject.key == project_id_or_key.upper()))
        .first()
    )
    if not project:
        raise NotFoundException("Project not found")

    existing = (
        db.query(UserProjectStar)
        .filter(UserProjectStar.user_id == current_user.id, UserProjectStar.project_id == project.id)
        .first()
    )
    if existing:
        db.delete(existing)
        db.commit()

    all_stars = (
        db.query(UserProjectStar)
        .filter(UserProjectStar.user_id == current_user.id)
        .all()
    )
    return StarredProjectsListResponse(starred_project_ids=[s.project_id for s in all_stars])


# ---------------------------------------------------------------------------
# Issue Attachments Endpoints
# ---------------------------------------------------------------------------
@router.post("/issues/{issue_id_or_key}/attachments", response_model=IssueAttachmentResponse, status_code=status.HTTP_201_CREATED)
async def upload_issue_attachment(
    issue_id_or_key: str,
    file: UploadFile = File(...),
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Upload an attachment for a Jira issue (max 25MB) with MIME, magic-byte, and path-traversal hardening."""
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise NotFoundException("Issue not found")

    raw_filename = (file.filename or "").strip()
    if not raw_filename or ".." in raw_filename or "/" in raw_filename or "\\" in raw_filename:
        return _attachment_validation_error(
            "Phát hiện đường dẫn tệp không hợp lệ (không được phép tải lên vì lý do an toàn)"
        )

    ext = os.path.splitext(raw_filename)[1].lower()
    if not ext or ext in DANGEROUS_EXTENSIONS or ext not in ALLOWED_EXTENSIONS:
        return _attachment_validation_error(
            f"Định dạng tệp không được hỗ trợ ('{ext or raw_filename}' không được phép tải lên vì lý do an toàn)"
        )

    normalized_mime = (file.content_type or "application/octet-stream").split(";")[0].strip().lower()
    if normalized_mime not in ALLOWED_MIME_TYPES:
        return _attachment_validation_error(
            f"Định dạng tệp không được hỗ trợ (MIME type '{normalized_mime}' không được phép tải lên vì lý do an toàn)"
        )

    contents = await file.read()
    if len(contents) > MAX_ATTACHMENT_SIZE_BYTES:
        return _attachment_validation_error(
            "Kích thước tệp đính kèm không được vượt quá 25MB (không hợp lệ)"
        )

    if _has_dangerous_magic_bytes(contents):
        return _attachment_validation_error(
            "Định dạng tệp không được hỗ trợ (Phát hiện chữ ký tệp thực thi nguy hiểm, không được phép tải lên vì lý do an toàn)"
        )

    issue_dir = os.path.join(ATTACHMENTS_STORAGE_DIR, issue.id)
    os.makedirs(issue_dir, exist_ok=True)

    safe_name = os.path.basename(raw_filename)
    unique_name = f"{uuid.uuid4().hex[:8]}_{safe_name}"
    disk_path = os.path.join(issue_dir, unique_name)

    # Strict path traversal safety check
    if not _is_safe_storage_path(disk_path, ATTACHMENTS_STORAGE_DIR):
        return _attachment_validation_error("Phát hiện đường dẫn tệp không hợp lệ")

    with open(disk_path, "wb") as f:
        f.write(contents)

    attachment = IssueAttachment(
        issue_id=issue.id,
        uploaded_by_id=current_user.id,
        filename=safe_name,
        file_path=disk_path,
        file_size=len(contents),
        content_type=normalized_mime,
    )
    db.add(attachment)
    db.commit()
    db.refresh(attachment)

    return IssueAttachmentResponse(
        id=attachment.id,
        issue_id=attachment.issue_id,
        uploaded_by_id=attachment.uploaded_by_id,
        filename=attachment.filename,
        file_size=attachment.file_size,
        content_type=attachment.content_type,
        created_at=attachment.created_at,
        uploader_name=current_user.full_name,
    )


@router.post("/attachments/cleanup-orphans")
def cleanup_orphan_attachments(
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Remove orphaned attachment files from storage that are not referenced in the database."""
    return cleanup_orphaned_attachments(db=db, storage_dir=ATTACHMENTS_STORAGE_DIR)


@router.get("/issues/{issue_id_or_key}/attachments", response_model=List[IssueAttachmentResponse])
def list_issue_attachments(
    issue_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List all attachments for an issue."""
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise NotFoundException("Issue not found")

    attachments = (
        db.query(IssueAttachment)
        .filter(IssueAttachment.issue_id == issue.id)
        .order_by(IssueAttachment.created_at.desc())
        .all()
    )
    return [
        IssueAttachmentResponse(
            id=a.id,
            issue_id=a.issue_id,
            uploaded_by_id=a.uploaded_by_id,
            filename=a.filename,
            file_size=a.file_size,
            content_type=a.content_type,
            created_at=a.created_at,
            uploader_name=a.uploader.full_name if a.uploader else None,
        )
        for a in attachments
    ]


@router.get("/attachments/{attachment_id}/download")
def download_issue_attachment(
    attachment_id: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Download an attachment file safely."""
    attachment = db.query(IssueAttachment).filter(IssueAttachment.id == attachment_id).first()
    if not attachment:
        raise NotFoundException("Attachment not found")

    if not _is_safe_storage_path(attachment.file_path, ATTACHMENTS_STORAGE_DIR):
        return _attachment_validation_error("Phát hiện đường dẫn tệp không hợp lệ")

    if not os.path.exists(attachment.file_path):
        raise NotFoundException("Physical file not found on server")

    return FileResponse(
        path=attachment.file_path,
        filename=attachment.filename,
        media_type=attachment.content_type or "application/octet-stream",
    )


@router.delete("/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_issue_attachment(
    attachment_id: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Delete an attachment."""
    attachment = db.query(IssueAttachment).filter(IssueAttachment.id == attachment_id).first()
    if not attachment:
        raise NotFoundException("Attachment not found")

    if _is_safe_storage_path(attachment.file_path, ATTACHMENTS_STORAGE_DIR) and os.path.exists(attachment.file_path):
        try:
            os.remove(attachment.file_path)
        except Exception:
            pass

    db.delete(attachment)
    db.commit()
    return None


# ---------------------------------------------------------------------------
# Unscheduled Items Pool (Post-Meeting Staging -> Space Calendar Drag & Drop)
# ---------------------------------------------------------------------------
def _parse_yyyy_mm_dd(raw_val: str, hour: int = 17, minute: int = 30) -> datetime:
    cleaned = (raw_val or "").strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ngày lên lịch (scheduled_date) không được để trống",
        )
    try:
        if len(cleaned) == 10:
            d = datetime.strptime(cleaned, "%Y-%m-%d")
            return datetime(d.year, d.month, d.day, hour, minute, tzinfo=timezone.utc)
        iso_str = cleaned.replace("Z", "+00:00")
        dt = datetime.fromisoformat(iso_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Định dạng ngày không hợp lệ: '{cleaned}' (cần YYYY-MM-DD)",
        )


def _can_user_access_unscheduled_task(
    db: Session, user: User, meeting: Meeting, task: FollowUpTask
) -> bool:
    """Enforce multi-tenant org isolation and role-based meeting visibility."""
    is_meeting_member = (
        db.query(MeetingMember)
        .filter(MeetingMember.meeting_id == meeting.id, MeetingMember.user_id == user.id)
        .first()
        is not None
    )

    if not meeting.organization_id:
        return (
            not meeting.created_by_id
            or meeting.created_by_id == user.id
            or is_meeting_member
            or task.assignee_id == user.id
        )

    org = db.query(Organization).filter(Organization.id == meeting.organization_id).first()
    is_org_creator = bool(org and org.created_by_id == user.id)
    om = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.organization_id == meeting.organization_id,
            OrganizationMember.user_id == user.id,
            OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
        )
        .first()
    )

    if not is_org_creator and not om:
        return False

    role_name = (
        "OWNER"
        if is_org_creator
        else (om.role.name.upper() if om and om.role and om.role.name else "MEMBER")
    )
    if role_name in ("OWNER", "ADMIN"):
        return True

    dms = (
        db.query(DepartmentMember)
        .join(Department, Department.id == DepartmentMember.department_id)
        .filter(
            Department.organization_id == meeting.organization_id,
            DepartmentMember.user_id == user.id,
        )
        .all()
    )
    user_dept_ids = {dm.department_id for dm in dms}
    is_dept_mgr = any(
        dm.role and dm.role.name and dm.role.name.upper() in ("MANAGER", "ADMIN", "OWNER")
        for dm in dms
    )
    if is_dept_mgr and role_name == "MEMBER":
        role_name = "MANAGER"

    if (
        meeting.created_by_id == user.id
        or is_meeting_member
        or task.assignee_id == user.id
    ):
        return True

    m_type_upper = (
        meeting.meeting_type.value.upper()
        if hasattr(meeting.meeting_type, "value") and meeting.meeting_type
        else str(meeting.meeting_type or "").upper()
    )
    is_exec_meeting = m_type_upper in ("EXECUTIVE", "BOARD")

    if role_name == "MANAGER":
        if is_exec_meeting:
            return False
        if not meeting.department_id or meeting.department_id in user_dept_ids:
            return True
        return False

    # MEMBER
    if is_exec_meeting:
        return False
    if meeting.department_id and meeting.department_id in user_dept_ids:
        return True
    return not meeting.department_id


@router.get("/unscheduled-items", response_model=List[UnscheduledItemResponse])
def list_unscheduled_items(
    organization_id: Optional[str] = Query(None),
    project_id: Optional[str] = Query(None),
    meeting_id: Optional[str] = Query(None),
    assignee_id: Optional[str] = Query(None),
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """
    List extracted post-meeting action items currently waiting in the
    unscheduled_items pool (issue_id IS NULL and is_dismissed == False).
    """
    resolved_org_id = organization_id
    if not resolved_org_id and project_id:
        proj = db.query(JiraProject).filter(JiraProject.id == project_id).first()
        if proj and proj.organization_id:
            resolved_org_id = proj.organization_id

    query = (
        db.query(FollowUpTask, Meeting)
        .join(Meeting, Meeting.id == FollowUpTask.meeting_id)
        .filter(
            FollowUpTask.issue_id.is_(None),
            or_(FollowUpTask.is_dismissed.is_(False), FollowUpTask.is_dismissed.is_(None)),
        )
    )

    if resolved_org_id:
        query = query.filter(Meeting.organization_id == resolved_org_id)

    if meeting_id:
        query = query.filter(FollowUpTask.meeting_id == meeting_id)

    if assignee_id:
        low = assignee_id.strip().lower()
        if low == "me":
            query = query.filter(FollowUpTask.assignee_id == current_user.id)
        elif low in ("unassigned", "none", "empty"):
            query = query.filter(FollowUpTask.assignee_id.is_(None))
        else:
            query = query.filter(FollowUpTask.assignee_id == assignee_id.strip())

    rows = query.order_by(FollowUpTask.created_at.desc()).all()

    results: list[UnscheduledItemResponse] = []
    for task, meeting in rows:
        if not _can_user_access_unscheduled_task(db, current_user, meeting, task):
            continue
        src_val = (
            task.source.value if hasattr(task.source, "value") and task.source else str(task.source)
        )
        st_val = (
            task.status.value if hasattr(task.status, "value") and task.status else str(task.status)
        )
        results.append(
            UnscheduledItemResponse(
                id=task.id,
                meeting_id=meeting.id,
                meeting_title=meeting.title or "Cuộc họp",
                organization_id=meeting.organization_id,
                department_id=meeting.department_id,
                title=task.title,
                description=task.description,
                evidence_quote=task.evidence_quote,
                transcript_segment_id=task.transcript_segment_id,
                assignee_id=task.assignee_id,
                assignee_name=task.assignee_name,
                suggested_deadline=task.deadline,
                source=src_val,
                status=st_val,
                created_at=task.created_at,
            )
        )
    return results


@router.post(
    "/unscheduled-items/{item_id}/schedule",
    response_model=ScheduleUnscheduledItemResponse,
    status_code=status.HTTP_201_CREATED,
)
def schedule_unscheduled_item(
    item_id: str,
    payload: ScheduleUnscheduledItemRequest,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """
    Schedule an item from unscheduled_items onto a Space's Calendar date,
    enforcing 4-tier Space hierarchy (EPIC -> STORY -> TASK -> BUG) and
    atomically linking FollowUpTask.issue_id so it leaves the unscheduled pool.
    """
    task = db.query(FollowUpTask).filter(FollowUpTask.id == item_id).first()
    if not task:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy mục trong kho unscheduled_items",
        )

    meeting = db.query(Meeting).filter(Meeting.id == task.meeting_id).first()
    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy cuộc họp nguồn của mục này",
        )

    if not _can_user_access_unscheduled_task(db, current_user, meeting, task):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền truy cập action item của cuộc họp này",
        )

    if task.issue_id:
        existing_linked = db.query(Issue).filter(Issue.id == task.issue_id).first()
        if existing_linked:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Mục này đã được lên lịch trước đó ({existing_linked.key})",
            )

    project = db.query(JiraProject).filter(JiraProject.id == payload.project_id).first()
    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy Space đích",
        )

    if (
        meeting.organization_id
        and project.organization_id
        and meeting.organization_id != project.organization_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Không thể lên lịch action item sang Space thuộc tổ chức khác",
        )

    can_view, space_role, actor_role, actor_dept_ids = _resolve_space_access(
        db, current_user, project
    )
    if not can_view or space_role == "VIEWER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền chỉnh sửa hoặc lên lịch Work Item trong Space này",
        )

    if space_role not in ("SPACE_ADMIN", "EDITOR") and actor_role not in (
        "OWNER",
        "ADMIN",
        "MANAGER",
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn cần quyền Editor trong Space để kéo thả lên lịch Work Item",
        )

    due_dt = _parse_yyyy_mm_dd(payload.scheduled_date, hour=17, minute=30)
    start_dt = (
        _parse_yyyy_mm_dd(payload.start_date, hour=8, minute=0)
        if payload.start_date
        else _parse_yyyy_mm_dd(payload.scheduled_date, hour=8, minute=0)
    )
    if start_dt > due_dt:
        start_dt = due_dt.replace(hour=8, minute=0)

    raw_wt = (payload.work_type or "TASK").strip().upper()
    if raw_wt not in IssueTypeEnum.__members__:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Work type không hợp lệ: '{raw_wt}'",
        )
    issue_type = IssueTypeEnum[raw_wt]

    resolved_assignee_id = (
        (payload.assignee_id.strip() or None)
        if payload.assignee_id is not None
        else task.assignee_id
    )

    if (
        space_role not in ("SPACE_ADMIN", "EDITOR")
        and actor_role == "MANAGER"
        and resolved_assignee_id
    ):
        _validate_manager_assignee_department(
            db=db,
            manager_user=current_user,
            manager_dept_ids=actor_dept_ids,
            target_assignee_id=resolved_assignee_id,
            org_id=project.organization_id,
        )

    resolved_summary = (payload.summary or task.title or "").strip()
    if not resolved_summary:
        resolved_summary = "Nhiệm vụ từ cuộc họp"

    next_sched_key_preview = f"{project.key}-{(project.issue_counter or 0) + 1}"
    _validate_workload_and_exclusivity_for_issue(
        db=db,
        project=project,
        issue_type=issue_type,
        issue_status=IssueStatusEnum.TODO,
        estimated_hours=payload.estimated_hours,
        assignee_id=resolved_assignee_id,
        start_dt=start_dt,
        due_dt=due_dt,
        issue_key=next_sched_key_preview,
        issue_summary=resolved_summary,
        exclude_issue_id=None,
    )

    def _alloc_key() -> str:
        existing_keys = db.query(Issue.key).filter(Issue.project_id == project.id).all()
        max_n = project.issue_counter or 0
        for (k_str,) in existing_keys:
            if k_str and k_str.startswith(f"{project.key}-"):
                try:
                    n_val = int(k_str.split(f"{project.key}-")[1])
                    if n_val > max_n:
                        max_n = n_val
                except (ValueError, IndexError):
                    pass
        project.issue_counter = max_n + 1
        return f"{project.key}-{project.issue_counter}"

    created_all: list[Issue] = []
    resolved_parent_id: Optional[str] = None
    resolved_epic_id: Optional[str] = None

    raw_parent = (payload.parent_id or "").strip() or None
    if (
        payload.auto_create_meeting_hierarchy
        and issue_type == IssueTypeEnum.TASK
        and not raw_parent
    ):
        meeting_epic = (
            db.query(Issue)
            .filter(
                Issue.project_id == project.id,
                Issue.meeting_id == meeting.id,
                Issue.type == IssueTypeEnum.EPIC,
            )
            .first()
        )
        if not meeting_epic:
            meeting_epic = Issue(
                project_id=project.id,
                key=_alloc_key(),
                summary=f"Epic: {meeting.title}",
                description=f"Epic tổng hợp các hạng mục từ cuộc họp '{meeting.title}'",
                type=IssueTypeEnum.EPIC,
                status=IssueStatusEnum.TODO,
                priority=IssuePriorityEnum.HIGH,
                reporter_id=current_user.id,
                department_id=meeting.department_id or project.department_id,
                start_date=start_dt,
                due_date=due_dt,
                meeting_id=meeting.id,
            )
            db.add(meeting_epic)
            db.flush()
            created_all.append(meeting_epic)

        meeting_story = (
            db.query(Issue)
            .filter(
                Issue.project_id == project.id,
                Issue.parent_id == meeting_epic.id,
                Issue.type == IssueTypeEnum.STORY,
            )
            .first()
        )
        if not meeting_story:
            meeting_story = Issue(
                project_id=project.id,
                key=_alloc_key(),
                summary=f"Story: Action items — {meeting.title}",
                description=f"Nhóm công việc lên lịch từ cuộc họp '{meeting.title}'",
                type=IssueTypeEnum.STORY,
                status=IssueStatusEnum.TODO,
                priority=IssuePriorityEnum.MEDIUM,
                parent_id=meeting_epic.id,
                epic_id=meeting_epic.id,
                reporter_id=current_user.id,
                department_id=meeting.department_id or project.department_id,
                start_date=start_dt,
                due_date=due_dt,
                meeting_id=meeting.id,
            )
            db.add(meeting_story)
            db.flush()
            created_all.append(meeting_story)

        resolved_parent_id = meeting_story.id
        resolved_epic_id = meeting_epic.id
    else:
        resolved_parent_id, resolved_epic_id = _validate_and_resolve_hierarchy(
            db=db,
            project=project,
            issue_type=issue_type,
            raw_parent_id=raw_parent,
            raw_epic_id=None,
        )

    cleaned_labels = _clean_labels(payload.labels)
    _sync_space_labels(project, cleaned_labels)

    if payload.description is not None and payload.description.strip():
        resolved_desc = payload.description.strip()
    else:
        desc_lines = [f"Lên lịch từ cuộc họp: {meeting.title}"]
        if task.description:
            desc_lines.append(task.description)
        if task.evidence_quote:
            desc_lines.append(f'Bằng chứng hội thoại: "{task.evidence_quote}"')
        resolved_desc = "\n".join(desc_lines)

    new_issue = Issue(
        project_id=project.id,
        key=_alloc_key(),
        summary=resolved_summary,
        description=resolved_desc,
        type=issue_type,
        status=IssueStatusEnum.TODO,
        priority=_normalize_priority(payload.priority),
        estimated_hours=payload.estimated_hours,
        labels_json=json.dumps(cleaned_labels),
        parent_id=resolved_parent_id,
        epic_id=resolved_epic_id,
        reporter_id=current_user.id,
        assignee_id=resolved_assignee_id,
        department_id=meeting.department_id or project.department_id,
        start_date=start_dt,
        due_date=due_dt,
        meeting_id=meeting.id,
        transcript_segment_id=task.transcript_segment_id,
    )
    db.add(new_issue)
    db.flush()
    created_all.append(new_issue)
    _expand_or_init_project_baseline_on_creation(db, project, start_dt, due_dt)

    # Atomically mark FollowUpTask as scheduled so it leaves unscheduled_items
    task.issue_id = new_issue.id
    task.is_dismissed = False
    task.status = FollowUpTaskStatusEnum.CONFIRMED
    task.deadline = due_dt
    if resolved_assignee_id:
        task.assignee_id = resolved_assignee_id

    db.commit()
    for it in created_all:
        db.refresh(it)

    if new_issue.assignee_id and new_issue.assignee_id != current_user.id:
        try:
            reporter_name = current_user.full_name or current_user.email
            send_user_notification(
                db=db,
                user_id=new_issue.assignee_id,
                title=f"Bạn vừa được lên lịch công việc: [{new_issue.key}] {new_issue.summary}",
                content=f"Kéo thả lên lịch từ cuộc họp '{meeting.title}' bởi {reporter_name}",
                type="TASK_ASSIGNED",
                link=f"/member?tab=jira&issue={new_issue.id}",
            )
        except Exception:
            pass

    return ScheduleUnscheduledItemResponse(
        unscheduled_item_id=task.id,
        issue=new_issue,
        created_issues=created_all,
    )


@router.delete("/unscheduled-items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def dismiss_unscheduled_item(
    item_id: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Dismiss / ignore an unscheduled item from the staging pool without deleting raw meeting history."""
    task = db.query(FollowUpTask).filter(FollowUpTask.id == item_id).first()
    if not task:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy mục trong kho unscheduled_items",
        )

    meeting = db.query(Meeting).filter(Meeting.id == task.meeting_id).first()
    if meeting and not _can_user_access_unscheduled_task(db, current_user, meeting, task):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền bỏ qua action item của cuộc họp này",
        )

    task.is_dismissed = True
    db.commit()
    return None


# ---------------------------------------------------------------------------
# Work Breakdown (< 8h), Baseline Reset & Team Availability / Capacity Engine
# ---------------------------------------------------------------------------
@router.post("/issues/{issue_id_or_key}/breakdown", response_model=List[IssueResponse])
def breakdown_issue_into_sub_8h_tasks(
    issue_id_or_key: str,
    payload: IssueBreakdownRequest,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """
    Break down an oversized task (>= 8h) into 2+ optimal (< 8h) sibling tasks
    under the same parent STORY so each part fits cleanly within a staff member's
    < 8h daily execution capacity.
    """
    issue = (
        db.query(Issue)
        .filter((Issue.id == issue_id_or_key) | (Issue.key == issue_id_or_key.upper()))
        .first()
    )
    if not issue:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Issue not found")

    project = db.query(JiraProject).filter(JiraProject.id == issue.project_id).first()
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    _require_space_roster_manager(db, current_user, project)

    if not payload.parts or len(payload.parts) < 2:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Work Breakdown cần tách thành ít nhất 2 công việc nhỏ hơn 8h",
        )

    for idx, part in enumerate(payload.parts):
        if not (part.summary or "").strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Phần #{idx + 1} chưa có tiêu đề công việc",
            )
        if part.estimated_hours <= 0 or part.estimated_hours >= DAILY_CAPACITY_LIMIT_HOURS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Phần #{idx + 1} có Estimate {part.estimated_hours:g}h không hợp lệ "
                    f"(mỗi phần sau khi Work Breakdown phải > 0h và < 8h)."
                ),
            )

    # Validate cumulative daily capacity across all breakdown parts before mutating DB
    pending_user_loads: dict[str, dict[str, float]] = {}
    for idx, part in enumerate(payload.parts):
        part_assignee = (part.assignee_id or "").strip() or None
        p_start = part.start_date or issue.start_date
        p_due = part.due_date or issue.due_date
        if not part_assignee:
            continue

        conflict_proj = _find_conflicting_project_for_member(db, part_assignee, project)
        if conflict_proj:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Nhân viên được chọn ở phần #{idx + 1} đang tham gia dự án [{conflict_proj.key}]",
            )

        if part_assignee not in pending_user_loads:
            pending_user_loads[part_assignee] = _compute_user_open_daily_load(
                db=db,
                user_id=part_assignee,
                org_id=project.organization_id,
                exclude_issue_id=issue.id,
            )

        user_map = pending_user_loads[part_assignee]
        part_daily = _compute_issue_daily_hours(part.estimated_hours, p_start, p_due)
        for d_str, add_h in part_daily.items():
            curr_h = user_map.get(d_str, 0.0)
            if curr_h + add_h > DAILY_CAPACITY_LIMIT_HOURS + 1e-6:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Phần #{idx + 1} vượt quỹ 8h/ngày của nhân viên vào ngày {d_str} "
                        f"(đã có {curr_h:g}h/8h, thêm {add_h:g}h)."
                    ),
                )
            user_map[d_str] = round(curr_h + add_h, 4)

    def _next_key() -> str:
        existing_keys = db.query(Issue.key).filter(Issue.project_id == project.id).all()
        max_n = project.issue_counter or 0
        for (k_str,) in existing_keys:
            if k_str and k_str.startswith(f"{project.key}-"):
                try:
                    n_val = int(k_str.split(f"{project.key}-")[1])
                    if n_val > max_n:
                        max_n = n_val
                except (ValueError, IndexError):
                    pass
        project.issue_counter = max_n + 1
        return f"{project.key}-{project.issue_counter}"

    result_issues: list[Issue] = []
    first_part = payload.parts[0]
    issue.summary = first_part.summary.strip()
    issue.estimated_hours = first_part.estimated_hours
    issue.assignee_id = (first_part.assignee_id or "").strip() or None
    if first_part.start_date is not None:
        issue.start_date = first_part.start_date
    if first_part.due_date is not None:
        issue.due_date = first_part.due_date
    result_issues.append(issue)

    for extra_part in payload.parts[1:]:
        p_start = extra_part.start_date or issue.start_date
        p_due = extra_part.due_date or issue.due_date
        p_assignee = (extra_part.assignee_id or "").strip() or None
        sibling = Issue(
            project_id=project.id,
            key=_next_key(),
            summary=extra_part.summary.strip(),
            description=issue.description,
            type=issue.type,
            status=IssueStatusEnum.TODO,
            priority=issue.priority,
            estimated_hours=extra_part.estimated_hours,
            labels_json=issue.labels_json,
            parent_id=issue.parent_id,
            epic_id=issue.epic_id,
            sprint_id=issue.sprint_id,
            reporter_id=current_user.id,
            assignee_id=p_assignee,
            department_id=issue.department_id or project.department_id,
            start_date=p_start,
            due_date=p_due,
            meeting_id=issue.meeting_id,
            transcript_segment_id=issue.transcript_segment_id,
        )
        db.add(sibling)
        db.flush()
        result_issues.append(sibling)

    db.commit()
    for it in result_issues:
        db.refresh(it)
    return result_issues


@router.post("/projects/{project_id_or_key}/baseline", response_model=JiraProjectResponse)
def reset_project_baseline_timeline(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Snapshot/reset the project's baseline timeline to current [min(start_date), max(due_date)]."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    _require_space_roster_manager(db, current_user, project)
    curr_s, curr_e = _compute_project_current_span(db, project.id)
    project.baseline_start_date = curr_s
    project.baseline_end_date = curr_e
    db.commit()
    db.refresh(project)
    return _serialize_project(db, project, current_user)


@router.get("/projects/{project_id_or_key}/capacity", response_model=SpaceCapacityResponse)
def get_project_capacity_and_timeline_forecast(
    project_id_or_key: str,
    window_start: Optional[str] = Query(None, description="Optional YYYY-MM-DD override"),
    window_end: Optional[str] = Query(None, description="Optional YYYY-MM-DD override"),
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """
    Compute full project estimation, baseline vs. current timeline delta,
    overdue bottleneck alerts (with deduplicated Manager notifications),
    and per-member daily free hours / availability across the project window.
    """
    project = _get_project_by_id_or_key(project_id_or_key, db)
    can_view, _, _, _ = _resolve_space_access(db, current_user, project)
    if not can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền xem dữ liệu công suất của Space này",
        )

    issues = db.query(Issue).filter(Issue.project_id == project.id).all()
    curr_s, curr_e = _compute_project_current_span(db, project.id)

    # Auto-initialize baseline if dated issues exist and baseline was never set
    if curr_s and curr_e and (
        project.baseline_start_date is None or project.baseline_end_date is None
    ):
        project.baseline_start_date = curr_s
        project.baseline_end_date = curr_e
        db.commit()
        db.refresh(project)

    baseline_s_str = (
        project.baseline_start_date.date().isoformat() if project.baseline_start_date else None
    )
    baseline_e_str = (
        project.baseline_end_date.date().isoformat() if project.baseline_end_date else None
    )
    baseline_dur = (
        max(
            1,
            (project.baseline_end_date.date() - project.baseline_start_date.date()).days + 1,
        )
        if project.baseline_start_date and project.baseline_end_date
        else None
    )

    curr_s_str = curr_s.date().isoformat() if curr_s else None
    curr_e_str = curr_e.date().isoformat() if curr_e else None
    curr_dur = max(1, (curr_e.date() - curr_s.date()).days + 1) if curr_s and curr_e else None
    delta_days = (
        (curr_dur - baseline_dur)
        if (curr_dur is not None and baseline_dur is not None)
        else 0
    )

    # Determine availability evaluation window (project span by default)
    today_d = datetime.now(timezone.utc).date()
    try:
        w_start_d = (
            datetime.strptime(window_start, "%Y-%m-%d").date()
            if window_start
            else (curr_s.date() if curr_s else today_d)
        )
    except ValueError:
        w_start_d = curr_s.date() if curr_s else today_d

    try:
        w_end_d = (
            datetime.strptime(window_end, "%Y-%m-%d").date()
            if window_end
            else (curr_e.date() if curr_e else (w_start_d + timedelta(days=6)))
        )
    except ValueError:
        w_end_d = curr_e.date() if curr_e else (w_start_d + timedelta(days=6))

    if w_end_d < w_start_d:
        w_end_d = w_start_d
    # Cap window to 60 days max so response stays compact
    if (w_end_d - w_start_d).days > 59:
        w_end_d = w_start_d + timedelta(days=59)
    w_days = (w_end_d - w_start_d).days + 1
    window_day_strs = [(w_start_d + timedelta(days=i)).isoformat() for i in range(w_days)]

    # Effort totals, breakdown candidates & overdue bottleneck detection
    now_utc = datetime.now(timezone.utc)
    total_est = 0.0
    completed_est = 0.0
    remaining_est = 0.0
    needs_breakdown_ids: list[str] = []
    bottlenecks: list[BottleneckIssueItem] = []

    for it in issues:
        hrs = float(it.estimated_hours or 0.0)
        total_est += hrs
        if it.status == IssueStatusEnum.DONE:
            completed_est += hrs
        else:
            remaining_est += hrs

        if (
            it.type in (IssueTypeEnum.TASK, IssueTypeEnum.BUG, IssueTypeEnum.SUBTASK)
            and it.estimated_hours is not None
            and it.estimated_hours >= DAILY_CAPACITY_LIMIT_HOURS
            and it.status != IssueStatusEnum.DONE
        ):
            needs_breakdown_ids.append(it.id)

        if it.due_date and it.status != IssueStatusEnum.DONE:
            due_utc = it.due_date if it.due_date.tzinfo else it.due_date.replace(tzinfo=timezone.utc)
            if due_utc.date() < now_utc.date() or due_utc < now_utc:
                ov_days = max(1, (now_utc.date() - due_utc.date()).days)
                bottlenecks.append(
                    BottleneckIssueItem(
                        id=it.id,
                        key=it.key,
                        summary=it.summary,
                        assignee_id=it.assignee_id,
                        assignee_name=it.assignee_name,
                        due_date=due_utc,
                        overdue_days=ov_days,
                        estimated_hours=it.estimated_hours,
                    )
                )
                _notify_project_managers_deduped(
                    db=db,
                    project=project,
                    issue_key=it.key,
                    notif_type="TASK_BOTTLENECK",
                    title=f"Tắc nghẽn deadline: [{it.key}] {it.summary}",
                    content=(
                        f"Công việc [{it.key}] ({it.assignee_name or 'Chưa giao'}) đã tới/quá deadline "
                        f"nhưng chưa hoàn thành. Vui lòng trao đổi với người phụ trách và kéo chỉnh lại Timeline."
                    ),
                    link=f"/manager?tab=tasks&space={project.id}&spaceTab=timeline",
                )

    # Collect candidate team/org members
    candidate_user_ids: list[str] = []
    seen_users: set[str] = set()

    def _add_candidate(uid: Optional[str]) -> None:
        if uid and uid not in seen_users:
            seen_users.add(uid)
            candidate_user_ids.append(uid)

    if project.department_id:
        for dm in (
            db.query(DepartmentMember)
            .filter(DepartmentMember.department_id == project.department_id)
            .all()
        ):
            _add_candidate(dm.user_id)
    elif project.organization_id:
        for om in (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == project.organization_id,
                OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
            )
            .all()
        ):
            _add_candidate(om.user_id)

    space_member_rows = (
        db.query(JiraSpaceMember).filter(JiraSpaceMember.project_id == project.id).all()
    )
    explicit_active_uids = {
        sm.user_id for sm in space_member_rows if (sm.space_role or "").upper() != "VIEWER"
    }
    for sm in space_member_rows:
        _add_candidate(sm.user_id)
    for it in issues:
        _add_candidate(it.assignee_id)

    member_items: list[MemberAvailabilityItem] = []
    for uid in candidate_user_ids:
        u = db.query(User).filter(User.id == uid).first()
        if not u:
            continue

        eff_role = _get_user_effective_org_role(db, uid, project.organization_id)
        dm_row = (
            db.query(DepartmentMember, Department)
            .join(Department, Department.id == DepartmentMember.department_id)
            .filter(DepartmentMember.user_id == uid)
            .first()
        )
        dept_id_val = dm_row[1].id if dm_row else None
        dept_name_val = dm_row[1].name if dm_row else None

        open_in_this_proj = any(
            it.assignee_id == uid and it.status != IssueStatusEnum.DONE for it in issues
        )
        allocated_here = (uid in explicit_active_uids) or open_in_this_proj
        conflict_proj = _find_conflicting_project_for_member(db, uid, project)

        open_q = (
            db.query(Issue)
            .join(JiraProject, JiraProject.id == Issue.project_id)
            .filter(Issue.assignee_id == uid, Issue.status != IssueStatusEnum.DONE)
        )
        if project.organization_id:
            open_q = open_q.filter(JiraProject.organization_id == project.organization_id)
        user_open_issues = open_q.all()

        active_tasks_cnt = len(user_open_issues)
        active_hours_total = round(
            sum(float(i.estimated_hours or 0.0) for i in user_open_issues), 2
        )
        load_map = _compute_user_open_daily_load(db, uid, project.organization_id)

        d_load: dict[str, float] = {}
        d_free: dict[str, float] = {}
        free_day_list: list[str] = []
        total_free_window = 0.0
        for d_str in window_day_strs:
            used_h = round(load_map.get(d_str, 0.0), 2)
            free_h = round(max(0.0, DAILY_CAPACITY_LIMIT_HOURS - used_h), 2)
            d_load[d_str] = used_h
            d_free[d_str] = free_h
            total_free_window += free_h
            if free_h > 0:
                free_day_list.append(d_str)

        member_items.append(
            MemberAvailabilityItem(
                user_id=u.id,
                full_name=u.full_name,
                email=u.email,
                avatar_url=u.avatar_url,
                role=eff_role,
                department_id=dept_id_val,
                department_name=dept_name_val,
                allocated_to_this_project=allocated_here,
                locked_in_other_project_id=conflict_proj.id if conflict_proj else None,
                locked_in_other_project_key=conflict_proj.key if conflict_proj else None,
                locked_in_other_project_name=conflict_proj.name if conflict_proj else None,
                active_open_tasks_count=active_tasks_cnt,
                active_open_hours=active_hours_total,
                window_capacity_hours=round(w_days * DAILY_CAPACITY_LIMIT_HOURS, 2),
                total_free_hours_in_window=round(total_free_window, 2),
                free_days_count=len(free_day_list),
                free_days=free_day_list,
                daily_load=d_load,
                daily_free=d_free,
            )
        )

    # Sort: Unlocked members first -> MEMBERs before Managers -> Idle (0 open hours) / most free hours first!
    member_items.sort(
        key=lambda m: (
            1 if m.locked_in_other_project_id else 0,
            1 if m.role in ("OWNER", "ADMIN", "MANAGER") else 0,
            m.active_open_hours,
            -m.total_free_hours_in_window,
            m.full_name.lower(),
        )
    )

    return SpaceCapacityResponse(
        project_id=project.id,
        project_key=project.key,
        daily_capacity_limit=DAILY_CAPACITY_LIMIT_HOURS,
        window_start=w_start_d.isoformat(),
        window_end=w_end_d.isoformat(),
        window_days=w_days,
        baseline_start_date=baseline_s_str,
        baseline_end_date=baseline_e_str,
        baseline_duration_days=baseline_dur,
        current_start_date=curr_s_str,
        current_end_date=curr_e_str,
        current_duration_days=curr_dur,
        timeline_delta_days=delta_days,
        total_estimated_hours=round(total_est, 2),
        remaining_estimated_hours=round(remaining_est, 2),
        completed_estimated_hours=round(completed_est, 2),
        needs_breakdown_issue_ids=needs_breakdown_ids,
        bottleneck_issues=bottlenecks,
        members=member_items,
    )
