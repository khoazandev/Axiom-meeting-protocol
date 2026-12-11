"""Department CRUD API endpoints (nested under organizations)."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.backend.api import deps
from src.backend.core.exceptions import ForbiddenException, NotFoundException
from src.backend.database import get_db
from src.backend.models import (
    Department,
    DepartmentMember,
    Organization,
    OrganizationMember,
    Role,
    User,
)
from src.backend.schemas.organization import (
    DepartmentCreate,
    DepartmentMemberAdd,
    DepartmentMemberResponse,
    DepartmentResponse,
)

router = APIRouter(
    prefix="/organizations/{org_id}/departments",
    tags=["departments"],
)


def _require_org_membership(db: Session, org_id: str, user_id: str) -> OrganizationMember:
    """Verify the user is a member of the organization."""
    membership = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.organization_id == org_id,
            OrganizationMember.user_id == user_id,
        )
        .first()
    )
    if not membership:
        raise ForbiddenException("Not a member of this organization")
    return membership


def _require_org_admin_or_owner(db: Session, org_id: str, user_id: str) -> OrganizationMember:
    """Verify the user is an OWNER or ADMIN of the organization."""
    membership = _require_org_membership(db, org_id, user_id)
    org = db.query(Organization).filter(Organization.id == org_id).first()
    role = db.query(Role).filter(Role.id == membership.role_id).first()
    role_name = role.name.upper() if role and role.name else ""
    if role_name not in ("OWNER", "ADMIN") and not (org and org.created_by_id == user_id):
        raise ForbiddenException(
            "Chỉ Chủ tịch (Owner) hoặc Quản trị viên (Admin) mới có quyền điều chuyển nhân sự hoặc thay đổi cơ cấu phòng ban"
        )
    return membership


@router.post("/", response_model=DepartmentResponse, status_code=status.HTTP_201_CREATED)
@router.post("", response_model=DepartmentResponse, status_code=status.HTTP_201_CREATED)
def create_department(
    org_id: str,
    payload: DepartmentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Create a new department within the organization."""
    _require_org_membership(db, org_id, current_user.id)

    org = db.query(Organization).filter(Organization.id == org_id).first()
    if not org:
        raise NotFoundException("Organization")

    dept = Department(
        organization_id=org_id,
        name=payload.name,
        description=payload.description,
        parent_id=payload.parent_id,
    )
    db.add(dept)
    db.commit()
    db.refresh(dept)
    return dept


