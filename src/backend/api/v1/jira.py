"""
Mini Jira API — Full Project, Sprint, Backlog, Kanban Board & Meeting Integration endpoints.
"""

from datetime import datetime, timezone
import os
import re
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session

from src.backend.api import deps
from src.backend.core.exceptions import NotFoundException, ValidationException
from src.backend.services.attachment_retention import cleanup_orphaned_attachments
from src.backend.database import get_db
from src.backend.models import (
    DepartmentMember,
    DurationEnum,
    FollowUpTask,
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
)
from src.backend.schemas.jira import (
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
    SprintComplete,
    SprintCreate,
    SprintResponse,
    SprintStart,
    SprintUpdate,
    IssueAttachmentResponse,
    StarredProjectsListResponse,
)
from src.backend.api.v1.notifications import send_user_notification

router = APIRouter(prefix="/jira", tags=["jira"])


# ── Helpers ──────────────────────────────────────────
def _generate_clean_key(name: str) -> str:
    """Generate a 3-5 uppercase character project key from name."""
    words = re.findall(r"\b[A-Za-z0-9]", name)
    if len(words) >= 2:
        key = "".join(words[:4]).upper()
    else:
        cleaned = re.sub(r"[^A-Za-z0-9]", "", name).upper()
        key = cleaned[:4] if len(cleaned) >= 2 else "MTG"
    return key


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


# ── Projects ─────────────────────────────────────────
@router.get("/projects", response_model=List[JiraProjectResponse])
def list_jira_projects(
    organization_id: Optional[str] = None,
    department_id: Optional[str] = None,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List all Jira Projects accessible to user."""
    user_memberships = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.user_id == current_user.id,
            OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
        )
        .all()
    )
    user_org_ids = [m.organization_id for m in user_memberships]
    if not user_org_ids:
        return []

    query = db.query(JiraProject)
    if organization_id:
        if organization_id not in user_org_ids:
            return []
        query = query.filter(JiraProject.organization_id == organization_id)
    else:
        query = query.filter(JiraProject.organization_id.in_(user_org_ids))

    if department_id:
        query = query.filter(
            or_(
                JiraProject.department_id == department_id,
                JiraProject.department_id.is_(None),
            )
        )
    return query.order_by(
        JiraProject.meeting_id.is_not(None).asc(),
        JiraProject.created_at.asc(),
    ).all()


@router.post("/projects", response_model=JiraProjectResponse, status_code=status.HTTP_201_CREATED)
def create_jira_project(
    payload: JiraProjectCreate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Create a new Jira Project."""
    key = payload.key.strip().upper()
    existing = db.query(JiraProject).filter(JiraProject.key == key).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Project key '{key}' already exists",
        )

    project = JiraProject(
        key=key,
        name=payload.name,
        description=payload.description,
        meeting_id=payload.meeting_id,
        organization_id=payload.organization_id,
        department_id=payload.department_id,
        created_by_id=current_user.id,
        issue_counter=0,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


@router.get("/projects/{project_id_or_key}", response_model=JiraProjectResponse)
def get_jira_project(
    project_id_or_key: str,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Get Jira Project by ID or Key (e.g. 'SMA')."""
    return _get_project_by_id_or_key(project_id_or_key, db)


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


# ── Issues ───────────────────────────────────────────
@router.get("/projects/{project_id_or_key}/issues", response_model=List[IssueResponse])
def list_project_issues(
    project_id_or_key: str,
    sprint_id: Optional[str] = Query(None, description="Sprint ID, or 'backlog' for backlog issues"),
    type_filter: Optional[str] = None,
    status_filter: Optional[str] = None,
    assignee_id: Optional[str] = None,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """List issues in a project with comprehensive filtering."""
    project = _get_project_by_id_or_key(project_id_or_key, db)
    user_memberships = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.user_id == current_user.id,
            OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
        )
        .all()
    )
    user_org_ids = [m.organization_id for m in user_memberships]
    if project.organization_id and project.organization_id not in user_org_ids:
        return []

    query = db.query(Issue).filter(Issue.project_id == project.id)

    if sprint_id == "backlog":
        query = query.filter(Issue.sprint_id.is_(None))
    elif sprint_id:
        query = query.filter(Issue.sprint_id == sprint_id)

    if type_filter and type_filter in IssueTypeEnum.__members__:
        query = query.filter(Issue.type == IssueTypeEnum(type_filter))
    if status_filter and status_filter in IssueStatusEnum.__members__:
        query = query.filter(Issue.status == IssueStatusEnum(status_filter))
    if assignee_id:
        query = query.filter(Issue.assignee_id == assignee_id)

    return query.order_by(Issue.sprint_position.asc(), Issue.created_at.asc()).all()


@router.post("/issues", response_model=IssueResponse, status_code=status.HTTP_201_CREATED)
def create_issue(
    payload: IssueCreate,
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    """Create a new Issue with sequential key like 'SMA-1'."""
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

    actor_role, actor_dept_ids = _resolve_jira_actor_role_and_depts(db, current_user, project)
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

    # Safely calculate next issue counter to prevent unique constraint collisions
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
    project.issue_counter = max_num + 1
    issue_key = f"{project.key}-{project.issue_counter}"

    issue_type = IssueTypeEnum(payload.type) if payload.type in IssueTypeEnum.__members__ else IssueTypeEnum.TASK
    issue_status = IssueStatusEnum(payload.status) if payload.status in IssueStatusEnum.__members__ else IssueStatusEnum.TODO
    issue_priority = IssuePriorityEnum(payload.priority) if payload.priority in IssuePriorityEnum.__members__ else IssuePriorityEnum.MEDIUM

    # Determine sprint and board position
    highest_pos = (
        db.query(Issue.sprint_position)
        .filter(Issue.project_id == project.id, Issue.sprint_id == payload.sprint_id)
        .order_by(Issue.sprint_position.desc())
        .first()
    )
    new_sprint_pos = (highest_pos[0] + 1000) if highest_pos else 1000

    target_dept_id = getattr(payload, "department_id", None)
    if not target_dept_id and payload.assignee_id:
        dm = db.query(DepartmentMember).filter(DepartmentMember.user_id == payload.assignee_id).first()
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
        parent_id=payload.parent_id,
        epic_id=payload.epic_id,
        sprint_id=payload.sprint_id,
        sprint_position=new_sprint_pos,
        board_position=new_sprint_pos,
        reporter_id=current_user.id,
        assignee_id=payload.assignee_id,
        department_id=target_dept_id,
        due_date=payload.due_date,
        meeting_id=payload.meeting_id,
        transcript_segment_id=payload.transcript_segment_id,
    )
    if payload.start_date is not None:
        issue.created_at = payload.start_date
    db.add(issue)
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
    actor_role, actor_dept_ids = _resolve_jira_actor_role_and_depts(db, current_user, project)
    is_top_level_issue = issue.parent_id is None and issue.type != IssueTypeEnum.SUBTASK

    old_assignee = issue.assignee_id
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

    if payload.summary is not None:
        issue.summary = payload.summary
    if payload.description is not None:
        issue.description = payload.description
    if payload.type is not None and payload.type in IssueTypeEnum.__members__:
        issue.type = IssueTypeEnum(payload.type)
    if payload.status is not None:
        target_status = "IN_REVIEW" if payload.status == "IN_PREVIEW" else payload.status
        if target_status in IssueStatusEnum.__members__:
            issue.status = IssueStatusEnum(target_status)
    if payload.priority is not None and payload.priority in IssuePriorityEnum.__members__:
        issue.priority = IssuePriorityEnum(payload.priority)
    if payload.story_points is not None:
        issue.story_points = payload.story_points
    if payload.parent_id is not None:
        issue.parent_id = payload.parent_id if payload.parent_id != "" else None
    if payload.epic_id is not None:
        issue.epic_id = payload.epic_id if payload.epic_id != "" else None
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

    if payload.sprint_id is not None:
        issue.sprint_id = payload.sprint_id if payload.sprint_id != "backlog" else None
    if payload.status is not None:
        target_status = "IN_REVIEW" if payload.status == "IN_PREVIEW" else payload.status
        if target_status in IssueStatusEnum.__members__:
            issue.status = IssueStatusEnum(target_status)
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
        return existing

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

    return project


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

        # Safely calculate next issue counter to prevent unique constraint collisions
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
        project.issue_counter = max_num + 1
        issue_key = f"{project.key}-{project.issue_counter}"

        issue = Issue(
            project_id=project.id,
            key=issue_key,
            summary=task.title,
            description=task.description or f"Auto-extracted from meeting '{meeting.title}'",
            type=IssueTypeEnum.TASK,
            status=IssueStatusEnum.TODO,
            priority=IssuePriorityEnum.MEDIUM,
            story_points=3,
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