@router.get("/", response_model=list[DepartmentResponse])
@router.get("", response_model=list[DepartmentResponse])
def list_departments(
    org_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """List all departments in the organization."""
    _require_org_membership(db, org_id, current_user.id)
    return db.query(Department).filter(Department.organization_id == org_id).all()


@router.post(
    "/{dept_id}/members",
    response_model=DepartmentMemberResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_department_member(
    org_id: str,
    dept_id: str,
    payload: DepartmentMemberAdd,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Add a user to a department. Only OWNER or ADMIN can assign/transfer members."""
    _require_org_admin_or_owner(db, org_id, current_user.id)

    dept = db.query(Department).filter(
        Department.id == dept_id,
        Department.organization_id == org_id,
    ).first()
    if not dept:
        raise NotFoundException("Department")

    # Verify target user is an org member
    target_membership = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.organization_id == org_id,
            OrganizationMember.user_id == payload.user_id,
        )
        .first()
    )
    if not target_membership:
        raise ForbiddenException("User is not a member of this organization")

    # Determine role (default to MEMBER)
    role_id = payload.role_id
    assigned_role_obj = None
    if role_id:
        assigned_role_obj = db.query(Role).filter(Role.id == role_id).first()
    else:
        member_role = db.query(Role).filter(
            Role.name == "MEMBER", Role.is_system == True
        ).first()
        if not member_role:
            member_role = db.query(Role).filter(Role.name == "MEMBER").first()
        if member_role:
            role_id = member_role.id
            assigned_role_obj = member_role

    org_role_name = (
        target_membership.role.name.upper()
        if target_membership.role and target_membership.role.name
        else "MEMBER"
    )
    dept_role_name = (
        assigned_role_obj.name.upper()
        if assigned_role_obj and assigned_role_obj.name
        else "MEMBER"
    )
    is_manager_or_higher = org_role_name in ("OWNER", "ADMIN", "MANAGER") or dept_role_name in (
        "OWNER",
        "ADMIN",
        "MANAGER",
    )

    existing_same = (
        db.query(DepartmentMember)
        .filter(
            DepartmentMember.department_id == dept_id,
            DepartmentMember.user_id == payload.user_id,
        )
        .first()
    )
    if existing_same:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Nhân sự này đã thuộc về Team hiện tại",
        )

    if not is_manager_or_higher:
        other_dept_membership = (
            db.query(DepartmentMember, Department)
            .join(Department, Department.id == DepartmentMember.department_id)
            .filter(
                Department.organization_id == org_id,
                DepartmentMember.user_id == payload.user_id,
                DepartmentMember.department_id != dept_id,
            )
            .first()
        )
        if other_dept_membership:
            _, conflict_dept = other_dept_membership
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Thành viên chỉ được tham gia vào 1 Team tại một thời điểm (hiện đang thuộc Team '{conflict_dept.name}')",
            )

    dm = DepartmentMember(
        department_id=dept_id,
        user_id=payload.user_id,
        role_id=role_id,
    )
    db.add(dm)
    db.commit()
    db.refresh(dm)
    return dm


@router.put("/{dept_id}", response_model=DepartmentResponse)
def update_department(
    org_id: str,
    dept_id: str,
    payload: DepartmentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Update department name, description, or parent."""
    _require_org_membership(db, org_id, current_user.id)

    dept = db.query(Department).filter(
        Department.id == dept_id,
        Department.organization_id == org_id,
    ).first()
    if not dept:
        raise NotFoundException("Department")

    dept.name = payload.name
    if payload.description is not None:
        dept.description = payload.description
    if payload.parent_id is not None:
        dept.parent_id = payload.parent_id

    # Audit log
    from src.backend.models import AuditLog
    audit = AuditLog(
        organization_id=org_id,
        user_id=current_user.id,
        action="UPDATE_DEPARTMENT",
        resource=f"department:{dept_id}",
        details=f"Cập nhật phòng ban '{dept.name}'",
    )
    db.add(audit)
    db.commit()
    db.refresh(dept)
    return dept


@router.delete("/{dept_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_department(
    org_id: str,
    dept_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Delete a department. Members will be freed from department."""
    _require_org_membership(db, org_id, current_user.id)

    dept = db.query(Department).filter(
        Department.id == dept_id,
        Department.organization_id == org_id,
    ).first()
    if not dept:
        raise NotFoundException("Department")

    dept_name = dept.name
    # Remove department members first
    db.query(DepartmentMember).filter(DepartmentMember.department_id == dept_id).delete()
    db.delete(dept)

    # Audit log
    from src.backend.models import AuditLog
    audit = AuditLog(
        organization_id=org_id,
        user_id=current_user.id,
        action="DELETE_DEPARTMENT",
        resource=f"department:{dept_id}",
        details=f"Đã xóa phòng ban '{dept_name}'",
    )
    db.add(audit)
    db.commit()
    return None


@router.get("/progress")
def get_departments_progress(
    org_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Get department workload progress and timeline roadmap items for Jira Gantt chart."""
    from datetime import datetime, timedelta, timezone
    from src.backend.models import Issue, FollowUpTask, Meeting

    _require_org_membership(db, org_id, current_user.id)

    departments = db.query(Department).filter(Department.organization_id == org_id).all()
    now = datetime.now(timezone.utc)

    dept_summaries = []
    timeline_items = []

    # Code mapping and palette of distinct colors for departments
    code_map = {
        "Bộ Phận Kỹ Thuật & Công Nghệ": ("ENG", "#3B82F6"),
        "Bộ Phận Kỹ Thuật AI & Nghiên Cứu R&D": ("AIE", "#EC4899"),
        "Bộ Phận Sản Phẩm & Thiết Kế": ("PROD", "#8B5CF6"),
        "Bộ Phận Kinh Doanh & Tiếp Thị": ("BIZ", "#EC4899"),
        "Bộ Phận Nhân Sự & Tuyển Dụng": ("OPS", "#10B981"),
        "Bộ Phận Vận Hành & Nhân Sự": ("OPS", "#10B981"),
        "Bộ Phận Tài Chính & Vận Hành": ("FIN", "#F59E0B"),
        "Bộ Phận Tài Chính & Pháp Chế": ("FIN", "#F59E0B"),
    }
    fallback_colors = ["#3B82F6", "#8B5CF6", "#EC4899", "#10B981", "#F59E0B", "#0891b2", "#4f46e5"]

    for idx, d in enumerate(departments):
        mapped = code_map.get(d.name)
        if mapped:
            dept_code, dept_color = mapped
        else:
            name_lower = d.name.lower()
            if "tài chính" in name_lower or "pháp chế" in name_lower:
                dept_code = "FIN"
            elif "ai" in name_lower or "r&d" in name_lower or "nghiên cứu" in name_lower:
                dept_code = "AIE"
            elif "kỹ thuật" in name_lower or "công nghệ" in name_lower:
                dept_code = "ENG"
            elif "sản phẩm" in name_lower or "thiết kế" in name_lower:
                dept_code = "PROD"
            elif "kinh doanh" in name_lower or "tiếp thị" in name_lower:
                dept_code = "BIZ"
            elif "vận hành" in name_lower or "nhân sự" in name_lower:
                dept_code = "OPS"
            else:
                dept_code = d.name[:3].upper()
            dept_color = fallback_colors[idx % len(fallback_colors)]
        
        # Members count
        member_count = db.query(DepartmentMember).filter(DepartmentMember.department_id == d.id).count()
        manager_member = db.query(DepartmentMember).join(Role, Role.id == DepartmentMember.role_id).filter(
            DepartmentMember.department_id == d.id, Role.name.in_(["MANAGER", "ADMIN", "OWNER"])
        ).first()
        manager_name = "Chưa chỉ định"
        if manager_member:
            u = db.query(User).filter(User.id == manager_member.user_id).first()
            if u:
                manager_name = u.full_name

        # Tasks / Issues in this department (prefer executable TASK/BUG items in 4-tier Spaces; fallback to top-level issues)
        all_dept_issues = (
            db.query(Issue)
            .filter(Issue.department_id == d.id)
            .order_by(Issue.start_date.asc(), Issue.due_date.asc(), Issue.created_at.asc())
            .all()
        )
        exec_issues = [
            i
            for i in all_dept_issues
            if (i.type.value if hasattr(i.type, "value") else str(i.type)).upper()
            in ("TASK", "BUG")
        ]
        issues = exec_issues if exec_issues else [i for i in all_dept_issues if i.parent_id is None]
        issues.sort(
            key=lambda i: (
                (i.start_date or i.created_at).isoformat()
                if (i.start_date or i.created_at)
                else "",
                i.due_date.isoformat() if i.due_date else "",
                i.key or "",
            )
        )
        total_tasks = len(issues)
        done_tasks = sum(
            1
            for i in issues
            if (i.status.value if hasattr(i.status, "value") else str(i.status)) == "DONE"
        )
        in_progress_tasks = sum(
            1
            for i in issues
            if (i.status.value if hasattr(i.status, "value") else str(i.status))
            in ("IN_PROGRESS", "IN_REVIEW")
        )
        todo_tasks = sum(
            1
            for i in issues
            if (i.status.value if hasattr(i.status, "value") else str(i.status)) == "TODO"
        )

        rate = round((done_tasks / total_tasks) * 100, 1) if total_tasks > 0 else 0.0

        # Performance evaluation rating
        if rate >= 75:
            rating = "Xuất sắc"
            rating_color = "emerald"
        elif rate >= 40:
            rating = "Đạt chuẩn"
            rating_color = "blue"
        else:
            rating = "Cần đôn đốc"
            rating_color = "amber"

        dept_summaries.append({
            "id": d.id,
            "name": d.name,
            "code": dept_code,
            "description": d.description,
            "manager_name": manager_name,
            "member_count": member_count,
            "total_tasks": total_tasks,
            "done_tasks": done_tasks,
            "in_progress_tasks": in_progress_tasks,
            "todo_tasks": todo_tasks,
            "completion_rate": rate,
            "rating": rating,
            "rating_color": rating_color,
            "color": dept_color,
        })

        # Generate timeline items strictly from real database issues for this department
        for issue in issues:
            assignee_user = (
                db.query(User).filter(User.id == issue.assignee_id).first()
                if issue.assignee_id
                else None
            )
            raw_start = issue.start_date or issue.created_at
            start_dt = (
                raw_start.strftime("%Y-%m-%d")
                if hasattr(raw_start, "strftime")
                else str(raw_start)[:10]
                if raw_start
                else (now - timedelta(days=5)).strftime("%Y-%m-%d")
            )
            due_dt = (
                issue.due_date.strftime("%Y-%m-%d")
                if hasattr(issue.due_date, "strftime")
                else str(issue.due_date)[:10]
                if issue.due_date
                else (now + timedelta(days=7)).strftime("%Y-%m-%d")
            )
            st_val = issue.status.value if hasattr(issue.status, "value") else str(issue.status)
            prio_val = (
                issue.priority.value if hasattr(issue.priority, "value") else str(issue.priority)
            )
            prog = (
                100
                if st_val == "DONE"
                else (80 if st_val == "IN_REVIEW" else (55 if st_val == "IN_PROGRESS" else 0))
            )
            timeline_items.append({
                "id": issue.id,
                "key": issue.key,
                "title": issue.summary,
                "description": issue.description,
                "department_id": d.id,
                "department_name": d.name,
                "department_code": dept_code,
                "department_color": dept_color,
                "assignee_name": assignee_user.full_name if assignee_user else "Chưa giao",
                "assignee_avatar": assignee_user.avatar_url if assignee_user else None,
                "start_date": start_dt,
                "due_date": due_dt,
                "status": st_val,
                "priority": prio_val,
                "progress_percent": prog,
            })

    return {
        "departments": dept_summaries,
        "timeline_items": timeline_items,
    }

